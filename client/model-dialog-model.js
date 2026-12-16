// DSH 全站 AI 模型选择器的纯视图模型：5 槽位场景路由、渠道印章规整、模型后缀拆解、多词搜索与键盘导航。
// 不依赖 React 或浏览器 DOM，供单测直接验证。
import { MODEL_SLOTS, MODEL_SLOT_IDS } from '../src/model-slots.js'

const GLOBAL_SLOT_META = {
  id: 'default',
  label: '全局默认',
  shortLabel: '全局默认',
  summary: '未单独指定的 AI 场景均使用此模型（最终出图与朱雀检测在「设置」中独立配置）',
  recommendVision: false,
}

const KNOWN_SLUG_WORDS = {
  deepseek: 'DeepSeek',
  minimax: 'MiniMax',
  kimi: 'Kimi',
  moonshot: 'Moonshot',
  google: 'Google',
  gemini: 'Gemini',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  claude: 'Claude',
  openrouter: 'OpenRouter',
  siliconflow: 'SiliconFlow',
  tokenplus: 'TokenPlus',
  qwen: 'Qwen',
  tongyi: 'Tongyi',
  glm: 'GLM',
  zhipu: 'Zhipu',
  moonshotai: 'Moonshot',
  volcengine: 'Volcengine',
  doubao: 'Doubao',
  azure: 'Azure',
  bedrock: 'Bedrock',
  vertex: 'Vertex',
  ollama: 'Ollama',
  vllm: 'vLLM',
  lmstudio: 'LM Studio',
  xai: 'xAI',
  grok: 'Grok',
  mistral: 'Mistral',
  cohere: 'Cohere',
  together: 'Together',
  groq: 'Groq',
  fireworks: 'Fireworks',
  perplexity: 'Perplexity',
  stepfun: 'StepFun',
  baichuan: 'Baichuan',
  yi: 'Yi',
  cn: 'CN',
  us: 'US',
  eu: 'EU',
  hk: 'HK',
  sg: 'SG',
  jp: 'JP',
  api: 'API',
  ai: 'AI',
  llm: 'LLM',
  cli: 'CLI',
  coding: 'Coding',
  account: 'Account',
  official: 'Official',
  pro: 'Pro',
  max: 'Max',
}

const REGION_CODES = new Set(['CN', 'US', 'EU', 'HK', 'SG', 'JP'])

const MONTHS = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
}

function pad2(val) {
  return String(val).padStart(2, '0')
}

function deriveMonogram(label) {
  const trimmed = String(label || '').trim()
  if (!trimmed) return { monogram: 'M', isSerifMonogram: false }
  if (/^[\u3400-\u9fff]/.test(trimmed)) {
    return { monogram: trimmed[0], isSerifMonogram: true }
  }
  const rawWords = trimmed.split(/\s+/).filter(Boolean)
  const coreWords = rawWords.length > 1 && REGION_CODES.has(rawWords[rawWords.length - 1].toUpperCase())
    ? rawWords.slice(0, -1)
    : rawWords
  if (coreWords.length >= 2) {
    const a = coreWords[0].match(/[A-Za-z0-9]/)?.[0] ?? coreWords[0][0]
    const b = coreWords[1].match(/[A-Za-z0-9]/)?.[0] ?? coreWords[1][0]
    return { monogram: `${a}${b}`.toUpperCase(), isSerifMonogram: false }
  }
  const word = coreWords[0] || trimmed
  if (/^[A-Z0-9]{2,3}$/.test(word)) {
    return { monogram: word.slice(0, 2), isSerifMonogram: false }
  }
  const caps = [...word.matchAll(/[A-Z]/g)].map(m => m[0])
  if (caps.length >= 2) {
    return { monogram: `${caps[0]}${caps[1]}`, isSerifMonogram: false }
  }
  const first = word.match(/[A-Za-z0-9]/)?.[0] ?? word[0]
  return { monogram: first.toUpperCase(), isSerifMonogram: false }
}

export function formatProviderDisplay(entry) {
  const rawId = String(entry?.provider ?? '').trim()
  const rawName = String(entry?.name || rawId).trim()
  const isSlug = Boolean(rawName) && rawName === rawName.toLowerCase() && /^[a-z0-9][a-z0-9._-]*$/.test(rawName)
  const label = isSlug
    ? rawName
      .split(/[-_.]+/)
      .filter(Boolean)
      .map(part => KNOWN_SLUG_WORDS[part] || (part[0].toUpperCase() + part.slice(1)))
      .join(' ')
    : rawName
  const { monogram, isSerifMonogram } = deriveMonogram(label)
  return { label: label || rawId, monogram, isSerifMonogram, rawId }
}

function peelTrailingDate(input) {
  let m = input.match(/^(.*\S)\s*\(([A-Za-z]{3,9})[-/\s]+(\d{1,2})[-/,\s]+(20\d{2})\)\s*$/)
  if (m) {
    const mm = MONTHS[m[2].toLowerCase()]
    if (mm) return { rest: m[1].trim(), tag: { text: `${m[4]}.${mm}.${pad2(m[3])}`, kind: 'date' } }
  }
  m = input.match(/^(.*\S)\s*\((20\d{2})[-/.](0?[1-9]|1[0-2])(?:[-/.](0?[1-9]|[12]\d|3[01]))?\)\s*$/)
  if (m) {
    const suffix = m[4] ? `.${pad2(m[4])}` : ''
    return { rest: m[1].trim(), tag: { text: `${m[2]}.${pad2(m[3])}${suffix}`, kind: 'date' } }
  }
  m = input.match(/^(.*\S)\s*\(([A-Za-z]{3,9})[-/\s]+(20\d{2})\)\s*$/)
  if (m) {
    const mm = MONTHS[m[2].toLowerCase()]
    if (mm) return { rest: m[1].trim(), tag: { text: `${m[3]}.${mm}`, kind: 'date' } }
  }
  m = input.match(/^(.*\S)[\s-]+(0[1-9]|1[0-2])[-/](20\d{2})\s*$/)
  if (m) {
    return { rest: m[1].trim(), tag: { text: `${m[3]}.${m[2]}`, kind: 'date' } }
  }
  m = input.match(/^(.*\S)[\s-]+(20\d{2})[-/](0[1-9]|1[0-2])(?:[-/](0[1-9]|[12]\d|3[01]))?\s*$/)
  if (m) {
    const suffix = m[4] ? `.${m[4]}` : ''
    return { rest: m[1].trim(), tag: { text: `${m[2]}.${m[3]}${suffix}`, kind: 'date' } }
  }
  m = input.match(/^(.*\S)[\s-]+(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\s*$/)
  if (m) {
    return { rest: m[1].trim(), tag: { text: `${m[2]}.${m[3]}.${m[4]}`, kind: 'date' } }
  }
  m = input.match(/^(.*\S)\s+((?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))\s*$/)
  if (m) {
    return { rest: m[1].trim(), tag: { text: m[2], kind: 'date' } }
  }
  return null
}

function peelTrailingModifier(input) {
  let m = input.match(/^(.*\S)[\s-]+(preview|experimental|beta|exp)\s*$/i)
  if (m) {
    const raw = m[2].toLowerCase()
    const text = raw === 'preview' ? 'Preview' : raw === 'beta' ? 'Beta' : 'Exp'
    return { rest: m[1].trim(), tag: { text, kind: 'stage' } }
  }
  m = input.match(/^(.*\S)[\s-]+(highspeed|high-speed)\s*$/i)
  if (m) {
    return { rest: m[1].trim(), tag: { text: 'HighSpeed', kind: 'tier' } }
  }
  m = input.match(/^(.*\S)[\s-]+((?:16|32|64|100|128|200|256|500|512|1000|1024)[kK]|(?:1|2|4|8|10)[mM])\s*$/)
  if (m) {
    return { rest: m[1].trim(), tag: { text: m[2].toUpperCase(), kind: 'spec' } }
  }
  return null
}

export function parseModelDisplay(model) {
  const rawId = String(model?.id ?? '').trim()
  const rawName = String(model?.name || rawId).trim()
  if (!rawName) return { title: rawId, tags: [], rawId }

  let working = rawName
  const reversedTags = []

  const dateHit = peelTrailingDate(working)
  if (dateHit && dateHit.rest.length >= 2) {
    working = dateHit.rest
    reversedTags.push(dateHit.tag)
  }

  for (let i = 0; i < 3; i++) {
    const modHit = peelTrailingModifier(working)
    if (!modHit || modHit.rest.length < 2) break
    working = modHit.rest
    reversedTags.push(modHit.tag)
  }

  return {
    title: working,
    tags: reversedTags.reverse(),
    rawId,
  }
}

export function modelItemKey(provider, modelId) {
  return `${provider}::${modelId}`
}

function matchesTokens(haystack, tokens) {
  if (!tokens.length) return true
  const lower = haystack.toLowerCase()
  return tokens.every(tok => lower.includes(tok))
}

function validSel(sel) {
  return sel?.provider && sel?.model ? { provider: String(sel.provider), model: String(sel.model) } : null
}

export function applyModelSelectionToList(list, slot, provider, model) {
  if (!list) return list
  const nextSel = provider && model ? { provider, model } : null
  if (!slot || slot === 'default') {
    return { ...list, current: nextSel }
  }
  const nextSlots = { ...(list.slots && typeof list.slots === 'object' ? list.slots : {}) }
  if (nextSel) nextSlots[slot] = nextSel
  else delete nextSlots[slot]
  return { ...list, slots: nextSlots }
}

export function buildModelCatalog(list, { slot = 'default', scope = 'all', query = '', modelStatus = null } = {}) {
  const activeSlot = MODEL_SLOT_IDS.includes(slot) ? slot : 'default'
  const activeSlotMeta = activeSlot === 'default'
    ? GLOBAL_SLOT_META
    : MODEL_SLOTS.find(s => s.id === activeSlot)

  const rawProviders = Array.isArray(list?.providers) ? list.providers : []
  const current = validSel(list?.current)
  const hostDefault = validSel(list?.default)
  const rawSlots = list?.slots && typeof list.slots === 'object' ? list.slots : {}
  const slots = {}
  for (const id of MODEL_SLOT_IDS) {
    const sel = validSel(rawSlots[id])
    if (sel) slots[id] = sel
  }

  const slotSelection = activeSlot === 'default' ? current : (slots[activeSlot] ?? null)
  const globalEffective = current ?? hostDefault
  const tokens = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean)

  // Format providers and disambiguate identical display labels
  const labelCounts = new Map()
  const formattedProviders = rawProviders.map(p => {
    const meta = formatProviderDisplay(p)
    labelCounts.set(meta.label, (labelCounts.get(meta.label) ?? 0) + 1)
    return { raw: p, meta }
  })

  const enrichedProviders = formattedProviders.map(({ raw, meta }) => {
    const providerLabel = (labelCounts.get(meta.label) ?? 0) > 1 && meta.rawId !== meta.label
      ? `${meta.label} (${meta.rawId})`
      : meta.label
    const rawModels = Array.isArray(raw.models) ? raw.models : []
    const parsedList = rawModels.map(m => parseModelDisplay(m))
    const sigCounts = new Map()
    for (const p of parsedList) {
      const sig = `${p.title}::${p.tags.map(t => `${t.kind}:${t.text}`).join('|')}`
      sigCounts.set(sig, (sigCounts.get(sig) ?? 0) + 1)
    }
    const models = rawModels.map((m, idx) => {
      const parsed = parsedList[idx]
      const sig = `${parsed.title}::${parsed.tags.map(t => `${t.kind}:${t.text}`).join('|')}`
      const idHint = (sigCounts.get(sig) ?? 0) > 1 && parsed.rawId !== parsed.title
        ? parsed.rawId
        : ''
      const isSelected = Boolean(slotSelection && slotSelection.provider === raw.provider && slotSelection.model === m.id)
      const isHostDefault = Boolean(hostDefault && hostDefault.provider === raw.provider && hostDefault.model === m.id)
      const isGlobalDefault = Boolean(activeSlot !== 'default' && globalEffective && globalEffective.provider === raw.provider && globalEffective.model === m.id)
      const supportsImages = m.supportsImages === true
      const searchBlob = [
        m.name,
        m.id,
        parsed.title,
        ...parsed.tags.map(t => t.text),
        raw.name,
        raw.provider,
        providerLabel,
        isHostDefault ? '默认 宿主默认 default' : '',
        isGlobalDefault ? '全局默认 global default' : '',
        supportsImages ? '识图 视觉 vision image' : '',
      ].filter(Boolean).join(' ')
      return {
        id: m.id,
        name: m.name || m.id,
        title: parsed.title,
        tags: parsed.tags,
        rawId: parsed.rawId,
        idHint,
        key: modelItemKey(raw.provider, m.id),
        provider: raw.provider,
        providerLabel,
        isSelected,
        isHostDefault,
        isGlobalDefault,
        supportsImages,
        matches: matchesTokens(searchBlob, tokens),
      }
    })
    return {
      provider: raw.provider,
      rawName: raw.name || raw.provider,
      label: providerLabel,
      monogram: meta.monogram,
      isSerifMonogram: meta.isSerifMonogram,
      models,
    }
  })

  const totalProviders = enrichedProviders.length
  const totalModels = enrichedProviders.reduce((sum, p) => sum + p.models.length, 0)

  const findEntry = sel => {
    if (!sel) return null
    for (const p of enrichedProviders) {
      if (p.provider !== sel.provider) continue
      const hit = p.models.find(m => m.id === sel.model)
      if (hit) return { provider: p, model: hit }
    }
    return null
  }

  const formatSelDisplay = sel => {
    if (!sel) return { modelTitle: '', providerLabel: '', hit: null }
    const hit = findEntry(sel)
    return {
      modelTitle: hit?.model.title ?? sel.model,
      providerLabel: hit?.provider.label ?? formatProviderDisplay({ provider: sel.provider, name: sel.provider }).label,
      hit,
    }
  }

  const hostDefaultView = formatSelDisplay(hostDefault)
  const globalEffectiveView = formatSelDisplay(globalEffective)
  const slotSelectionView = formatSelDisplay(slotSelection)

  const customSlotCount = Object.keys(slots).length

  const slotTabs = [
    {
      ...GLOBAL_SLOT_META,
      isOverridden: Boolean(current),
      isMissing: Boolean(list && !list.error && current && !findEntry(current)),
      statusText: !list ? '读取中' : (globalEffectiveView.modelTitle || '未指定'),
      statusTone: !list
        ? 'muted'
        : current
          ? (!list.error && !findEntry(current) ? 'missing' : 'pinned')
          : (hostDefault ? 'default' : 'muted'),
    },
    ...MODEL_SLOTS.map(meta => {
      const sel = slots[meta.id] ?? null
      const view = formatSelDisplay(sel)
      const isMissing = Boolean(list && !list.error && sel && !view.hit)
      return {
        ...meta,
        isOverridden: Boolean(sel),
        isMissing,
        statusText: !list ? '读取中' : (sel ? view.modelTitle : '继承全局'),
        statusTone: !list ? 'muted' : (isMissing ? 'missing' : sel ? 'pinned' : 'inherit'),
      }
    }),
  ]

  const effectiveSelectionForSlot = slotSelection ?? globalEffective
  const effectiveProviderId = effectiveSelectionForSlot?.provider ?? ''

  const defaultOption = activeSlot === 'default'
    ? {
      key: '__default__',
      isSelected: Boolean(list && !current),
      hasHostDefault: Boolean(hostDefault),
      isInherit: false,
      title: '跟随 DeepSeek Harness 默认',
      note: '未单独指定的场景均使用此模型；宿主切换默认时自动同步',
      modelId: hostDefault?.model ?? '',
      modelTitle: hostDefaultView.modelTitle,
      providerId: hostDefault?.provider ?? '',
      providerLabel: hostDefaultView.providerLabel,
    }
    : {
      key: '__inherit__',
      isSelected: Boolean(list && !slotSelection),
      hasHostDefault: Boolean(globalEffective),
      isInherit: true,
      title: '继承全局默认',
      note: `不单独指定时，「${activeSlotMeta.label}」自动随全局模型一起切换`,
      modelId: globalEffective?.model ?? '',
      modelTitle: globalEffectiveView.modelTitle,
      providerId: globalEffective?.provider ?? '',
      providerLabel: globalEffectiveView.providerLabel,
    }

  let activeSummary
  if (!list) {
    activeSummary = { mode: 'loading', modelTitle: '', providerLabel: '', key: null, provider: '' }
  } else if (slotSelection) {
    if (slotSelectionView.hit || list.error) {
      activeSummary = {
        mode: 'pinned',
        modelTitle: slotSelectionView.modelTitle,
        providerLabel: slotSelectionView.providerLabel,
        key: modelItemKey(slotSelection.provider, slotSelection.model),
        provider: slotSelection.provider,
      }
    } else {
      activeSummary = {
        mode: 'missing',
        modelTitle: slotSelection.model,
        providerLabel: slotSelection.provider,
        key: null,
        provider: slotSelection.provider,
      }
    }
  } else if (activeSlot !== 'default') {
    activeSummary = {
      mode: 'inherit',
      modelTitle: globalEffectiveView.modelTitle,
      providerLabel: globalEffectiveView.providerLabel,
      key: '__inherit__',
      provider: globalEffective?.provider ?? '',
    }
  } else {
    activeSummary = {
      mode: 'default',
      modelTitle: hostDefaultView.modelTitle,
      providerLabel: hostDefaultView.providerLabel,
      key: '__default__',
      provider: hostDefault?.provider ?? '',
    }
  }

  const validScope = scope === 'all' || enrichedProviders.some(p => p.provider === scope) ? scope : 'all'

  const matchedProvidersAll = enrichedProviders
    .map(p => ({ ...p, matchedModels: p.models.filter(m => m.matches) }))
  const globalMatchedModels = matchedProvidersAll.reduce((sum, p) => sum + p.matchedModels.length, 0)

  const railItems = [
    {
      id: 'all',
      label: '全部模型',
      monogram: '',
      isSerifMonogram: false,
      count: tokens.length ? globalMatchedModels : totalModels,
      hasActive: false,
    },
    ...matchedProvidersAll.map(p => ({
      id: p.provider,
      label: p.label,
      monogram: p.monogram,
      isSerifMonogram: p.isSerifMonogram,
      count: tokens.length ? p.matchedModels.length : p.models.length,
      totalCount: p.models.length,
      hasActive: p.provider === effectiveProviderId,
    })),
  ]

  const sections = matchedProvidersAll
    .filter(p => validScope === 'all' || p.provider === validScope)
    .map(p => ({
      provider: p.provider,
      label: p.label,
      monogram: p.monogram,
      isSerifMonogram: p.isSerifMonogram,
      totalCount: p.models.length,
      models: tokens.length ? p.matchedModels : p.models,
    }))
    .filter(p => p.models.length > 0)

  const matchedModels = sections.reduce((sum, s) => sum + s.models.length, 0)

  const defaultSearchBlob = activeSlot === 'default'
    ? [
      '跟随默认',
      '跟随 DeepSeek Harness 默认',
      '宿主默认',
      '自动同步',
      'default',
      defaultOption.modelTitle,
      defaultOption.modelId,
      defaultOption.providerLabel,
    ].filter(Boolean).join(' ')
    : [
      '继承',
      '继承全局',
      '继承全局默认',
      '默认',
      'default',
      defaultOption.modelTitle,
      defaultOption.modelId,
      defaultOption.providerLabel,
    ].filter(Boolean).join(' ')

  const showDefaultCard = validScope === 'all'
    && (!tokens.length || matchesTokens(defaultSearchBlob, tokens))

  const selectableItems = [
    ...(showDefaultCard ? [{ key: defaultOption.key, provider: '', model: '' }] : []),
    ...sections.flatMap(sec => sec.models.map(m => ({
      key: m.key,
      provider: sec.provider,
      model: m.id,
    }))),
  ]

  const callError = modelStatus?.ok === false && modelStatus?.error
    ? String(modelStatus.error)
    : ''

  return {
    activeSlot,
    activeSlotMeta,
    slotTabs,
    customSlotCount,
    effectiveScope: validScope,
    totalProviders,
    totalModels,
    matchedModels,
    globalMatchedModels,
    hasQuery: tokens.length > 0,
    defaultOption,
    showDefaultCard,
    activeSummary,
    railItems,
    sections,
    selectableItems,
    callError,
  }
}

export function stepActiveKey(items, currentKey, delta) {
  if (!Array.isArray(items) || !items.length) return null
  const idx = items.findIndex(item => item.key === currentKey)
  if (idx === -1) return delta < 0 ? items[items.length - 1].key : items[0].key
  const next = (idx + delta + items.length) % items.length
  return items[next].key
}

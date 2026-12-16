import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyModelSelectionToList,
  buildModelCatalog,
  formatProviderDisplay,
  parseModelDisplay,
  stepActiveKey,
} from '../client/model-dialog-model.js'

test('formatProviderDisplay: normalizes raw slugs while preserving curated names', () => {
  assert.deepEqual(formatProviderDisplay({ provider: 'minimax-cn', name: 'minimax-cn' }), {
    label: 'MiniMax CN',
    monogram: 'MM',
    isSerifMonogram: false,
    rawId: 'minimax-cn',
  })
  assert.deepEqual(formatProviderDisplay({ provider: 'kimi-coding', name: 'kimi-coding' }), {
    label: 'Kimi Coding',
    monogram: 'KC',
    isSerifMonogram: false,
    rawId: 'kimi-coding',
  })
  assert.deepEqual(formatProviderDisplay({ provider: 'google', name: 'google' }), {
    label: 'Google',
    monogram: 'G',
    isSerifMonogram: false,
    rawId: 'google',
  })
  assert.deepEqual(formatProviderDisplay({ provider: 'deepseek', name: 'DeepSeek' }), {
    label: 'DeepSeek',
    monogram: 'DS',
    isSerifMonogram: false,
    rawId: 'deepseek',
  })
  assert.deepEqual(formatProviderDisplay({ provider: 'deepseek-account', name: 'DeepSeek Account' }), {
    label: 'DeepSeek Account',
    monogram: 'DA',
    isSerifMonogram: false,
    rawId: 'deepseek-account',
  })
  assert.deepEqual(formatProviderDisplay({ provider: 'jiyuan', name: '基元律动' }), {
    label: '基元律动',
    monogram: '基',
    isSerifMonogram: true,
    rawId: 'jiyuan',
  })
})

test('parseModelDisplay: extracts trailing dates, preview stages, context specs, and speed tiers without mangling core names', () => {
  assert.deepEqual(
    parseModelDisplay({ id: 'deep-research-max', name: 'Deep Research Max Preview (Apr-21-2026)' }),
    {
      title: 'Deep Research Max',
      tags: [
        { text: 'Preview', kind: 'stage' },
        { text: '2026.04.21', kind: 'date' },
      ],
      rawId: 'deep-research-max',
    },
  )

  assert.deepEqual(
    parseModelDisplay({ id: 'gemini-cu', name: 'Gemini 2.5 Computer Use Preview 10-2025' }),
    {
      title: 'Gemini 2.5 Computer Use',
      tags: [
        { text: 'Preview', kind: 'stage' },
        { text: '2025.10', kind: 'date' },
      ],
      rawId: 'gemini-cu',
    },
  )

  assert.deepEqual(
    parseModelDisplay({ id: 'kimi-k3-256k', name: 'Kimi K3-256K' }),
    {
      title: 'Kimi K3',
      tags: [{ text: '256K', kind: 'spec' }],
      rawId: 'kimi-k3-256k',
    },
  )

  assert.deepEqual(
    parseModelDisplay({ id: 'minimax-m2.7-hs', name: 'MiniMax-M2.7-highspeed' }),
    {
      title: 'MiniMax-M2.7',
      tags: [{ text: 'HighSpeed', kind: 'tier' }],
      rawId: 'minimax-m2.7-hs',
    },
  )

  assert.deepEqual(
    parseModelDisplay({ id: 'ds-flash-1017', name: 'DeepSeek V4.1 Flash 1017' }),
    {
      title: 'DeepSeek V4.1 Flash',
      tags: [{ text: '1017', kind: 'date' }],
      rawId: 'ds-flash-1017',
    },
  )

  // Must not strip non-date numeric model identifiers like egg-alpha-004 or GLM 5.3
  assert.deepEqual(
    parseModelDisplay({ id: 'egg-alpha-004', name: 'egg-alpha-004' }),
    {
      title: 'egg-alpha-004',
      tags: [],
      rawId: 'egg-alpha-004',
    },
  )
  assert.deepEqual(
    parseModelDisplay({ id: 'glm-5.3', name: 'GLM 5.3' }),
    {
      title: 'GLM 5.3',
      tags: [],
      rawId: 'glm-5.3',
    },
  )
})

const SAMPLE_LIST = {
  default: { provider: 'minimax-cn', model: 'MiniMax-M4' },
  current: { provider: 'kimi-coding', model: 'kimi-k3' },
  providers: [
    {
      provider: 'deepseek',
      name: 'DeepSeek',
      models: [
        { id: 'deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash' },
        { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro' },
      ],
    },
    {
      provider: 'minimax-cn',
      name: 'minimax-cn',
      models: [
        { id: 'MiniMax-M3', name: 'MiniMax-M3' },
        { id: 'MiniMax-M4', name: 'MiniMax-M4', supportsImages: true },
      ],
    },
    {
      provider: 'kimi-coding',
      name: 'kimi-coding',
      models: [
        { id: 'kimi-k3', name: 'Kimi K3' },
        { id: 'kimi-k3-256k', name: 'Kimi K3-256K' },
      ],
    },
    {
      provider: 'google',
      name: 'google',
      models: [
        { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro Preview', supportsImages: true },
        { id: 'gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash Lite' },
      ],
    },
  ],
}

test('buildModelCatalog: computes active summary, default card, rail items, and host default markers', () => {
  const cat = buildModelCatalog(SAMPLE_LIST)
  assert.equal(cat.totalProviders, 4)
  assert.equal(cat.totalModels, 8)
  assert.equal(cat.activeSummary.mode, 'pinned')
  assert.equal(cat.activeSummary.modelTitle, 'Kimi K3')
  assert.equal(cat.activeSummary.providerLabel, 'Kimi Coding')
  assert.equal(cat.defaultOption.isSelected, false)
  assert.equal(cat.defaultOption.modelTitle, 'MiniMax-M4')
  assert.equal(cat.defaultOption.providerLabel, 'MiniMax CN')

  // Rail marks kimi-coding as owning the active selection
  const kimiRail = cat.railItems.find(item => item.id === 'kimi-coding')
  assert.equal(kimiRail.hasActive, true)
  assert.equal(kimiRail.count, 2)

  // MiniMax-M4 row is flagged as isHostDefault and supportsImages
  const mmSection = cat.sections.find(sec => sec.provider === 'minimax-cn')
  const mm4 = mmSection.models.find(m => m.id === 'MiniMax-M4')
  assert.equal(mm4.isHostDefault, true)
  assert.equal(mm4.supportsImages, true)
  assert.equal(mm4.isSelected, false)

  // Kimi K3 row is selected
  const kimiSection = cat.sections.find(sec => sec.provider === 'kimi-coding')
  assert.equal(kimiSection.models[0].isSelected, true)
})

test('buildModelCatalog: multi-token search filters across provider and model tokens and updates selectable items', () => {
  const cat = buildModelCatalog(SAMPLE_LIST, { query: 'google 3.1 pro' })
  assert.equal(cat.matchedModels, 1)
  assert.equal(cat.showDefaultCard, false)
  assert.equal(cat.sections.length, 1)
  assert.equal(cat.sections[0].provider, 'google')
  assert.equal(cat.sections[0].models[0].id, 'gemini-3.1-pro-preview')
  assert.deepEqual(cat.selectableItems, [
    { key: 'google::gemini-3.1-pro-preview', provider: 'google', model: 'gemini-3.1-pro-preview' },
  ])
})

test('buildModelCatalog: detects missing pinned model and surfaces call error', () => {
  const missingList = {
    ...SAMPLE_LIST,
    current: { provider: 'removed-provider', model: 'ghost-model' },
  }
  const cat = buildModelCatalog(missingList, { modelStatus: { ok: false, error: '401 Unauthorized' } })
  assert.equal(cat.activeSummary.mode, 'missing')
  assert.equal(cat.activeSummary.modelTitle, 'ghost-model')
  assert.equal(cat.activeSummary.providerLabel, 'removed-provider')
  assert.equal(cat.callError, '401 Unauthorized')
})

test('stepActiveKey: cycles cleanly forward and backward across selectable items', () => {
  const items = [
    { key: '__default__' },
    { key: 'a::1' },
    { key: 'b::2' },
  ]
  assert.equal(stepActiveKey(items, '__default__', 1), 'a::1')
  assert.equal(stepActiveKey(items, 'b::2', 1), '__default__')
  assert.equal(stepActiveKey(items, '__default__', -1), 'b::2')
  assert.equal(stepActiveKey(items, 'unknown', 1), '__default__')
  assert.equal(stepActiveKey([], '__default__', 1), null)
})

test('buildModelCatalog: disambiguates colliding model display names within the same provider via idHint', () => {
  const colliding = {
    default: null,
    current: null,
    providers: [
      {
        provider: 'custom',
        name: 'Custom',
        models: [
          { id: 'kimi-k3-v1', name: 'Kimi K3' },
          { id: 'kimi-k3-v2', name: 'Kimi K3' },
          { id: 'unique-id', name: 'Unique Model' },
        ],
      },
    ],
  }
  const cat = buildModelCatalog(colliding)
  const models = cat.sections[0].models
  assert.equal(models[0].idHint, 'kimi-k3-v1')
  assert.equal(models[1].idHint, 'kimi-k3-v2')
  assert.equal(models[2].idHint, '')
})

test('buildModelCatalog: supports 5-slot scene tabs, inherit fallback, and scene-scoped selection', () => {
  const slotted = {
    ...SAMPLE_LIST,
    slots: {
      visual: { provider: 'google', model: 'gemini-3.1-pro-preview' },
    },
  }
  const globalCat = buildModelCatalog(slotted, { slot: 'default' })
  assert.equal(globalCat.activeSlot, 'default')
  assert.equal(globalCat.customSlotCount, 1)
  assert.deepEqual(globalCat.slotTabs.map(t => t.id), ['default', 'write', 'prep', 'derive', 'visual'])
  assert.equal(globalCat.slotTabs.find(t => t.id === 'write').statusText, '继承全局')
  assert.equal(globalCat.slotTabs.find(t => t.id === 'visual').isOverridden, true)
  assert.equal(globalCat.slotTabs.find(t => t.id === 'visual').statusText, 'Gemini 3.1 Pro')

  // Switching to visual slot selects Gemini 3.1 Pro, marks google rail active, and offers inherit fallback
  const visualCat = buildModelCatalog(slotted, { slot: 'visual' })
  assert.equal(visualCat.activeSlot, 'visual')
  assert.equal(visualCat.defaultOption.key, '__inherit__')
  assert.equal(visualCat.defaultOption.isSelected, false)
  assert.equal(visualCat.defaultOption.modelTitle, 'Kimi K3')
  assert.equal(visualCat.railItems.find(i => i.id === 'google').hasActive, true)
  assert.equal(visualCat.railItems.find(i => i.id === 'kimi-coding').hasActive, false)
  const gSection = visualCat.sections.find(s => s.provider === 'google')
  assert.equal(gSection.models[0].isSelected, true)
  const kSection = visualCat.sections.find(s => s.provider === 'kimi-coding')
  assert.equal(kSection.models[0].isSelected, false)
  assert.equal(kSection.models[0].isGlobalDefault, true)

  // Switching to uncustomized write slot marks inherit card selected
  const writeCat = buildModelCatalog(slotted, { slot: 'write' })
  assert.equal(writeCat.defaultOption.key, '__inherit__')
  assert.equal(writeCat.defaultOption.isSelected, true)
  assert.equal(writeCat.activeSummary.mode, 'inherit')
})

test('applyModelSelectionToList: updates global current or individual scene slot cleanly', () => {
  const base = { ...SAMPLE_LIST, slots: { visual: { provider: 'google', model: 'gemini-3.1-pro-preview' } } }
  const nextWrite = applyModelSelectionToList(base, 'write', 'deepseek', 'deepseek-v4-pro')
  assert.deepEqual(nextWrite.slots, {
    visual: { provider: 'google', model: 'gemini-3.1-pro-preview' },
    write: { provider: 'deepseek', model: 'deepseek-v4-pro' },
  })
  const clearedVisual = applyModelSelectionToList(nextWrite, 'visual', '', '')
  assert.deepEqual(clearedVisual.slots, {
    write: { provider: 'deepseek', model: 'deepseek-v4-pro' },
  })
  const resetGlobal = applyModelSelectionToList(clearedVisual, 'default', '', '')
  assert.equal(resetGlobal.current, null)
  assert.deepEqual(resetGlobal.slots, {
    write: { provider: 'deepseek', model: 'deepseek-v4-pro' },
  })
})


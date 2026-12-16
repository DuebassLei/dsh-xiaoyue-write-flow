import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  callModel,
  configuredModelMaxTokens,
  modelInfo,
  modelSlotOverrides,
  modelVisionSupport,
  setModelOverride,
  setModelSlotOverrides,
} from '../src/ai.js'
import { MODEL_SLOTS, slotForTask } from '../src/model-slots.js'
import { publicSettings, readSettings, updateSettings } from '../src/settings.js'

test('slotForTask: maps all studio tasks to the 4 non-overlapping scene slots', () => {
  assert.deepEqual(MODEL_SLOTS.map(s => s.id), ['write', 'prep', 'derive', 'visual'])
  for (const task of ['article-review', 'review-grouping', 'draft', 'chat', 'fix', 'fixall', 'style-analyze', 'style-preview', 'write']) {
    assert.equal(slotForTask(task), 'write', task)
  }
  for (const task of ['prep-extract-brief', 'prep-cluster-notes', 'titles', 'subtitles', 'banner', 'report', 'prep']) {
    assert.equal(slotForTask(task), 'prep', task)
  }
  for (const task of ['derive-xhs-card', 'derive-xhs-cards', 'derive-thread', 'derive-jike', 'derive']) {
    assert.equal(slotForTask(task), 'derive', task)
  }
  for (const task of ['cover', 'inline-diagrams', 'svg-card-draft', 'cover-style-analyze', 'inline-style-analyze', 'inline-style-test-diagram', 'visual']) {
    assert.equal(slotForTask(task), 'visual', task)
  }
  assert.equal(slotForTask('unknown-task'), null)
  assert.equal(slotForTask(null), null)
})

test('modelInfo / callModel / visionSupport / maxTokens route by task slot with global fallback', async () => {
  const prepared = []
  const llm = {
    async listModels(provider) {
      if (provider === 'google') return [{ id: 'gemini-3.1-pro', inputModalities: ['text', 'image'] }]
      return [{ id: 'kimi-k3', inputModalities: ['text'] }]
    },
    async resolveModelInfo(provider, model) {
      if (provider === 'google' && model === 'gemini-3.1-pro') return { defaultMaxTokens: 32000 }
      return { defaultMaxTokens: 8000 }
    },
    async prepareCall(opts) {
      prepared.push({ provider: opts.provider, model: opts.model })
      return {
        config: {},
        async *stream() {
          yield { type: 'text-delta', text: 'ok' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  const ctx = {
    get: name => ({
      llm,
      agentDefaultModel: { currentSelection: () => ({ provider: 'minimax-cn', model: 'MiniMax-M4' }) },
    })[name] ?? null,
  }

  try {
    setModelOverride({ provider: 'kimi-coding', model: 'kimi-k3' })
    setModelSlotOverrides({
      visual: { provider: 'google', model: 'gemini-3.1-pro' },
      derive: { provider: 'google', model: 'gemini-3.1-pro' },
    })

    // Uncustomized slots inherit global override
    assert.deepEqual(modelInfo(ctx), { provider: 'kimi-coding', model: 'kimi-k3' })
    assert.deepEqual(modelInfo(ctx, 'draft'), { provider: 'kimi-coding', model: 'kimi-k3' })
    assert.deepEqual(modelInfo(ctx, 'prep-extract-brief'), { provider: 'kimi-coding', model: 'kimi-k3' })

    // Overridden slots route to their own provider/model
    assert.deepEqual(modelInfo(ctx, 'cover-style-analyze'), { provider: 'google', model: 'gemini-3.1-pro' })
    assert.deepEqual(modelInfo(ctx, 'derive-xhs-cards'), { provider: 'google', model: 'gemini-3.1-pro' })
    assert.deepEqual(modelSlotOverrides(), {
      visual: { provider: 'google', model: 'gemini-3.1-pro' },
      derive: { provider: 'google', model: 'gemini-3.1-pro' },
    })

    // Vision support & maxTokens honor scene slot
    assert.equal(await modelVisionSupport(ctx), false)
    assert.equal(await modelVisionSupport(ctx, 'cover-style-analyze'), true)
    assert.equal(await configuredModelMaxTokens(ctx), 8000)
    assert.equal(await configuredModelMaxTokens(ctx, 'derive-xhs-cards'), 32000)

    // Actual callModel routes each task to the right model
    await callModel(ctx, { system: 's', user: 'u', task: 'draft' })
    await callModel(ctx, { system: 's', user: 'u', task: 'cover-style-analyze' })
    assert.deepEqual(prepared, [
      { provider: 'kimi-coding', model: 'kimi-k3' },
      { provider: 'google', model: 'gemini-3.1-pro' },
    ])
  } finally {
    setModelOverride(null)
    setModelSlotOverrides({})
  }
})

test('settings: persists, updates, validates, and clears modelSlots cleanly', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-model-slots-'))
  assert.deepEqual((await readSettings(root)).modelSlots, {})

  const saved = await updateSettings(root, {
    modelSlots: {
      write: { provider: 'kimi-coding', model: 'kimi-k3' },
      visual: { provider: 'google', model: 'gemini-3.1-pro' },
    },
  })
  assert.deepEqual(saved.modelSlots, {
    write: { provider: 'kimi-coding', model: 'kimi-k3' },
    visual: { provider: 'google', model: 'gemini-3.1-pro' },
  })
  assert.deepEqual(publicSettings(saved).modelSlots, saved.modelSlots)

  // Clear one slot while preserving the other
  const cleared = await updateSettings(root, {
    modelSlots: {
      write: { provider: '', model: '' },
    },
  })
  assert.deepEqual(cleared.modelSlots, {
    visual: { provider: 'google', model: 'gemini-3.1-pro' },
  })

  // Reject invalid slot name or half-filled provider/model
  await assert.rejects(updateSettings(root, { modelSlots: { nope: { provider: 'a', model: 'b' } } }), /不支持的模型场景/)
  await assert.rejects(updateSettings(root, { modelSlots: { prep: { provider: 'a', model: '' } } }), /一起填/)
})

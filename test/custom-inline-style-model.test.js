import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  applyInlineTestJobToDraft,
  buildInlineRefinePayload,
  buildInlineSavePayload,
  canUseInlineStyleReference,
  createInlineWizardDraft,
  isInlineWizardDirty,
  markInlinePreviewStaleOnDraftChange,
} from '../client/custom-inline-style-model.js'

test('custom-inline-style-model.js 保持浏览器安全无 node:* 引用', async () => {
  const source = await readFile(new URL('../client/custom-inline-style-model.js', import.meta.url), 'utf8')
  assert.ok(!/from\s+['"]node:/.test(source))
})

test('createInlineWizardDraft 与 isInlineWizardDirty 覆盖全部可编辑字段', () => {
  const initial = createInlineWizardDraft({
    id: 'custom-inline-11223344',
    name: '暖白手绘',
    description: '温暖纸感与低饱和粉彩',
    userRequirement: '温暖、手绘',
    template: '16:9 warm hand-drawn infographic.',
    guidance: '保持大量留白',
    previewUrl: 'dsh-xiaoyue-write-flow/inline-styles/preview?id=custom-inline-11223344',
  })
  assert.equal(isInlineWizardDirty(initial, createInlineWizardDraft(initial)), false)
  assert.equal(isInlineWizardDirty(initial, { ...initial, name: '新名字' }), true)
  assert.equal(isInlineWizardDirty(initial, { ...initial, description: '新简介' }), true)
  assert.equal(isInlineWizardDirty(initial, { ...initial, userRequirement: '新诉求' }), true)
  assert.equal(isInlineWizardDirty(initial, { ...initial, template: '新模板' }), true)
  assert.equal(isInlineWizardDirty(initial, { ...initial, guidance: '新指引' }), true)
  assert.equal(isInlineWizardDirty(initial, { ...initial, useStyleReference: true }), true)
  assert.equal(isInlineWizardDirty(initial, { ...initial, referenceImages: ['data:image/jpeg;base64,AA=='] }), true)
  assert.equal(isInlineWizardDirty(initial, { ...initial, previewDraftToken: '11111111-1111-4111-8111-111111111111' }), true)
})

test('样图过期与任务应用：仅风格变化标过期，jobId 不匹配不污染草稿', () => {
  const initial = createInlineWizardDraft({
    name: '手绘风',
    template: '16:9 hand-drawn.',
    guidance: '旧指引',
    previewUrl: 'dsh-xiaoyue-write-flow/inline-styles/preview?id=custom-inline-11223344',
  })
  assert.equal(markInlinePreviewStaleOnDraftChange(initial, { ...initial, name: '改名' }), false)
  assert.equal(markInlinePreviewStaleOnDraftChange(initial, { ...initial, template: '新模板' }), true)
  assert.equal(markInlinePreviewStaleOnDraftChange(initial, { ...initial, guidance: '新指引' }), true)
  assert.equal(markInlinePreviewStaleOnDraftChange(initial, { ...initial, useStyleReference: true }), true)
  assert.equal(markInlinePreviewStaleOnDraftChange(initial, { ...initial, referenceImages: ['data:image/jpeg;base64,BB=='] }), true)

  const job = {
    jobId: 'job-1',
    status: 'succeeded',
    result: {
      draftToken: '22222222-2222-4222-8222-222222222222',
      previewUrl: 'dsh-xiaoyue-write-flow/inline-styles/draft-preview?token=22222222-2222-4222-8222-222222222222',
      prompt: 'final prompt',
      diagram: { kind: 'flow', title: '写作流水线', brief: '步骤一到步骤二' },
    },
  }
  const applied = applyInlineTestJobToDraft({ ...initial, previewStale: true }, job, 'job-1')
  assert.equal(applied.previewStale, false)
  assert.equal(applied.previewDraftToken, job.result.draftToken)
  assert.equal(applied.previewUrl, job.result.previewUrl)
  assert.equal(applied.lastTestPrompt, 'final prompt')
  assert.deepEqual(applied.lastTestDiagram, job.result.diagram)
  assert.equal(applyInlineTestJobToDraft(initial, job, 'other-job'), initial)
})

test('buildInlineRefinePayload 使用最新手改草稿并携带会话参考图', () => {
  const current = createInlineWizardDraft({
    name: '用户手改名',
    description: '用户手改简介',
    userRequirement: '原始诉求',
    template: '用户手改模板',
    guidance: '用户手改指引',
    referenceImages: ['data:image/jpeg;base64,CC=='],
  })
  assert.deepEqual(buildInlineRefinePayload(current, ' 背景更暖 '), {
    referenceImages: ['data:image/jpeg;base64,CC=='],
    requirement: '原始诉求',
    adjustment: '背景更暖',
    draft: {
      name: '用户手改名',
      description: '用户手改简介',
      template: '用户手改模板',
      guidance: '用户手改指引',
    },
  })
})

test('buildInlineSavePayload 遵循样图优先、参考图兜底与单图风格参考约束', () => {
  const ref1 = 'data:image/jpeg;base64,R1=='
  const ref2 = 'data:image/jpeg;base64,R2=='
  const withDraft = createInlineWizardDraft({
    name: '新风格',
    description: '描',
    template: '16:9 template',
    referenceImages: [ref1, ref2],
    previewDraftToken: '33333333-3333-4333-8333-333333333333',
  })
  const p1 = buildInlineSavePayload(withDraft, 'create')
  assert.equal(p1.previewDraftToken, withDraft.previewDraftToken)
  assert.equal('fallbackReferenceImage' in p1, false)
  assert.equal('styleReferenceImage' in p1, false)

  const createWithRef = createInlineWizardDraft({ name: '参考图兜底', description: '描', template: '16:9 template', referenceImages: [ref1, ref2] })
  const p2 = buildInlineSavePayload(createWithRef, 'create')
  assert.equal(p2.fallbackReferenceImage, ref1)
  assert.equal(p2.useStyleReference, false)

  const editKeep = createInlineWizardDraft({ id: 'custom-inline-abcd1234', name: '编辑保留', description: '描', template: '16:9 template', previewUrl: 'old' })
  const p3 = buildInlineSavePayload(editKeep, 'edit')
  assert.equal(p3.id, editKeep.id)
  assert.equal('previewDraftToken' in p3, false)
  assert.equal('fallbackReferenceImage' in p3, false)

  const singleRef = createInlineWizardDraft({ name: '单图风', description: '描', template: '16:9 template', referenceImages: [ref1], useStyleReference: true })
  assert.equal(canUseInlineStyleReference(singleRef), true)
  const p4 = buildInlineSavePayload(singleRef, 'create')
  assert.equal(p4.useStyleReference, true)
  assert.equal(p4.styleReferenceImage, ref1)
  assert.equal(canUseInlineStyleReference(createInlineWizardDraft({ referenceImages: [ref1, ref2], useStyleReference: true })), false)

  // 编辑已有单图参考风格：切换为多图重构或纯文字重构时自动携带 clearStyleReference
  const editMulti = createInlineWizardDraft({
    id: 'custom-inline-abcd1234',
    name: '多图重构',
    description: '描',
    template: '16:9 template',
    hasStyleReference: true,
    useStyleReference: true,
    referenceImages: [ref1, ref2],
  })
  const p5 = buildInlineSavePayload(editMulti, 'edit')
  assert.equal(p5.clearStyleReference, true)
  assert.equal(p5.useStyleReference, false)
  assert.equal('styleReferenceImage' in p5, false)

  const editCleared = createInlineWizardDraft({
    id: 'custom-inline-abcd1234',
    name: '纯文字重构',
    description: '描',
    template: '16:9 template',
    hasStyleReference: true,
    clearStyleReference: true,
  })
  assert.equal(canUseInlineStyleReference(editCleared), false)
  assert.equal(isInlineWizardDirty(createInlineWizardDraft({ ...editCleared, clearStyleReference: false }), editCleared), true)
  const p6 = buildInlineSavePayload(editCleared, 'edit')
  assert.equal(p6.clearStyleReference, true)
  assert.equal(p6.useStyleReference, false)
})

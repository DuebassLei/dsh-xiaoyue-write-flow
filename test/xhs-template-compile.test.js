import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { normalizeXhs } from '../src/derive-shared.js'
import {
  applyPersonalTemplateEnhancement,
  createPersonalTemplate,
  deletePersonalTemplate,
  renamePersonalTemplate,
  resetPersonalTemplateCaches,
  resolveTemplateForGeneration,
  touchPersonalTemplateLastUsed,
} from '../src/xhs-personal-templates.js'
import { compilePersonalTemplateSnapshot, freezeSnapshot, selectPage } from '../src/xhs-template-compile.js'
import { renderTemplatePreviews } from '../src/xhs-template-preview.js'
import { bytes } from '../src/xhs-template-shared.js'

const FIXTURE_URL = new URL('./fixtures/xhs-personal-template.json', import.meta.url)

test('Task 13: 16 KiB 快照编译剔除源稿与预览字段、不截坏 HTML，并遵守中文多字节 UTF-8 预算', async () => {
  const fixture = JSON.parse(await readFile(FIXTURE_URL, 'utf8'))
  const snapshot = compilePersonalTemplateSnapshot(fixture)
  assert.ok(bytes(snapshot) <= 16384)
  assert.equal(snapshot.revision, 2)
  assert.equal(snapshot.id, fixture.id)
  assert.doesNotMatch(JSON.stringify(snapshot), /articleId|runId|preview-|\.jobs/)

  // 构造超大中文模板（含多个构图、样板与长母题，超过 16 KiB），验证按优先级稳定裁剪且 HTML 完整不截断
  const bigSkeleton = `<header class="cd-header"><span>{{badge}}</span><span>{{folio}}</span></header><main class="cd-main"><h1>{{heading}}</h1><ul>${Array.from({ length: 48 }, () => '<li class="xt-c1"><span>{{item}}</span></li>').join('')}</ul><svg viewBox="0 0 944 220" aria-hidden="true"><path d="M0 170 Q240 110 480 156 T944 132 L944 220 L0 220 Z" fill="var(--xhs-accent)" /></svg></main>`
  const bigRecord = {
    ...structuredClone(fixture),
    name: '青绿山水横卷长名测试模板',
    spec: {
      ...structuredClone(fixture.spec),
      rhythm: '开篇远山留白，中段层叠推进，末页归舟呼应。'.repeat(18),
      designLanguage: '宋体大标题配合清淡纸色与细线页眉，重点克制点睛。'.repeat(18),
      layouts: [
        { role: 'cover', pattern: 'cover-hero', regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.2] }, { slot: 'art', box: [0.06, 0.35, 0.88, 0.4] }] },
        { role: 'interior', pattern: 'interior-text', requiresImage: false, capacity: 180, regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.16] }, { slot: 'body', box: [0.06, 0.3, 0.88, 0.5] }] },
        { role: 'interior', pattern: 'interior-shot', requiresImage: true, capacity: 120, regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.16] }, { slot: 'image', box: [0.06, 0.28, 0.88, 0.32] }, { slot: 'body', box: [0.06, 0.64, 0.88, 0.24] }] },
        { role: 'interior', pattern: 'interior-extra', requiresImage: false, capacity: 140, regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.16] }, { slot: 'body', box: [0.06, 0.3, 0.88, 0.5] }, { slot: 'meta', box: [0.06, 0.85, 0.88, 0.08] }] },
        { role: 'quote', pattern: 'quote-center', regions: [{ slot: 'body', box: [0.1, 0.3, 0.8, 0.3] }] },
        { role: 'end', pattern: 'end-boat', regions: [{ slot: 'title', box: [0.06, 0.12, 0.88, 0.22] }, { slot: 'art', box: [0.06, 0.41, 0.88, 0.29] }] },
      ],
      exemplars: [
        { role: 'cover', pattern: 'cover-hero', skeletonHtml: bigSkeleton, pageCss: '.xhs-artboard .xt-c1 { border-left: 2px solid var(--xhs-accent); padding: 8px; }'.repeat(12) },
        { role: 'interior', pattern: 'interior-text', skeletonHtml: bigSkeleton, pageCss: '.xhs-artboard .xt-c1 { margin: 6px; padding: 10px; }'.repeat(12) },
        { role: 'end', pattern: 'end-boat', skeletonHtml: bigSkeleton, pageCss: '.xhs-artboard .xt-c1 { border-top: 1px solid var(--xhs-line); }'.repeat(12) },
      ],
      motifs: Array.from({ length: 8 }, (_, idx) => ({
        name: `山水母题名称第${idx + 1}号`,
        variation: '远山淡青近山浓绿，朱红小日点睛，江面大面积留白。'.repeat(10),
        evidence: [1, 3, 8],
        confidence: idx < 2 ? 'high' : 'low',
      })),
    },
  }
  assert.ok(bytes(bigRecord.spec) > 16384, '输入样例应大于 16 KiB 以触发预算裁剪')
  const compact = compilePersonalTemplateSnapshot(bigRecord)
  assert.ok(bytes(compact) <= 16384)
  // 无图内页与截图内页两种候选均保留，便于蓝图返回后按页匹配
  assert.ok(compact.spec.layouts.some(l => l.role === 'interior' && !l.requiresImage))
  assert.ok(compact.spec.layouts.some(l => l.role === 'interior' && l.requiresImage))
  // 保留下来的 exemplar HTML 标签完整闭合，未被暴力截断
  for (const ex of compact.spec.exemplars ?? []) {
    assert.ok(ex.skeletonHtml.endsWith('</main>') || ex.skeletonHtml.endsWith('</div>'))
  }

  // freezeSnapshot 拒绝超 16 KiB 编译产物
  assert.throws(
    () => freezeSnapshot(fixture, { ...fixture.spec, rhythm: '山'.repeat(600) }, { maxBytes: 512 }),
    err => err.status === 400,
  )
})

test('Task 13: 启动修订校验（同指纹 basic→ready 自动升级、lastUsedAt 不升修订、删模板 404、改版冲突 409）与 normalizeXhs 防伪造', async t => {
  const root = await mkdtemp(join(tmpdir(), 'xhs-compile-'))
  t.after(async () => {
    resetPersonalTemplateCaches(root)
    await rm(root, { recursive: true, force: true })
  })

  const fixture = JSON.parse(await readFile(FIXTURE_URL, 'utf8'))
  const created = await createPersonalTemplate(root, {
    operationId: 'op_rev_1',
    onSourceConflict: 'check',
    source: { articleId: 'a1', runId: 'r6' },
    extraction: { eligiblePages: 7, totalPages: 8, referencePage: 2 },
    spec: fixture.spec,
    previews: renderTemplatePreviews(fixture.spec),
  })
  assert.equal(created.template.revision, 1)

  // lastUsedAt 不推进内容 revision
  const touched = await touchPersonalTemplateLastUsed(root, created.id)
  assert.equal(touched.revision, 1)
  assert.ok(touched.lastUsedAt)

  // 同指纹后台提炼完成 basic(rev 1) -> ready(rev 2)
  const enhanced = await applyPersonalTemplateEnhancement(root, {
    id: created.id,
    fingerprint: created.template.source.fingerprint,
    suggestedName: '青绿山水 · 横卷',
    patchSpec: {
      motifs: [{ name: '远山与归舟', variation: '近浓远淡', evidence: [1, 8], confidence: 'high' }],
      rhythm: '开篇见山，末页归舟',
    },
  })
  assert.equal(enhanced.revision, 2)
  assert.equal(enhanced.extraction.status, 'ready')

  // 用增强前的 revision=1 启动生成：同指纹纯 basic->ready 静默自动升级到 rev 2，不弹 409
  const resolved = await resolveTemplateForGeneration(root, {
    templateId: created.id,
    templateRevision: 1,
  })
  assert.equal(resolved.revision, 2)
  assert.equal(resolved.autoUpgraded, true)

  // 改名升到 rev 3 只是元数据变化：旧 rev 1 仍按同指纹增强自动升级，rev 2 直接放行，均不弹 409
  await renamePersonalTemplate(root, { id: created.id, name: '我的横卷', expectedRevision: 2 })
  const afterRenameFromBasic = await resolveTemplateForGeneration(root, { templateId: created.id, templateRevision: 1 })
  assert.equal(afterRenameFromBasic.revision, 3)
  assert.equal(afterRenameFromBasic.autoUpgraded, true)
  const afterRenameFromReady = await resolveTemplateForGeneration(root, { templateId: created.id, templateRevision: 2 })
  assert.equal(afterRenameFromReady.autoUpgraded, false)
  // 客户端持有不存在的未来修订号属于真正的版本冲突，返回 409
  await assert.rejects(
    () => resolveTemplateForGeneration(root, { templateId: created.id, templateRevision: 9 }),
    err => err.status === 409,
  )

  // 删除后返回 404
  await deletePersonalTemplate(root, { id: created.id, expectedRevision: 3 })
  await assert.rejects(
    () => resolveTemplateForGeneration(root, { templateId: created.id, templateRevision: 3 }),
    err => err.status === 404,
  )

  // normalizeXhs 严禁采信模型伪造的 templateSnapshot；仅接纳宿主冻结的 trustedTemplateSnapshot，切 kit 清除快照
  const baseDeck = {
    deckStyle: 'editorial',
    title: '测试标题',
    body: '这是一段超过一百个字符的正常小红书笔记正文内容，用来验证宿主冻结快照、禁止模型伪造快照、以及主动切换内置模板清除个人模板快照的完整行为。'.repeat(2),
    tags: ['测试', '效率', '笔记'],
    cards: [
      { kind: 'cover', heading: '封面标题', lines: ['副标题'] },
      { kind: 'list', heading: '要点一', lines: ['第一条', '第二条'] },
      { kind: 'steps', heading: '步骤页', lines: ['第一步', '第二步', '第三步'] },
      { kind: 'grid', heading: '矩阵页', lines: ['模块一', '模块二'] },
      { kind: 'end', heading: '总结', lines: ['欢迎评论'] },
    ],
  }
  const forged = normalizeXhs({
    ...baseDeck,
    templateSnapshot: compilePersonalTemplateSnapshot(fixture),
  }, { mode: 'auto' })
  assert.equal(forged.templateSnapshot, undefined)

  const trustedSnap = compilePersonalTemplateSnapshot(fixture)
  const pinned = normalizeXhs(baseDeck, { mode: 'personal', trustedTemplateSnapshot: trustedSnap })
  assert.equal(pinned.mode, 'personal')
  assert.deepEqual(pinned.templateSnapshot, trustedSnap)

  const switchedToKit = normalizeXhs({
    ...baseDeck,
    templateSnapshot: trustedSnap,
  }, { mode: 'kit', allowArchivedSnapshot: true })
  assert.equal(switchedToKit.mode, 'kit')
  assert.equal(switchedToKit.templateSnapshot, undefined)

  // 宿主未传 mode（CLI / 旧客户端写回）时，模型输出的 mode 与 templateOverrides 一律不采信
  const modelForgedMode = normalizeXhs({ ...baseDeck, mode: 'personal', templateOverrides: ['accent'] })
  assert.equal(modelForgedMode.mode, undefined)
  assert.equal(modelForgedMode.templateOverrides, undefined)
  const autoForgedOverrides = normalizeXhs({ ...baseDeck, templateOverrides: ['accent'] }, { mode: 'auto' })
  assert.equal(autoForgedOverrides.templateOverrides, undefined)
})

test('Task 15: selectPage 按角色、图片要求与字符容量筛选兼容构图与样板，不跨角色命中且不修改快照', async () => {
  const fixture = JSON.parse(await readFile(FIXTURE_URL, 'utf8'))
  const beforeJson = JSON.stringify(fixture.spec)

  // 定稿 fixture 中尾页无 capacity，内页样板不能跨角色命中
  const end = selectPage(fixture.spec, 'end', false, 1)
  assert.equal(end.layouts.length, 1)
  assert.equal(end.exemplars.length, 0)

  const testSpec = {
    layouts: [
      { role: 'end' },
      { role: 'end', capacity: 0 },
      { role: 'end', capacity: 20, pattern: 'a' },
      { role: 'end', requiresImage: true, capacity: 40 },
    ],
    exemplars: [
      { role: 'end', pattern: 'a' },
      { role: 'cover', pattern: 'a' },
    ],
  }
  const pick = selectPage(testSpec, 'end', false, 20)
  assert.deepEqual(pick.layouts.map(l => l.capacity), [20, undefined])
  assert.deepEqual(pick.exemplars, [testSpec.exemplars[0]])
  assert.ok(pick.exemplars.length <= 2 && pick.exemplars.every(s => !s.requiresImage))

  // 有截图时可选 requiresImage 构图；超容量时过滤掉小容量构图，无兼容构图返回空数组
  const withImg = selectPage(testSpec, 'end', true, 35)
  assert.equal(withImg.layouts[0].capacity, 40)
  const overCap = selectPage({ layouts: [{ role: 'interior', capacity: 15 }], exemplars: [] }, 'interior', false, 80)
  assert.deepEqual(overCap, { layouts: [], exemplars: [] })

  // 只读派生，绝不改动原快照
  assert.equal(JSON.stringify(fixture.spec), beforeJson)
})

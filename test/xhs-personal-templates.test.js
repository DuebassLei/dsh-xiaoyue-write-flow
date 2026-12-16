import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { linkDir } from './helpers/symlink.js'
import {
  computePersonalTemplateFingerprint,
  createPersonalTemplate,
  deletePersonalTemplate,
  getPersonalTemplate,
  listPersonalTemplates,
  readPersonalTemplatePreview,
  renamePersonalTemplate,
  resetPersonalTemplateCaches,
} from '../src/xhs-personal-templates.js'
import { renderTemplatePreviews } from '../src/xhs-template-preview.js'

const FIXTURE_URL = new URL('./fixtures/xhs-personal-template.json', import.meta.url)

async function loadFixtureSpec() {
  const raw = JSON.parse(await readFile(FIXTURE_URL, 'utf8'))
  return raw.spec
}

function makeCaptureInput(spec, overrides = {}) {
  return {
    operationId: overrides.operationId ?? 'op_test_001',
    onSourceConflict: overrides.onSourceConflict ?? 'check',
    source: {
      articleId: 'a1',
      runId: 'r6',
      ...(overrides.source || {}),
    },
    extraction: {
      eligiblePages: 7,
      totalPages: 8,
      referencePage: 2,
      ...(overrides.extraction || {}),
    },
    spec: overrides.spec ?? spec,
    previews: overrides.previews ?? renderTemplatePreviews(overrides.spec ?? spec),
  }
}

test('Task 9: 并行双击幂等去重、异载荷同操作ID拒绝、同源改版冲突确认与另存新版', async t => {
  const root = await mkdtemp(join(tmpdir(), 'xhs-pt-'))
  t.after(async () => {
    resetPersonalTemplateCaches(root)
    await rm(root, { recursive: true, force: true })
  })

  const spec = await loadFixtureSpec()
  const payloadA = makeCaptureInput(spec, { operationId: 'op_dbl_1' })
  const payloadB = makeCaptureInput(spec, { operationId: 'op_dbl_2' })

  // 并行双击收藏：串行锁内只创建一条记录，分别返回 201 与 200 且 ID 相同
  const [a, b] = await Promise.all([
    createPersonalTemplate(root, payloadA),
    createPersonalTemplate(root, payloadB),
  ])
  assert.deepEqual([a.status, b.status].sort(), [200, 201])
  assert.equal(a.id, b.id)
  assert.equal([a.created, b.created].filter(Boolean).length, 1)
  assert.equal(a.template.nameCustomized, false)
  assert.match(a.template.id, /^xpt_[0-9a-f]{8,32}$/)
  assert.equal(a.template.extraction.status, 'basic')

  // 同一 operationId 同载荷重放返回 200 且不新建
  const replay = await createPersonalTemplate(root, payloadA)
  assert.equal(replay.status, 200)
  assert.equal(replay.id, a.id)
  assert.equal(replay.created, false)

  // 同一 operationId 复用异载荷拒绝（409）
  const alteredSpec = structuredClone(spec)
  alteredSpec.tweaks.accent = '#224466'
  await assert.rejects(
    () => createPersonalTemplate(root, makeCaptureInput(alteredSpec, { operationId: 'op_dbl_1' })),
    err => err.status === 409,
  )

  // 同一来源画面已变（指纹变化），onSourceConflict='check' 返回 source_modified，不覆盖原模板
  const changed = await createPersonalTemplate(root, makeCaptureInput(alteredSpec, {
    operationId: 'op_changed_check',
    onSourceConflict: 'check',
  }))
  assert.equal(changed.status, 200)
  assert.equal(changed.conflict, 'source_modified')
  assert.equal(changed.created, false)

  // 用户确认另存新版时使用新的 operationId 和 onSourceConflict='create'
  const forked = await createPersonalTemplate(root, makeCaptureInput(alteredSpec, {
    operationId: 'op_changed_create',
    onSourceConflict: 'create',
  }))
  assert.equal(forked.status, 201)
  assert.equal(forked.created, true)
  assert.notEqual(forked.id, a.id)

  const listed = await listPersonalTemplates(root)
  assert.equal(listed.templates.length, 2)
  assert.equal(listed.warnings.length, 0)

  // 指纹排除时间与缩放，相同视觉特征稳定一致
  const fp1 = computePersonalTemplateFingerprint({ spec, referencePage: 2 })
  const fp2 = computePersonalTemplateFingerprint({ spec: structuredClone(spec), referencePage: 2, zoom: 0.35, timestamp: '2026-12-15T00:00:00Z' })
  const fp3 = computePersonalTemplateFingerprint({ spec: alteredSpec, referencePage: 2 })
  assert.equal(fp1, fp2)
  assert.notEqual(fp1, fp3)
})

test('Task 9: 原子暂存故障清理、未提交/坏包/符号链接隔离与缓存重置', async t => {
  const root = await mkdtemp(join(tmpdir(), 'xhs-pt-edge-'))
  const outsideDir = await mkdtemp(join(tmpdir(), 'xhs-pt-outside-'))
  t.after(async () => {
    resetPersonalTemplateCaches(root)
    await rm(root, { recursive: true, force: true })
    await rm(outsideDir, { recursive: true, force: true })
  })

  const spec = await loadFixtureSpec()

  // 注入写入失败：不留半成品目录，也不残留已提交记录
  let writeCount = 0
  const failingFs = {
    ...(await import('node:fs/promises')),
    async writeFile(filePath, ...rest) {
      writeCount += 1
      if (String(filePath).endsWith('template.json')) {
        const err = new Error('disk_full_simulated')
        err.code = 'ENOSPC'
        throw err
      }
      const fsMod = await import('node:fs/promises')
      return fsMod.writeFile(filePath, ...rest)
    },
  }
  await assert.rejects(
    () => createPersonalTemplate(root, makeCaptureInput(spec, { operationId: 'op_fail_write' }), { fs: failingFs }),
    err => err.code === 'ENOSPC',
  )
  assert.ok(writeCount >= 1)
  const afterFail = await listPersonalTemplates(root)
  assert.equal(afterFail.templates.length, 0)
  const dirEntries = await readdir(join(root, 'xhs-templates')).catch(() => [])
  assert.deepEqual(dirEntries.filter(n => n.startsWith('.staging-') || n.startsWith('xpt_')), [])

  // 正常写入一套，再放一个损坏包、一个未提交暂存目录和一个越界符号链接
  const ok = await createPersonalTemplate(root, makeCaptureInput(spec, { operationId: 'op_good_1' }))
  assert.equal(ok.status, 201)

  const templatesDir = join(root, 'xhs-templates')
  await mkdir(join(templatesDir, 'xpt_deadbeef'), { recursive: true })
  await writeFile(join(templatesDir, 'xpt_deadbeef', 'template.json'), '{corrupt json')
  await mkdir(join(templatesDir, '.staging-xpt_11223344-abcd'), { recursive: true })
  await writeFile(join(templatesDir, '.staging-xpt_11223344-abcd', 'preview-end.svg'), '<svg/>')

  await writeFile(join(outsideDir, 'template.json'), JSON.stringify(ok.template))
  await linkDir(outsideDir, join(templatesDir, 'xpt_feedface'))

  const scan = await listPersonalTemplates(root)
  assert.equal(scan.templates.length, 1)
  assert.equal(scan.templates[0].id, ok.id)
  assert.ok(scan.warnings.length >= 2, '损坏包与符号链接目录应记录告警而不阻塞正常列表')

  // 越界 ID 或符号链接预览读取直接拒绝
  await assert.rejects(() => getPersonalTemplate(root, '../escape'), err => err.status === 400)
  await assert.rejects(() => readPersonalTemplatePreview(root, 'xpt_feedface', 'end'), err => err.status === 400)

  // 预览读取返回白名单校验后的 SVG，且改名/删除遵守修订冲突保护
  const preview = await readPersonalTemplatePreview(root, ok.id, 'end')
  assert.ok(preview?.svg)
  assert.match(preview.svg, /viewBox="0 0 1080 1440"/)

  const renamed = await renamePersonalTemplate(root, { id: ok.id, name: '我的横卷', expectedRevision: 1 })
  assert.equal(renamed.name, '我的横卷')
  assert.equal(renamed.nameCustomized, true)
  assert.equal(renamed.revision, 2)
  await assert.rejects(
    () => renamePersonalTemplate(root, { id: ok.id, name: '过期改名', expectedRevision: 1 }),
    err => err.status === 409,
  )

  // resetPersonalTemplateCaches 清空内存操作回执
  resetPersonalTemplateCaches(root)
  const deleted = await deletePersonalTemplate(root, { id: ok.id, expectedRevision: 2 })
  assert.equal(deleted.deleted, true)
  assert.equal(await getPersonalTemplate(root, ok.id), null)
})

test('收藏入口信任边界：语义字段丢弃、结构签名重写、字体白名单、样张服务端重建', async t => {
  const root = await mkdtemp(join(tmpdir(), 'xhs-pt-trust-'))
  t.after(async () => {
    resetPersonalTemplateCaches(root)
    await rm(root, { recursive: true, force: true })
  })
  const SECRET = '王小明13800138000'
  const base = await loadFixtureSpec()
  const spec = structuredClone(base)
  spec.motifs = [{ name: SECRET, variation: SECRET, evidence: [1], confidence: 'high' }]
  spec.rhythm = SECRET
  spec.designLanguage = SECRET
  spec.tags = [SECRET]
  spec.avoid = [SECRET]
  spec.type = { ...(spec.type || {}), title: { ...(spec.type?.title || {}), family: `Wang Xiaoming 13800138000, Songti SC, serif` } }
  spec.layouts = spec.layouts.map(l => ({ ...l, pattern: `${SECRET}-title`, topology: `wangxiaoming13800138000|root(div)` }))
  spec.exemplars = (spec.exemplars || []).map(e => ({ ...e, pattern: `${SECRET}-title`, topology: `secret-${SECRET}` }))

  // 客户端提交大模块（40px）伪二维码样张：语法合法，但必须被服务端重建替换
  const qrRects = Array.from({ length: 120 }, (_, i) => `<rect x="${(i % 11) * 40}" y="${Math.floor(i / 11) * 40}" width="40" height="40" fill="#000000"/>`).join('')
  const hostile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1440">${qrRects}</svg>`
  const previews = Object.fromEntries(Object.keys(renderTemplatePreviews(base)).map(role => [role, hostile]))

  const created = await createPersonalTemplate(root, makeCaptureInput(spec, { operationId: 'op_trust_1', previews }))
  assert.equal(created.status, 201)
  const record = await getPersonalTemplate(root, created.id)
  const persisted = JSON.stringify(record)
  assert.equal(persisted.includes('13800138000'), false)
  assert.equal(persisted.includes('王小明'), false)
  assert.equal(/wangxiaoming/i.test(persisted), false)
  for (const key of ['motifs', 'rhythm', 'designLanguage', 'tags', 'avoid']) {
    assert.equal(record.spec[key], undefined, `${key} 不应由收藏入口写入`)
  }
  assert.match(record.spec.type.title.family, /Songti SC/)

  for (const role of Object.keys(previews)) {
    const preview = await readPersonalTemplatePreview(root, created.id, role)
    if (!preview) continue
    const rects = preview.svg.match(/<rect\b/g) || []
    assert.ok(rects.length < 40, `${role} 样张不应保留客户端提交的伪二维码`)
  }
})

test('损坏包（坏 JSON）与孤儿目录（缺 template.json）返回 422 并可删除', async t => {
  const root = await mkdtemp(join(tmpdir(), 'xhs-pt-corrupt-'))
  t.after(async () => {
    resetPersonalTemplateCaches(root)
    await rm(root, { recursive: true, force: true })
  })
  const spec = await loadFixtureSpec()
  const created = await createPersonalTemplate(root, makeCaptureInput(spec, { operationId: 'op_corrupt_1' }))
  const dir = join(root, 'xhs-templates', created.id)
  await writeFile(join(dir, 'template.json'), '{ not json', 'utf8')
  await assert.rejects(() => getPersonalTemplate(root, created.id), err => err.status === 422 && err.code === 'template_corrupt')
  await deletePersonalTemplate(root, { id: created.id, expectedRevision: 1 })
  assert.equal((await readdir(join(root, 'xhs-templates'))).includes(created.id), false)

  const orphan = 'xpt_0badc0de'
  await mkdir(join(root, 'xhs-templates', orphan), { recursive: true })
  await mkdir(join(root, 'xhs-templates', '.staging-xpt_dead-0000'), { recursive: true })
  await deletePersonalTemplate(root, { id: orphan })
  const left = await readdir(join(root, 'xhs-templates'))
  assert.equal(left.includes(orphan), false)
  assert.equal(left.some(name => name.startsWith('.staging-') || name.startsWith('.trash-')), false)
  await assert.rejects(() => deletePersonalTemplate(root, { id: orphan }), err => err.status === 404)
})

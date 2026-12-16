import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { mkdir, readdir, readFile, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { linkDir, supportsFileSymlink } from './helpers/symlink.js'
import {
  analyzeCustomInlineStyle,
  CUSTOM_INLINE_STYLE_LIMITS,
  deleteCustomInlineStyle,
  detectInlineImageContentType,
  listCustomInlineStyles,
  pruneExpiredInlineDrafts,
  readCustomInlineStyle,
  readCustomInlineStylePreview,
  readCustomInlineStyleReferenceDataUrl,
  readInlineDraftPreview,
  saveCustomInlineStyle,
  saveInlineDraftPreview,
  validateCustomInlineStyleInput,
} from '../src/custom-inline-styles.js'
import { previewCustomInlineStyle } from '../src/custom-inline-style-preview.js'
import { generateInlineImage, inlineDiagramPrompt } from '../src/inline-assets.js'
import { listInlineStyles, loadInlineStyle, readInlineStyleCatalog } from '../src/inline-skill.js'

const crcTable = (() => {
  const table = []
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) >>> 0 : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()
const crc32 = buf => {
  let crc = 0xffffffff
  for (const byte of buf) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
function makePng(width = 160, height = 90) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    const off = y * (width * 3 + 1)
    for (let x = 0; x < width; x++) {
      const p = off + 1 + x * 3
      raw[p] = 0x22
      raw[p + 1] = 0x44
      raw[p + 2] = 0x88
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const VALID_TEMPLATE = '16:9 warm hand-drawn explanatory diagram. Cream background, low-saturation pastel cards, black ink outlines, generous whitespace, no photographs, no 3D.'

function mockLlmCtx({ replies, modalities = ['text', 'image'], onCall = null }) {
  let index = 0
  return {
    get: name => ({
      agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
      llm: {
        listModels: async () => [{ id: 'm', ...(modalities ? { inputModalities: modalities } : {}) }],
        prepareCall: async () => ({
          config: {},
          async *stream(req) {
            onCall?.(req)
            const next = replies[Math.min(index++, replies.length - 1)]
            if (next instanceof Error) throw next
            yield { type: 'text-delta', text: typeof next === 'string' ? next : JSON.stringify(next) }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }),
      },
    }[name] ?? null),
  }
}

test('CRUD 与排序：风格包完整落盘、详情可读、编辑保留预览、删除移除目录', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-custom-inline-crud-'))
  assert.deepEqual(await listCustomInlineStyles(root), { styles: [], warnings: [] })
  const { draftToken } = await saveInlineDraftPreview(root, makePng())
  const first = await saveCustomInlineStyle(root, {
    name: '暖白手绘',
    description: '温暖纸感与低饱和粉彩，适合技术长文。',
    userRequirement: '暖白、手绘、不要照片',
    template: VALID_TEMPLATE,
    guidance: '保持大量留白',
    previewDraftToken: draftToken,
  })
  assert.match(first.style.id, /^custom-inline-[a-f0-9]{8}$/)
  assert.equal(first.style.source, 'custom')
  assert.equal(first.style.previewFile, 'preview.png')
  const styleDir = join(root, 'inline-styles', first.style.id)
  assert.deepEqual((await readdir(styleDir)).sort(), ['guidance.txt', 'meta.json', 'preview.png', 'template.txt'])
  assert.equal(await readFile(join(styleDir, 'template.txt'), 'utf8'), VALID_TEMPLATE)
  await assert.rejects(readInlineDraftPreview(root, draftToken))

  await new Promise(resolve => setTimeout(resolve, 10))
  const second = await saveCustomInlineStyle(root, { name: '极简白纸', description: '高留白纯文字插图。', template: VALID_TEMPLATE })
  assert.equal(second.style.previewFile, null)
  assert.deepEqual((await listCustomInlineStyles(root)).styles.map(item => item.id), [first.style.id, second.style.id])
  assert.equal((await readCustomInlineStyle(root, first.style.id)).guidance, '保持大量留白')

  await new Promise(resolve => setTimeout(resolve, 10))
  const updated = await saveCustomInlineStyle(root, {
    id: first.style.id,
    name: '暖白手绘Pro',
    description: '升级版暖白手绘。',
    template: VALID_TEMPLATE + '\nUse rounded cards.',
    guidance: '新指引',
  })
  assert.equal(updated.style.createdAt, first.style.createdAt)
  assert.notEqual(updated.style.updatedAt, first.style.updatedAt)
  assert.equal(updated.style.previewFile, 'preview.png')
  assert.equal((await deleteCustomInlineStyle(root, first.style.id)).styles.length, 1)
  assert.equal(await readCustomInlineStyle(root, first.style.id), null)
})

test('校验边界与 30 套上限：静态模板、字段长度、非法 ID 全部拦截', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-custom-inline-limits-'))
  assert.throws(() => validateCustomInlineStyleInput({ name: '', description: 'x', template: VALID_TEMPLATE }), err => err.status === 400)
  assert.throws(() => validateCustomInlineStyleInput({ name: '字'.repeat(17), description: 'x', template: VALID_TEMPLATE }), err => err.status === 400)
  assert.throws(() => validateCustomInlineStyleInput({ name: '合法', description: '', template: VALID_TEMPLATE }), err => err.status === 400)
  assert.throws(() => validateCustomInlineStyleInput({ name: '合法', description: '描'.repeat(81), template: VALID_TEMPLATE }), err => err.status === 400)
  assert.throws(() => validateCustomInlineStyleInput({ name: '合法', description: '描', template: '含槽位 {{标题}}' }), err => err.status === 400 && /静态/.test(err.message))
  assert.throws(() => validateCustomInlineStyleInput({ name: '合法', description: '描', template: VALID_TEMPLATE, guidance: '指'.repeat(4001) }), err => err.status === 400 && /风格使用指引/.test(err.message))
  await assert.rejects(saveCustomInlineStyle(root, { id: 'notebook', name: '改内置', description: '描', template: VALID_TEMPLATE }), err => err.status === 400)
  await assert.rejects(deleteCustomInlineStyle(root, 'notebook'), err => err.status === 400)
  await mkdir(join(root, 'inline-styles', 'custom-inline-bad00001'), { recursive: true })
  await writeFile(join(root, 'inline-styles', 'custom-inline-bad00001', 'meta.json'), '{broken')
  for (let i = 0; i < CUSTOM_INLINE_STYLE_LIMITS.maxStyles; i++) {
    await saveCustomInlineStyle(root, { name: `风格${i + 1}`, description: '描述', template: VALID_TEMPLATE })
  }
  await assert.rejects(saveCustomInlineStyle(root, { name: '第31套', description: '描述', template: VALID_TEMPLATE }), err => err.status === 400 && /30/.test(err.message))
})

test('两阶段原子落盘与失败恢复：新建无脏目录、更新失败旧版无损、并发写安全', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-custom-inline-atomic-'))
  await assert.rejects(
    saveCustomInlineStyle(root, { name: '失败新建', description: '描', template: VALID_TEMPLATE }, { _testFailBeforeCommit: true }),
    /simulated/,
  )
  assert.deepEqual((await readdir(join(root, 'inline-styles'))).filter(name => name !== '.lock'), [])

  const { draftToken } = await saveInlineDraftPreview(root, makePng())
  const created = await saveCustomInlineStyle(root, {
    name: '原子测试',
    description: '旧描述',
    template: VALID_TEMPLATE,
    guidance: '旧指引',
    previewDraftToken: draftToken,
  })
  const styleDir = join(root, 'inline-styles', created.style.id)
  const { draftToken: nextDraft } = await saveInlineDraftPreview(root, makePng(161, 91))
  await assert.rejects(
    saveCustomInlineStyle(root, {
      id: created.style.id,
      name: '新名字不应生效',
      description: '新描述',
      template: VALID_TEMPLATE + '\nnew',
      guidance: '新指引',
      previewDraftToken: nextDraft,
    }, { _testFailBeforeCommit: true }),
    /simulated/,
  )
  const intact = await readCustomInlineStyle(root, created.style.id)
  assert.equal(intact.name, '原子测试')
  assert.equal(intact.template, VALID_TEMPLATE)
  assert.equal(intact.guidance, '旧指引')
  assert.equal(intact.previewFile, 'preview.png')
  assert.ok(!(await readdir(styleDir)).some(name => name.endsWith('.tmp')))

  const results = await Promise.all(Array.from({ length: 5 }, (_, index) => saveCustomInlineStyle(root, {
    name: `并发风格${index}`,
    description: '并发写入测试',
    template: VALID_TEMPLATE,
  })))
  assert.equal(new Set(results.map(item => item.style.id)).size, 5)
  assert.equal((await listCustomInlineStyles(root)).styles.length, 6)
})

test('损坏目录隔离与隐藏/暂存目录忽略', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-custom-inline-corrupt-'))
  const ok = await saveCustomInlineStyle(root, { name: '正常风格', description: '描', template: VALID_TEMPLATE })
  const stylesDir = join(root, 'inline-styles')
  await mkdir(join(stylesDir, 'custom-inline-b1b1b1b1'), { recursive: true })
  await writeFile(join(stylesDir, 'custom-inline-b1b1b1b1', 'meta.json'), '{bad json')
  await mkdir(join(stylesDir, 'custom-inline-b2b2b2b2'), { recursive: true })
  await writeFile(join(stylesDir, 'custom-inline-b2b2b2b2', 'meta.json'), JSON.stringify({ id: 'custom-inline-b2b2b2b2', name: '缺模板', description: '描' }))
  await mkdir(join(stylesDir, '.staging-leftover'), { recursive: true })
  await mkdir(join(stylesDir, '_drafts'), { recursive: true })
  const listed = await listCustomInlineStyles(root)
  assert.deepEqual(listed.styles.map(item => item.id), [ok.style.id])
  assert.equal(listed.warnings.length, 2)
})

test('路径安全、符号链接、文件魔数与草稿 24 小时 TTL', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-custom-inline-security-'))
  const outsidePng = join(root, 'outside-secret.png')
  await writeFile(outsidePng, makePng())
  assert.equal(detectInlineImageContentType(makePng()), 'image/png')
  assert.equal(detectInlineImageContentType(Buffer.from('not-an-image')), null)

  const { draftToken } = await saveInlineDraftPreview(root, makePng())
  const created = await saveCustomInlineStyle(root, { name: '安全测试', description: '描', template: VALID_TEMPLATE, previewDraftToken: draftToken })
  const styleDir = join(root, 'inline-styles', created.style.id)
  const metaPath = join(styleDir, 'meta.json')
  assert.equal((await readCustomInlineStylePreview(root, created.style.id)).contentType, 'image/png')

  for (const malicious of ['../outside-secret.png', '/etc/passwd', 'other.png', 'sub/preview.png', '..\\x.png']) {
    const meta = JSON.parse(await readFile(metaPath, 'utf8'))
    meta.previewFile = malicious
    await writeFile(metaPath, JSON.stringify(meta))
    await assert.rejects(readCustomInlineStylePreview(root, created.style.id), err => err.status === 400 || err.status === 404)
  }

  const meta = JSON.parse(await readFile(metaPath, 'utf8'))
  meta.previewFile = 'preview.png'
  await writeFile(metaPath, JSON.stringify(meta))
  await writeFile(join(styleDir, 'preview.png'), '<html>not an image</html>')
  await assert.rejects(readCustomInlineStylePreview(root, created.style.id), err => err.status === 415 || err.status === 404)

  // 符号链接预览图指向外部真实 PNG -> 拒绝（Windows 未开开发者模式时建不了文件链接，跳过这一条）
  if (await supportsFileSymlink()) {
    await import('node:fs/promises').then(fs => fs.unlink(join(styleDir, 'preview.png')))
    await symlink(outsidePng, join(styleDir, 'preview.png'))
    await assert.rejects(readCustomInlineStylePreview(root, created.style.id), err => err.status === 400 || err.status === 404)
  }

  const externalStyleDir = join(root, 'external-style')
  await mkdir(externalStyleDir, { recursive: true })
  await writeFile(join(externalStyleDir, 'meta.json'), JSON.stringify({ id: 'custom-inline-symlink1', name: '坏', description: '坏', previewFile: 'preview.png' }))
  await writeFile(join(externalStyleDir, 'template.txt'), VALID_TEMPLATE)
  await writeFile(join(externalStyleDir, 'preview.png'), makePng())
  await linkDir(externalStyleDir, join(root, 'inline-styles', 'custom-inline-symlink1'))
  assert.equal(await readCustomInlineStyle(root, 'custom-inline-symlink1'), null)
  await assert.rejects(readCustomInlineStylePreview(root, 'custom-inline-symlink1'))

  for (const badToken of ['../outside-secret', 'not-a-uuid', '12345']) {
    await assert.rejects(readInlineDraftPreview(root, badToken), err => err.status === 400)
  }
  const { draftToken: oldToken } = await saveInlineDraftPreview(root, makePng())
  const { draftToken: freshToken } = await saveInlineDraftPreview(root, makePng())
  const oldPath = join(root, 'inline-styles', '_drafts', `${oldToken}.png`)
  const past = new Date(Date.now() - 25 * 60 * 60 * 1000)
  await utimes(oldPath, past, past)
  assert.equal(await pruneExpiredInlineDrafts(root), 1)
  await assert.rejects(readInlineDraftPreview(root, oldToken))
  assert.equal((await readInlineDraftPreview(root, freshToken)).contentType, 'image/png')
})

test('参考图兜底预览与单图风格参考原子存储', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-custom-inline-reference-'))
  const png = makePng(120, 68)
  const dataUrl = `data:image/png;base64,${png.toString('base64')}`
  const created = await saveCustomInlineStyle(root, {
    name: '参考图兜底',
    description: '跳过试生成用参考图作为缩略图。',
    template: VALID_TEMPLATE,
    useStyleReference: true,
    styleReferenceImage: dataUrl,
    fallbackReferenceImage: dataUrl,
  })
  assert.equal(created.style.previewFile, 'preview.png')
  assert.equal(created.style.styleReferenceFile, 'style-ref.png')
  assert.equal(created.style.useStyleReference, true)
  assert.equal(await readCustomInlineStyleReferenceDataUrl(root, created.style.id), dataUrl)
  assert.equal((await readCustomInlineStylePreview(root, created.style.id)).contentType, 'image/png')

  const toggled = await saveCustomInlineStyle(root, {
    id: created.style.id,
    name: created.style.name,
    description: created.style.description,
    template: VALID_TEMPLATE,
    useStyleReference: false,
  })
  assert.equal(toggled.style.useStyleReference, false)
  assert.equal(toggled.style.hasStyleReference, true)

  const cleared = await saveCustomInlineStyle(root, {
    id: created.style.id,
    name: created.style.name,
    description: created.style.description,
    template: VALID_TEMPLATE,
    useStyleReference: false,
    clearStyleReference: true,
  })
  assert.equal(cleared.style.hasStyleReference, false)
  assert.equal(await readCustomInlineStyleReferenceDataUrl(root, created.style.id), null)

  // WebP 参考图与兜底预览保持接口契约一致
  const webp = Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.from([0x10, 0, 0, 0]), Buffer.from('WEBPVP8 ', 'ascii'), Buffer.alloc(8)])
  const webpUrl = `data:image/webp;base64,${webp.toString('base64')}`
  assert.equal(detectInlineImageContentType(webp), 'image/webp')
  const webpSaved = await saveCustomInlineStyle(root, {
    name: 'WebP风格',
    description: '描',
    template: VALID_TEMPLATE,
    useStyleReference: true,
    styleReferenceImage: webpUrl,
    fallbackReferenceImage: webpUrl,
  })
  assert.equal(webpSaved.style.previewFile, 'preview.webp')
  assert.equal(webpSaved.style.styleReferenceFile, 'style-ref.webp')
  assert.equal((await readCustomInlineStylePreview(root, webpSaved.style.id)).contentType, 'image/webp')
  assert.equal(await readCustomInlineStyleReferenceDataUrl(root, webpSaved.style.id), webpUrl)
})

test('目录式插图加载器合并托管自定义风格并保持 7 套内置与扩展风格兼容', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-custom-inline-catalog-'))
  const skillsDir = join(root, 'skills')
  const customDir = join(skillsDir, 'xiaoyue-inline-diagram', 'references', 'styles')
  await mkdir(customDir, { recursive: true })
  await writeFile(join(customDir, 'custom-style.md'), '# 风格: 目录扩展风格 (custom-style)\n\nUse purple dotted lines.')
  const saved = await saveCustomInlineStyle(root, { name: '托管手绘', description: '托管自定义风格', template: VALID_TEMPLATE, guidance: 'Use warm colors.' })
  const catalog = await readInlineStyleCatalog(skillsDir, { storeRoot: root })
  assert.equal(catalog.styles.filter(item => item.id === 'notebook').length, 1)
  assert.ok(catalog.styles.some(item => item.id === 'custom-style'))
  assert.ok(catalog.styles.some(item => item.id === saved.style.id && item.source === 'custom'))
  assert.equal(catalog.styles.at(-1).id, saved.style.id)
  assert.deepEqual(catalog.warnings, [])
  await writeFile(join(customDir, `${saved.style.id}.md`), '# 风格: 同名目录风格\n\nUse directory style.')
  const collided = await readInlineStyleCatalog(skillsDir, { storeRoot: root })
  assert.equal(collided.styles.filter(item => item.id === saved.style.id).length, 1)
  assert.equal(collided.styles.find(item => item.id === saved.style.id).source, 'custom')
  const loaded = await loadInlineStyle(saved.style.id, skillsDir, { storeRoot: root })
  assert.equal(loaded.content, VALID_TEMPLATE)
  assert.equal(loaded.guidance, 'Use warm colors.')
  assert.equal(loaded.source, 'custom')
  assert.match(await inlineDiagramPrompt({ kind: 'flow', title: '测试', brief: '输入到输出' }, saved.style.id, { skillsDir, storeRoot: root }), /Use warm colors/)
  await assert.rejects(loadInlineStyle('custom-inline-deadbeef', skillsDir, { storeRoot: root }), /有效的插图风格/)
  assert.ok((await listInlineStyles(skillsDir, { storeRoot: root })).some(item => item.id === saved.style.id))

  // 健康目录被缓存后，新增损坏目录时 warnings 不应被缓存吞掉
  await mkdir(join(root, 'inline-styles', 'custom-inline-bad99999'), { recursive: true })
  await writeFile(join(root, 'inline-styles', 'custom-inline-bad99999', 'meta.json'), '{corrupt')
  const afterCorrupt = await readInlineStyleCatalog(skillsDir, { storeRoot: root })
  assert.equal(afterCorrupt.warnings.length, 1)
})

test('analyzeCustomInlineStyle：输入校验、视觉门禁、质量重试与最新草稿微调', async () => {
  const refImg = `data:image/png;base64,${makePng().toString('base64')}`
  await assert.rejects(analyzeCustomInlineStyle(mockLlmCtx({ replies: [] }), { referenceImages: [], requirement: '   ' }), err => err.status === 400)
  await assert.rejects(analyzeCustomInlineStyle(mockLlmCtx({ replies: [] }), { referenceImages: [refImg, refImg, refImg, refImg] }), err => err.status === 400)
  await assert.rejects(analyzeCustomInlineStyle(mockLlmCtx({ replies: [] }), { referenceImages: ['not-a-data-url'] }), err => err.status === 400)
  await assert.rejects(analyzeCustomInlineStyle(mockLlmCtx({ replies: [] }), {
    referenceImages: [refImg],
    draft: { name: '手改草稿', description: '描', template: VALID_TEMPLATE, guidance: '' },
    adjustment: '   ',
  }), err => err.status === 400 && /调整/.test(err.message))

  let called = 0
  const textOnlyCtx = mockLlmCtx({ replies: [{}], modalities: ['text'], onCall: () => { called++ } })
  await assert.rejects(analyzeCustomInlineStyle(textOnlyCtx, { referenceImages: [refImg], requirement: '模仿这张图' }), err => err.status === 400 && /不支持识图/.test(err.message))
  assert.equal(called, 0)

  const retryCalls = []
  const retryCtx = mockLlmCtx({
    replies: [
      { name: '不合格', description: '含动态槽位', template: '16:9 标题 {{标题}}', guidance: '' },
      { name: '暖白手绘', description: '温暖纸感与低饱和粉彩', template: VALID_TEMPLATE, guidance: '保持大量留白' },
    ],
    onCall: request => retryCalls.push(request),
  })
  const analyzed = await analyzeCustomInlineStyle(retryCtx, { referenceImages: [refImg], requirement: '暖白手绘' })
  assert.equal(retryCalls.length, 2)
  assert.equal(analyzed.draft.name, '暖白手绘')
  assert.equal(analyzed.draft.template, VALID_TEMPLATE)
  assert.match(retryCalls[0].system, /16:9 landscape explanatory diagram/)
  assert.match(retryCalls[0].system, /不固定标题、节点、关系/)

  const refineCalls = []
  const refineCtx = mockLlmCtx({
    replies: [{ name: '暖白手绘Pro', description: '更暖的纸感', template: VALID_TEMPLATE + '\nWarmer paper.', guidance: '新指引' }],
    onCall: request => refineCalls.push(request),
  })
  const refined = await analyzeCustomInlineStyle(refineCtx, {
    referenceImages: [refImg],
    requirement: '原始诉求',
    draft: { name: '用户手改名', description: '用户手改简介', template: '用户手改模板', guidance: '用户手改指引' },
    adjustment: '背景更暖一点',
  })
  assert.equal(refined.draft.name, '暖白手绘Pro')
  const sentUserText = refineCalls[0].messages[0].content[0].text
  assert.match(sentUserText, /用户手改模板/)
  assert.match(sentUserText, /背景更暖一点/)
  assert.ok(refineCalls[0].messages[0].content.some(part => part.type === 'image'))
})

test('analyzeCustomInlineStyle：多图综合分析规则与全部参考图透传', async () => {
  const ref1 = `data:image/png;base64,${makePng(160, 90).toString('base64')}`
  const ref2 = `data:image/png;base64,${makePng(161, 91).toString('base64')}`
  const ref3 = `data:image/png;base64,${makePng(162, 92).toString('base64')}`
  const seen = []
  const ctx = mockLlmCtx({
    replies: [{ name: '系列手绘', description: '多图共性风格', template: VALID_TEMPLATE, guidance: '按内容选择配色分支' }],
    onCall: request => seen.push(request),
  })
  await analyzeCustomInlineStyle(ctx, { referenceImages: [ref1, ref2, ref3], requirement: '' })
  assert.match(seen[0].system, /当前有 3 张参考图/)
  assert.match(seen[0].system, /不要只照搬第一张/)
  const payload = JSON.parse(seen[0].messages[0].content[0].text)
  assert.deepEqual(payload.referenceImageIds, ['ref-1', 'ref-2', 'ref-3'])
  assert.equal(payload.referenceImageCount, 3)
  assert.equal(seen[0].messages[0].content.filter(part => part.type === 'image').length, 3)
})

test('previewCustomInlineStyle：测试正文拆图、分阶段回调、样图落盘与风格参考透传', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-custom-inline-preview-'))
  const png = makePng(320, 180)
  const stages = []
  const fetchCalls = []
  const fetchImpl = async (url, init) => {
    fetchCalls.push({ url, init })
    return Response.json({ data: [{ b64_json: png.toString('base64') }] })
  }
  const ctx = mockLlmCtx({ replies: [{ kind: 'flow', title: '写作流水线', brief: '读取素材 → 生成初稿 → 质检 → 回到对应步骤' }] })
  const settings = { coverProvider: 'ark', arkModel: 'doubao-seedream-5-5-261028', arkKey: 'sk-ark' }
  const draft = { name: '暖白手绘', description: '描', template: VALID_TEMPLATE, guidance: '保持大量留白', useStyleReference: false }
  const result = await previewCustomInlineStyle(ctx, root, settings, {
    draft,
    testMarkdown: 'AI 写作系统先读取素材，再生成初稿并质检，发现问题后回到对应步骤。',
    onStage: stage => stages.push(stage),
  }, fetchImpl)
  assert.deepEqual(stages, ['analyzing', 'generating', 'saving'])
  assert.equal(fetchCalls.length, 1)
  const body = JSON.parse(fetchCalls[0].init.body)
  assert.equal(body.size, '2048x1152')
  assert.equal(body.output_format, 'png')
  assert.match(body.prompt, /写作流水线/)
  assert.match(body.prompt, /保持大量留白/)
  assert.equal('image' in body, false)
  assert.equal((await readInlineDraftPreview(root, result.draftToken)).contentType, 'image/png')

  const refDataUrl = `data:image/png;base64,${png.toString('base64')}`
  const refCtx = mockLlmCtx({ replies: [{ kind: 'concept', title: '参考图测试', brief: '中心概念与三个节点相连' }] })
  await previewCustomInlineStyle(refCtx, root, settings, {
    draft: { ...draft, useStyleReference: true },
    testMarkdown: '一个中心概念连接三个子节点。',
    styleReferenceImage: refDataUrl,
  }, fetchImpl)
  assert.equal(JSON.parse(fetchCalls[1].init.body).image, refDataUrl)

  await assert.rejects(previewCustomInlineStyle(ctx, root, { ...settings, arkKey: '' }, { draft, testMarkdown: '测试正文' }, fetchImpl), err => err.status === 400 && /API Key/.test(err.message))
  await assert.rejects(previewCustomInlineStyle(ctx, root, settings, { draft, testMarkdown: '   ' }, fetchImpl), err => err.status === 400 && /测试正文/.test(err.message))
})

test('previewCustomInlineStyle：容错归一化、截断提额重试与具体失败原因透出', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-custom-inline-preview-retry-'))
  const png = makePng(320, 180)
  const fetchImpl = async () => Response.json({ data: [{ b64_json: png.toString('base64') }] })
  const settings = { coverProvider: 'ark', arkModel: 'doubao-seedream-5-5-261028', arkKey: 'sk-ark' }
  const draft = { name: '暖白手绘', description: '描', template: VALID_TEMPLATE, guidance: '', useStyleReference: false }

  // 1) 兼容包裹层、kind 大小写空格、brief 为对象以及超长标题/说明截断
  const wrappedCtx = mockLlmCtx({
    replies: [{
      suggestions: [{
        kind: ' Flow ',
        title: `${'剪辑工作流'.repeat(20)}`,
        brief: { 节点: ['输入脚本', '分镜', '成片'], 顺序: '从左到右串联' },
      }],
    }],
  })
  const wrappedRes = await previewCustomInlineStyle(wrappedCtx, root, settings, {
    draft,
    testMarkdown: '一段测试正文内容。',
  }, fetchImpl)
  assert.equal(wrappedRes.diagram.kind, 'flow')
  assert.equal(wrappedRes.diagram.title.length, 60)
  assert.match(wrappedRes.diagram.brief, /节点：输入脚本；分镜；成片/)
  assert.match(wrappedRes.diagram.brief, /顺序：从左到右串联/)

  // 2) 首次因 length 截断，重试时提高 maxTokens 并带上截断提示
  const prepareCalls = []
  const streamReqs = []
  let idx = 0
  const truncatedCtx = {
    get: name => ({
      agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
      llm: {
        prepareCall: async opts => {
          prepareCalls.push(opts)
          return {
            config: {},
            async *stream(req) {
              streamReqs.push(req)
              if (idx++ === 0) {
                yield { type: 'text-delta', text: '{"kind":"flow","title":"未闭合' }
                yield { type: 'finish', reason: { kind: 'length' } }
              } else {
                yield { type: 'text-delta', text: JSON.stringify({ kind: 'flow', title: '完整图意', brief: '步骤一到步骤二' }) }
                yield { type: 'finish', reason: { kind: 'stop' } }
              }
            },
          }
        },
      },
    })[name],
  }
  const retriedRes = await previewCustomInlineStyle(truncatedCtx, root, settings, {
    draft,
    testMarkdown: '一段较长的测试正文。',
  }, fetchImpl)
  assert.equal(retriedRes.diagram.title, '完整图意')
  assert.deepEqual(prepareCalls.map(item => item.maxTokens), [4000, 6000])
  assert.match(streamReqs[1].messages[0].content[0].text, /长度上限被截断/)

  // 3) 两次均失败时透出具体失败原因
  const badCtx = mockLlmCtx({ replies: [{ kind: 'unknown', title: '标题', brief: '说明' }] })
  await assert.rejects(
    previewCustomInlineStyle(badCtx, root, settings, { draft, testMarkdown: '测试正文' }, fetchImpl),
    err => err.status === 502 && /kind 必须是/.test(err.message),
  )
})

test('正式插图生成支持托管自定义风格与已保存风格参考图', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-custom-inline-generate-'))
  const skillsDir = join(root, 'skills')
  const png = makePng(320, 180)
  const dataUrl = `data:image/png;base64,${png.toString('base64')}`
  const saved = await saveCustomInlineStyle(root, {
    name: '托管参考图风',
    description: '描',
    template: VALID_TEMPLATE,
    guidance: 'Use mint accents.',
    useStyleReference: true,
    styleReferenceImage: dataUrl,
  })
  const calls = []
  const image = await generateInlineImage({ kind: 'architecture', title: '系统分层', brief: '用户层、服务层、数据层自上而下连接' }, {
    style: saved.style.id,
    provider: 'ark',
    model: 'doubao-seedream-5-5-261028',
    apiKey: 'k',
    skillsDir,
    storeRoot: root,
  }, async (url, init) => {
    calls.push({ url, init })
    return Response.json({ data: [{ b64_json: png.toString('base64') }] })
  })
  assert.ok(image.equals(png))
  const body = JSON.parse(calls[0].init.body)
  assert.equal(body.image, dataUrl)
  assert.match(body.prompt, /^STYLE REFERENCE DIRECTIVE:/)
  assert.match(body.prompt, /Use mint accents/)
  assert.match(body.prompt, /系统分层/)
})

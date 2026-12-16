// 本地自定义正文插图风格：独立风格包、原子落盘、安全预览 IO 与 AI 拆解。
import { randomBytes, randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { callModel, extractJson, modelVisionSupport } from './ai.js'
import { parseDataImageUri } from './derive-shared.js'
import { withFileLock } from './store.js'
import { CUSTOM_INLINE_STYLE_LIMITS } from './custom-inline-style-shared.js'

export { CUSTOM_INLINE_STYLE_LIMITS } from './custom-inline-style-shared.js'

export const CUSTOM_INLINE_STYLE_PREVIEW_FILES = new Set(['preview.png', 'preview.jpg', 'preview.jpeg', 'preview.webp'])
export const CUSTOM_INLINE_STYLE_REF_FILES = new Set(['style-ref.png', 'style-ref.jpg', 'style-ref.jpeg', 'style-ref.webp'])
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CUSTOM_STYLE_ID_RE = /^custom-inline-[a-f0-9]{8}$/
const PREVIEW_EXTS = ['png', 'jpg', 'jpeg', 'webp']
const ALLOWED_REF_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

function httpError(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra })
}

function stylesRoot(root) {
  return join(root, 'inline-styles')
}

function draftsRoot(root) {
  return join(root, 'inline-styles', '_drafts')
}

function isInsideDir(parentReal, childReal) {
  const prefix = parentReal.endsWith(sep) ? parentReal : `${parentReal}${sep}`
  return childReal.startsWith(prefix)
}

async function assertRegularNoSymlink(filePath, parentDirReal) {
  const st = await lstat(filePath)
  if (st.isSymbolicLink() || !st.isFile()) throw httpError(400, '非法的文件路径或符号链接。')
  const real = await realpath(filePath)
  if (!isInsideDir(parentDirReal, real)) throw httpError(400, '文件路径超出允许范围。')
  return real
}

async function assertDirNoSymlink(dirPath, parentDirReal) {
  const st = await lstat(dirPath)
  if (st.isSymbolicLink() || !st.isDirectory()) throw httpError(400, '非法的风格目录或符号链接。')
  const real = await realpath(dirPath)
  if (parentDirReal && !isInsideDir(parentDirReal, real)) throw httpError(400, '风格目录超出允许范围。')
  return real
}

export function detectInlineImageContentType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) return null
  if (buffer.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'image/png'
  if (buffer.toString('hex', 0, 3) === 'ffd8ff') return 'image/jpeg'
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

function extForImageContentType(contentType) {
  if (contentType === 'image/jpeg') return 'jpg'
  if (contentType === 'image/webp') return 'webp'
  return 'png'
}

function normalizeMultiline(value) {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : ''
}

export function isCustomInlineStyleId(id) {
  return typeof id === 'string' && CUSTOM_STYLE_ID_RE.test(id)
}

export function validateCustomInlineStyleInput(input) {
  const name = typeof input?.name === 'string' ? input.name.trim() : ''
  if (!name || name.length > CUSTOM_INLINE_STYLE_LIMITS.maxName) {
    throw httpError(400, `风格名称不能为空，且不超过 ${CUSTOM_INLINE_STYLE_LIMITS.maxName} 字。`)
  }
  const description = typeof input?.description === 'string' ? input.description.trim() : ''
  if (!description || description.length > CUSTOM_INLINE_STYLE_LIMITS.maxDescription) {
    throw httpError(400, `风格简介不能为空，且不超过 ${CUSTOM_INLINE_STYLE_LIMITS.maxDescription} 字。`)
  }
  const userRequirement = typeof input?.userRequirement === 'string' ? input.userRequirement.trim() : ''
  if (userRequirement.length > CUSTOM_INLINE_STYLE_LIMITS.maxRequirement) {
    throw httpError(400, `风格诉求不能超过 ${CUSTOM_INLINE_STYLE_LIMITS.maxRequirement} 字。`)
  }
  const template = normalizeMultiline(input?.template)
  if (!template) throw httpError(400, '提示词模板不能为空。')
  if (template.length > CUSTOM_INLINE_STYLE_LIMITS.maxTemplate) {
    throw httpError(400, `提示词模板不能超过 ${CUSTOM_INLINE_STYLE_LIMITS.maxTemplate} 字。`)
  }
  if (/\{\{[\s\S]*?\}\}/.test(template)) {
    throw httpError(400, '正文插图模板使用静态风格前缀，请勿添加 {{...}} 动态槽位。')
  }
  const guidance = normalizeMultiline(input?.guidance)
  if (guidance.length > CUSTOM_INLINE_STYLE_LIMITS.maxGuidance) {
    throw httpError(400, `风格使用指引不能超过 ${CUSTOM_INLINE_STYLE_LIMITS.maxGuidance} 字。`)
  }
  return { name, description, userRequirement, template, guidance, useStyleReference: Boolean(input?.useStyleReference) }
}

export function validateCustomInlineStylePreviewDraft(draft) {
  return validateCustomInlineStyleInput({
    name: '样图测试',
    description: '样图测试',
    template: draft?.template,
    guidance: draft?.guidance,
    useStyleReference: draft?.useStyleReference,
  })
}

function safePreviewFileName(value) {
  if (typeof value !== 'string' || value.includes('/') || value.includes('\\') || value.includes('..')) return null
  return CUSTOM_INLINE_STYLE_PREVIEW_FILES.has(value) ? value : null
}

function safeStyleReferenceFileName(value) {
  if (typeof value !== 'string' || value.includes('/') || value.includes('\\') || value.includes('..')) return null
  return CUSTOM_INLINE_STYLE_REF_FILES.has(value) ? value : null
}

async function readStyleDirEntry(stylesDirReal, dirName) {
  if (!isCustomInlineStyleId(dirName)) return { skip: true }
  const styleDir = join(stylesDirReal, dirName)
  let styleDirReal
  try {
    styleDirReal = await assertDirNoSymlink(styleDir, stylesDirReal)
  } catch {
    return { warning: `自定义插图风格 ${dirName} 目录无效或为符号链接，已跳过。` }
  }
  try {
    const metaPath = join(styleDirReal, 'meta.json')
    const templatePath = join(styleDirReal, 'template.txt')
    const guidancePath = join(styleDirReal, 'guidance.txt')
    await assertRegularNoSymlink(metaPath, styleDirReal)
    await assertRegularNoSymlink(templatePath, styleDirReal)
    const [rawMeta, rawTemplate] = await Promise.all([readFile(metaPath, 'utf8'), readFile(templatePath, 'utf8')])
    const meta = JSON.parse(rawMeta)
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
      return { warning: `自定义插图风格 ${dirName} 的 meta.json 格式无效，已跳过。` }
    }
    if (meta.id !== dirName || typeof meta.name !== 'string' || !meta.name.trim() || typeof meta.description !== 'string' || !meta.description.trim()) {
      return { warning: `自定义插图风格 ${dirName} 的元数据不完整，已跳过。` }
    }
    const template = normalizeMultiline(rawTemplate)
    if (!template) return { warning: `自定义插图风格 ${dirName} 的模板为空，已跳过。` }
    let guidance = ''
    try {
      await assertRegularNoSymlink(guidancePath, styleDirReal)
      guidance = normalizeMultiline(await readFile(guidancePath, 'utf8'))
    } catch (err) {
      if (err.code !== 'ENOENT') return { warning: `自定义插图风格 ${dirName} 的指引读取失败，已跳过。` }
    }
    const previewFile = safePreviewFileName(meta.previewFile)
    const styleReferenceFile = safeStyleReferenceFileName(meta.styleReferenceFile)
    return {
      style: {
        version: 1,
        id: dirName,
        source: 'custom',
        name: meta.name.trim(),
        description: meta.description.trim(),
        userRequirement: typeof meta.userRequirement === 'string' ? meta.userRequirement : '',
        useStyleReference: Boolean(meta.useStyleReference) && Boolean(styleReferenceFile),
        previewFile,
        styleReferenceFile,
        hasStyleReference: Boolean(styleReferenceFile),
        createdAt: typeof meta.createdAt === 'string' ? meta.createdAt : '',
        updatedAt: typeof meta.updatedAt === 'string' ? meta.updatedAt : '',
        template,
        guidance,
      },
    }
  } catch {
    return { warning: `自定义插图风格 ${dirName} 读取失败或已损坏，已跳过。` }
  }
}

export async function listCustomInlineStyles(root) {
  const dir = stylesRoot(root)
  let entries
  try {
    const st = await lstat(dir)
    if (st.isSymbolicLink() || !st.isDirectory()) {
      return { styles: [], warnings: ['自定义插图风格目录无效，已跳过。'] }
    }
    entries = await readdir(dir, { withFileTypes: true })
  } catch (err) {
    if (err.code === 'ENOENT') return { styles: [], warnings: [] }
    return { styles: [], warnings: [`自定义插图风格目录读取失败（${err.code ?? '未知错误'}）。`] }
  }
  const dirReal = await realpath(dir)
  const warnings = []
  const styles = []
  for (const entry of entries) {
    if (entry.name === '_drafts' || entry.name.startsWith('.')) continue
    const res = await readStyleDirEntry(dirReal, entry.name)
    if (res.warning) warnings.push(res.warning)
    else if (res.style) {
      const { template: _template, guidance: _guidance, ...summary } = res.style
      styles.push(summary)
    }
  }
  styles.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  return { styles, warnings }
}

export async function readCustomInlineStyle(root, id) {
  if (!isCustomInlineStyleId(id)) return null
  const dir = stylesRoot(root)
  let dirReal
  try {
    const st = await lstat(dir)
    if (st.isSymbolicLink() || !st.isDirectory()) return null
    dirReal = await realpath(dir)
  } catch {
    return null
  }
  return (await readStyleDirEntry(dirReal, id)).style ?? null
}

export async function pruneExpiredInlineDrafts(root, nowMs = Date.now(), ttlMs = DRAFT_TTL_MS) {
  const dir = draftsRoot(root)
  let entries
  try {
    const st = await lstat(dir)
    if (st.isSymbolicLink() || !st.isDirectory()) return 0
    entries = await readdir(dir, { withFileTypes: true })
  } catch (err) {
    return err.code === 'ENOENT' ? 0 : 0
  }
  let removed = 0
  for (const entry of entries) {
    if (!entry.isFile()) continue
    try {
      const filePath = join(dir, entry.name)
      const st = await lstat(filePath)
      if (!st.isSymbolicLink() && nowMs - st.mtimeMs > ttlMs) {
        await unlink(filePath)
        removed++
      }
    } catch {
      // 并发删除可忽略
    }
  }
  return removed
}

export async function saveInlineDraftPreview(root, imageBuffer) {
  const detected = detectInlineImageContentType(imageBuffer)
  if (!detected) throw httpError(400, '试生成样图不是有效的 PNG、JPEG 或 WebP 图片。')
  const dir = draftsRoot(root)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const dirReal = await assertDirNoSymlink(dir, null)
  const draftToken = randomUUID()
  const ext = extForImageContentType(detected)
  await writeFile(join(dirReal, `${draftToken}.${ext}`), imageBuffer, { mode: 0o600 })
  await pruneExpiredInlineDrafts(root).catch(() => {})
  return { draftToken, format: detected === 'image/jpeg' ? 'jpeg' : detected === 'image/webp' ? 'webp' : 'png' }
}

async function resolveInlineDraftPath(root, token) {
  if (typeof token !== 'string' || !UUID_RE.test(token)) throw httpError(400, '无效的试生成样图标识。')
  const dir = draftsRoot(root)
  let dirReal
  try {
    dirReal = await assertDirNoSymlink(dir, null)
  } catch {
    throw httpError(404, '试生成样图不存在或已过期。')
  }
  for (const ext of PREVIEW_EXTS) {
    const candidate = join(dirReal, `${token}.${ext}`)
    try {
      return { path: await assertRegularNoSymlink(candidate, dirReal), ext }
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
    }
  }
  throw httpError(404, '试生成样图不存在或已过期。')
}

export async function readInlineDraftPreview(root, token) {
  const { path } = await resolveInlineDraftPath(root, token)
  const buffer = await readFile(path)
  const contentType = detectInlineImageContentType(buffer)
  if (!contentType) throw httpError(415, '试生成样图文件格式无效。')
  return { buffer, contentType, format: contentType === 'image/jpeg' ? 'jpeg' : contentType === 'image/webp' ? 'webp' : 'png', path }
}

export async function readCustomInlineStylePreview(root, id) {
  if (!isCustomInlineStyleId(id)) throw httpError(400, '无效的自定义插图风格 ID。')
  const stylesDir = stylesRoot(root)
  let stylesDirReal
  try {
    stylesDirReal = await assertDirNoSymlink(stylesDir, null)
  } catch {
    throw httpError(404, '插图风格预览图不存在。')
  }
  const styleDir = join(stylesDirReal, id)
  let styleDirReal
  try {
    styleDirReal = await assertDirNoSymlink(styleDir, stylesDirReal)
  } catch (err) {
    if (err.code === 'ENOENT') throw httpError(404, '自定义插图风格不存在。')
    throw err
  }
  let meta
  try {
    const metaPath = join(styleDirReal, 'meta.json')
    await assertRegularNoSymlink(metaPath, styleDirReal)
    meta = JSON.parse(await readFile(metaPath, 'utf8'))
  } catch (err) {
    if (err.status) throw err
    if (err.code === 'ENOENT') throw httpError(404, '自定义插图风格元数据不存在。')
    throw httpError(404, '自定义插图风格元数据已损坏。')
  }
  const previewName = safePreviewFileName(meta?.previewFile)
  if (!previewName) throw httpError(404, '该自定义风格暂无预览图。')
  let previewReal
  try {
    previewReal = await assertRegularNoSymlink(join(styleDirReal, previewName), styleDirReal)
  } catch (err) {
    if (err.code === 'ENOENT') throw httpError(404, '插图风格预览图文件不存在。')
    throw err
  }
  const buffer = await readFile(previewReal)
  const contentType = detectInlineImageContentType(buffer)
  if (!contentType) throw httpError(415, '预览图文件格式无效。')
  return { buffer, contentType }
}

export async function readCustomInlineStyleReference(root, id) {
  if (!isCustomInlineStyleId(id)) throw httpError(400, '无效的自定义插图风格 ID。')
  const stylesDir = stylesRoot(root)
  let stylesDirReal
  try {
    stylesDirReal = await assertDirNoSymlink(stylesDir, null)
  } catch {
    throw httpError(404, '插图风格参考图不存在。')
  }
  const styleDir = join(stylesDirReal, id)
  let styleDirReal
  try {
    styleDirReal = await assertDirNoSymlink(styleDir, stylesDirReal)
  } catch (err) {
    if (err.code === 'ENOENT') throw httpError(404, '自定义插图风格不存在。')
    throw err
  }
  let meta
  try {
    const metaPath = join(styleDirReal, 'meta.json')
    await assertRegularNoSymlink(metaPath, styleDirReal)
    meta = JSON.parse(await readFile(metaPath, 'utf8'))
  } catch (err) {
    if (err.status) throw err
    if (err.code === 'ENOENT') throw httpError(404, '自定义插图风格元数据不存在。')
    throw httpError(404, '自定义插图风格元数据已损坏。')
  }
  const refFile = safeStyleReferenceFileName(meta?.styleReferenceFile)
  if (!refFile) throw httpError(404, '该自定义风格暂无风格参考图。')
  let refReal
  try {
    refReal = await assertRegularNoSymlink(join(styleDirReal, refFile), styleDirReal)
  } catch (err) {
    if (err.code === 'ENOENT') throw httpError(404, '插图风格参考图文件不存在。')
    throw err
  }
  const buffer = await readFile(refReal)
  const contentType = detectInlineImageContentType(buffer)
  if (!contentType) throw httpError(415, '风格参考图文件格式无效。')
  return { buffer, contentType }
}

export async function readCustomInlineStyleReferenceDataUrl(root, id) {
  try {
    const { buffer, contentType } = await readCustomInlineStyleReference(root, id)
    return `data:${contentType};base64,${buffer.toString('base64')}`
  } catch {
    return null
  }
}

export function prepareInlineStyleReferenceImage(dataUrl) {
  const parsed = parseDataImageUri(dataUrl)
  if (!parsed) throw httpError(400, '风格参考图不是有效的图片 Data URL。')
  const raw = Buffer.from(parsed.data, 'base64')
  if (!raw.length || raw.length > CUSTOM_INLINE_STYLE_LIMITS.maxReferenceBytes) {
    throw httpError(400, '风格参考图体积超过 2 MB 上限。')
  }
  const detected = detectInlineImageContentType(raw)
  if (!detected) throw httpError(400, '风格参考图仅支持 PNG、JPEG 或 WebP 图片。')
  return {
    buffer: raw,
    styleReferenceFile: `style-ref.${extForImageContentType(detected)}`,
    dataUrl: `data:${detected};base64,${raw.toString('base64')}`,
  }
}

function prepareFallbackPreview(dataUrl) {
  const parsed = parseDataImageUri(dataUrl)
  if (!parsed) throw httpError(400, '参考图不是有效的图片 Data URL。')
  const raw = Buffer.from(parsed.data, 'base64')
  if (!raw.length || raw.length > CUSTOM_INLINE_STYLE_LIMITS.maxReferenceBytes) {
    throw httpError(400, '参考图体积超过 2 MB 上限。')
  }
  const detected = detectInlineImageContentType(raw)
  if (!detected) throw httpError(400, '参考图仅支持 PNG、JPEG 或 WebP 图片。')
  return { buffer: raw, previewFile: `preview.${extForImageContentType(detected)}` }
}

async function countCustomStyles(dirReal) {
  let entries
  try {
    entries = await readdir(dirReal, { withFileTypes: true })
  } catch (err) {
    return err.code === 'ENOENT' ? 0 : Promise.reject(err)
  }
  let valid = 0
  for (const entry of entries) {
    if (!isCustomInlineStyleId(entry.name)) continue
    const res = await readStyleDirEntry(dirReal, entry.name)
    if (res.style) valid++
  }
  return valid
}

async function generateUniqueId(dir) {
  for (let attempt = 0; attempt < 16; attempt++) {
    const id = `custom-inline-${randomBytes(4).toString('hex')}`
    try {
      await lstat(join(dir, id))
    } catch (err) {
      if (err.code === 'ENOENT') return id
    }
  }
  throw httpError(500, '无法生成唯一的自定义插图风格 ID，请重试。')
}

export async function saveCustomInlineStyle(root, input, opts = {}) {
  const validated = validateCustomInlineStyleInput(input)
  const isUpdate = input?.id !== undefined && input?.id !== null && input?.id !== ''
  if (isUpdate && !isCustomInlineStyleId(input.id)) {
    throw httpError(400, '只能编辑自定义插图风格，不能修改系统内置风格或非法 ID。')
  }

  let newPreview = null
  let consumedDraftPath = null
  if (input?.previewDraftToken) {
    const draft = await readInlineDraftPreview(root, input.previewDraftToken)
    newPreview = { buffer: draft.buffer, previewFile: draft.format === 'jpeg' ? 'preview.jpg' : 'preview.png' }
    consumedDraftPath = draft.path
  } else if (input?.fallbackReferenceImage) {
    newPreview = prepareFallbackPreview(input.fallbackReferenceImage)
  }
  const newStyleRef = input?.styleReferenceImage ? prepareInlineStyleReferenceImage(input.styleReferenceImage) : null

  const dir = stylesRoot(root)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const savedStyle = await withFileLock(join(dir, '.lock'), async () => {
    const dirReal = await assertDirNoSymlink(dir, null)
    const now = new Date().toISOString()

    if (!isUpdate) {
      if (await countCustomStyles(dirReal) >= CUSTOM_INLINE_STYLE_LIMITS.maxStyles) {
        throw httpError(400, `本地自定义插图风格已达上限（${CUSTOM_INLINE_STYLE_LIMITS.maxStyles} 套），请先删除不需要的风格再新建。`)
      }
      const id = await generateUniqueId(dirReal)
      const styleReferenceFile = newStyleRef?.styleReferenceFile ?? null
      const meta = {
        version: 1,
        id,
        name: validated.name,
        description: validated.description,
        userRequirement: validated.userRequirement,
        useStyleReference: validated.useStyleReference && Boolean(styleReferenceFile),
        previewFile: newPreview?.previewFile ?? null,
        styleReferenceFile,
        createdAt: now,
        updatedAt: now,
      }
      const stagingDir = join(dirReal, `.staging-${randomUUID()}`)
      const targetDir = join(dirReal, id)
      try {
        await mkdir(stagingDir, { mode: 0o700 })
        await writeFile(join(stagingDir, 'template.txt'), validated.template, { mode: 0o600 })
        await writeFile(join(stagingDir, 'guidance.txt'), validated.guidance, { mode: 0o600 })
        if (newPreview) await writeFile(join(stagingDir, newPreview.previewFile), newPreview.buffer, { mode: 0o600 })
        if (newStyleRef) await writeFile(join(stagingDir, newStyleRef.styleReferenceFile), newStyleRef.buffer, { mode: 0o600 })
        await writeFile(join(stagingDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n', { mode: 0o600 })
        if (opts._testFailBeforeCommit) throw new Error('simulated failure before create commit')
        await rename(stagingDir, targetDir)
      } catch (err) {
        await rm(stagingDir, { recursive: true, force: true }).catch(() => {})
        throw err
      }
      return {
        ...meta,
        source: 'custom',
        hasStyleReference: Boolean(styleReferenceFile),
        template: validated.template,
        guidance: validated.guidance,
      }
    }

    const id = input.id
    const targetDir = join(dirReal, id)
    let targetDirReal
    try {
      targetDirReal = await assertDirNoSymlink(targetDir, dirReal)
    } catch (err) {
      if (err.code === 'ENOENT') throw httpError(404, '要编辑的自定义插图风格不存在。')
      throw err
    }
    const metaPath = join(targetDirReal, 'meta.json')
    const templatePath = join(targetDirReal, 'template.txt')
    const guidancePath = join(targetDirReal, 'guidance.txt')
    let oldMetaRaw
    let oldTemplateRaw
    let prevMeta
    try {
      await assertRegularNoSymlink(metaPath, targetDirReal)
      await assertRegularNoSymlink(templatePath, targetDirReal)
      oldMetaRaw = await readFile(metaPath, 'utf8')
      oldTemplateRaw = await readFile(templatePath, 'utf8')
      prevMeta = JSON.parse(oldMetaRaw)
      if (!prevMeta || typeof prevMeta !== 'object' || Array.isArray(prevMeta)) {
        throw httpError(400, '自定义插图风格元数据已损坏。')
      }
    } catch (err) {
      if (err.status) throw err
      if (err.code === 'ENOENT') throw httpError(404, '要编辑的自定义插图风格文件缺失。')
      throw httpError(400, '自定义插图风格元数据已损坏。')
    }
    let oldGuidanceRaw = null
    try {
      await assertRegularNoSymlink(guidancePath, targetDirReal)
      oldGuidanceRaw = await readFile(guidancePath, 'utf8')
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
    }
    const oldPreviewFile = safePreviewFileName(prevMeta?.previewFile)
    let oldPreviewBuf = null
    if (newPreview && oldPreviewFile === newPreview.previewFile) {
      try {
        await assertRegularNoSymlink(join(targetDirReal, oldPreviewFile), targetDirReal)
        oldPreviewBuf = await readFile(join(targetDirReal, oldPreviewFile))
      } catch (err) {
        if (err.code !== 'ENOENT') throw err
      }
    }
    const oldStyleRefFile = safeStyleReferenceFileName(prevMeta?.styleReferenceFile)
    let oldStyleRefBuf = null
    if (newStyleRef && oldStyleRefFile === newStyleRef.styleReferenceFile) {
      try {
        await assertRegularNoSymlink(join(targetDirReal, oldStyleRefFile), targetDirReal)
        oldStyleRefBuf = await readFile(join(targetDirReal, oldStyleRefFile))
      } catch (err) {
        if (err.code !== 'ENOENT') throw err
      }
    }
    const nextPreviewFile = newPreview?.previewFile ?? oldPreviewFile
    const nextStyleRefFile = input?.clearStyleReference ? null : (newStyleRef?.styleReferenceFile ?? oldStyleRefFile)
    const meta = {
      version: 1,
      id,
      name: validated.name,
      description: validated.description,
      userRequirement: validated.userRequirement,
      useStyleReference: validated.useStyleReference && Boolean(nextStyleRefFile),
      previewFile: nextPreviewFile,
      styleReferenceFile: nextStyleRefFile,
      createdAt: typeof prevMeta?.createdAt === 'string' && prevMeta.createdAt ? prevMeta.createdAt : now,
      updatedAt: now,
    }

    const token = randomUUID()
    const tmpFiles = []
    const tmpTemplate = join(targetDirReal, `.template.${token}.tmp`)
    const tmpGuidance = join(targetDirReal, `.guidance.${token}.tmp`)
    const tmpMeta = join(targetDirReal, `.meta.${token}.tmp`)
    const tmpPreview = newPreview ? join(targetDirReal, `.preview.${token}.tmp`) : null
    const tmpStyleRef = !input?.clearStyleReference && newStyleRef ? join(targetDirReal, `.style-ref.${token}.tmp`) : null
    let previewReplaced = false
    let styleRefReplaced = false
    let templateReplaced = false
    let guidanceReplaced = false
    let metaReplaced = false
    try {
      if (tmpPreview) {
        await writeFile(tmpPreview, newPreview.buffer, { mode: 0o600 })
        tmpFiles.push(tmpPreview)
      }
      if (tmpStyleRef) {
        await writeFile(tmpStyleRef, newStyleRef.buffer, { mode: 0o600 })
        tmpFiles.push(tmpStyleRef)
      }
      await writeFile(tmpTemplate, validated.template, { mode: 0o600 })
      tmpFiles.push(tmpTemplate)
      await writeFile(tmpGuidance, validated.guidance, { mode: 0o600 })
      tmpFiles.push(tmpGuidance)
      await writeFile(tmpMeta, JSON.stringify(meta, null, 2) + '\n', { mode: 0o600 })
      tmpFiles.push(tmpMeta)
      if (opts._testFailBeforeCommit) throw new Error('simulated failure before update commit')
      if (tmpPreview) {
        await rename(tmpPreview, join(targetDirReal, newPreview.previewFile))
        previewReplaced = true
      }
      if (tmpStyleRef) {
        await rename(tmpStyleRef, join(targetDirReal, newStyleRef.styleReferenceFile))
        styleRefReplaced = true
      }
      await rename(tmpTemplate, templatePath)
      templateReplaced = true
      await rename(tmpGuidance, guidancePath)
      guidanceReplaced = true
      await rename(tmpMeta, metaPath)
      metaReplaced = true
      if (newPreview && oldPreviewFile && oldPreviewFile !== newPreview.previewFile) {
        await unlink(join(targetDirReal, oldPreviewFile)).catch(() => {})
      }
      if (oldStyleRefFile && oldStyleRefFile !== nextStyleRefFile) {
        await unlink(join(targetDirReal, oldStyleRefFile)).catch(() => {})
      }
    } catch (err) {
      for (const tmp of tmpFiles) await unlink(tmp).catch(() => {})
      if (!metaReplaced) {
        if (previewReplaced && newPreview) {
          if (oldPreviewBuf !== null) await writeFile(join(targetDirReal, newPreview.previewFile), oldPreviewBuf, { mode: 0o600 }).catch(() => {})
          else if (oldPreviewFile !== newPreview.previewFile) await unlink(join(targetDirReal, newPreview.previewFile)).catch(() => {})
        }
        if (styleRefReplaced && newStyleRef) {
          if (oldStyleRefBuf !== null) await writeFile(join(targetDirReal, newStyleRef.styleReferenceFile), oldStyleRefBuf, { mode: 0o600 }).catch(() => {})
          else if (oldStyleRefFile !== newStyleRef.styleReferenceFile) await unlink(join(targetDirReal, newStyleRef.styleReferenceFile)).catch(() => {})
        }
        if (templateReplaced) await writeFile(templatePath, oldTemplateRaw, { mode: 0o600 }).catch(() => {})
        if (guidanceReplaced) {
          if (oldGuidanceRaw !== null) await writeFile(guidancePath, oldGuidanceRaw, { mode: 0o600 }).catch(() => {})
          else await unlink(guidancePath).catch(() => {})
        }
      }
      throw err
    }
    return {
      ...meta,
      source: 'custom',
      hasStyleReference: Boolean(nextStyleRefFile),
      template: validated.template,
      guidance: validated.guidance,
    }
  })

  if (consumedDraftPath) await unlink(consumedDraftPath).catch(() => {})
  await pruneExpiredInlineDrafts(root).catch(() => {})
  const { styles, warnings } = await listCustomInlineStyles(root)
  return { style: savedStyle, styles, warnings }
}

export async function deleteCustomInlineStyle(root, id) {
  if (!isCustomInlineStyleId(id)) throw httpError(400, '只能删除自定义插图风格，不能删除系统内置风格或非法 ID。')
  const dir = stylesRoot(root)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await withFileLock(join(dir, '.lock'), async () => {
    const dirReal = await assertDirNoSymlink(dir, null)
    try {
      await assertDirNoSymlink(join(dirReal, id), dirReal)
    } catch (err) {
      if (err.code === 'ENOENT') throw httpError(404, '要删除的自定义插图风格不存在。')
      throw err
    }
    await rm(join(dirReal, id), { recursive: true, force: true })
  })
  return listCustomInlineStyles(root)
}

export function validateInlineReferenceImages(rawList) {
  if (rawList === undefined || rawList === null) return []
  if (!Array.isArray(rawList)) throw httpError(400, '参考图列表格式无效。')
  if (rawList.length > CUSTOM_INLINE_STYLE_LIMITS.maxReferenceImages) {
    throw httpError(400, `最多上传 ${CUSTOM_INLINE_STYLE_LIMITS.maxReferenceImages} 张参考插图。`)
  }
  return rawList.map((dataUrl, index) => {
    const parsed = typeof dataUrl === 'string' ? parseDataImageUri(dataUrl) : null
    if (!parsed || !ALLOWED_REF_MEDIA_TYPES.has(parsed.mediaType)) {
      throw httpError(400, `第 ${index + 1} 张参考图不是有效的 PNG/JPEG/WebP 图片。`)
    }
    const bytes = Buffer.from(parsed.data, 'base64')
    if (!bytes.length || bytes.length > CUSTOM_INLINE_STYLE_LIMITS.maxReferenceBytes) {
      throw httpError(400, `第 ${index + 1} 张参考图体积超过 2 MB 上限。`)
    }
    return { id: `ref-${index + 1}`, dataUrl }
  })
}

function buildAnalyzeSystemPrompt(isRefine, imageCount) {
  return [
    '你是一位资深视觉设计师兼生图提示词架构师，负责把用户提供的正文插图参考图和/或文字诉求拆解成一套可长期复用的 16:9 技术长文解释图风格模板。',
    isRefine
      ? '当前处于自然语言微调模式：以用户提供的最新草稿为基线，只针对 adjustment 做调整，保留用户满意的其他设定。'
      : '当前处于新建拆解模式：精确提炼可迁移的视觉语言，包括底色与材质、HEX 配色、线条与图标语言、字体字重、版式留白、信息层级和禁忌。参考图里的原文、品牌、具体文章场景、固定图意和特定人物均不得写死。',
    imageCount > 1
      ? `当前有 ${imageCount} 张参考图。必须综合全部参考图，提取跨图共性写入 template，把可按内容切换的配色/容器/图标细则写成直接发给生图模型的执行规则写入 guidance；不要只照搬第一张，也不要在 guidance 里写“两图共性”“图1/图2对比”这类分析过程文字。`
      : '',
    '输出必须是严格合法的单个 JSON 对象：',
    JSON.stringify({
      name: '简短中文风格名（1-16字）',
      description: '一句话视觉语言与适用场景简介（1-80字）',
      template: '静态 16:9 正文插图风格前缀，覆盖背景、配色、线条、图标、字体、留白与禁忌；不包含文章标题、图意、动态占位符或具体品牌',
      guidance: '直接注入生图提示词的简明视觉执行细则（建议 300 字内，可为空）；用祈使句描述配色、容器与图标边界，不要写“两图共性/差异处理”等元分析，也不要同时列举四种构图模板',
    }, null, 2),
    'template 硬性规范：',
    '1. 开篇定义 16:9 landscape explanatory diagram 的媒介与整体气质。',
    '2. 写清背景、主色、辅助色、文字色与禁用色；颜色可用精确 HEX。',
    '3. 写清线条、容器、图标、箭头、字体、标签字数、留白与安全边距。',
    '4. 同时兼容 concept、flow、comparison、architecture 四种图；不要锁定某一种构图。',
    '5. 只固定视觉风格，不固定标题、节点、关系、数字、文章事实或任何 {{...}} 槽位。',
    '6. 明确禁止参考图原文、Logo、水印、账号名、无法阅读的乱码、画面裁切和与风格冲突的元素。',
    '7. template 中不要出现“例如”“可以”“建议”等元说明；具体示例和分支规则放进 guidance。',
    '8. 保持中文标签为主、英文仅用于必要技术术语，确保手机缩略图下仍清晰。',
  ].filter(Boolean).join('\n\n')
}

export function buildCustomInlineStyleAnalyzeRequest({ referenceImages = [], requirement = '', draft = null, adjustment = '' } = {}) {
  const images = validateInlineReferenceImages(referenceImages)
  const cleanRequirement = typeof requirement === 'string' ? requirement.trim() : ''
  const cleanAdjustment = typeof adjustment === 'string' ? adjustment.trim() : ''
  const isRefine = Boolean(draft && typeof draft === 'object' && !Array.isArray(draft))
  if (cleanRequirement.length > CUSTOM_INLINE_STYLE_LIMITS.maxRequirement) {
    throw httpError(400, `风格诉求不能超过 ${CUSTOM_INLINE_STYLE_LIMITS.maxRequirement} 字。`)
  }
  if (cleanAdjustment.length > CUSTOM_INLINE_STYLE_LIMITS.maxRequirement) {
    throw httpError(400, `微调要求不能超过 ${CUSTOM_INLINE_STYLE_LIMITS.maxRequirement} 字。`)
  }
  if (isRefine && !cleanAdjustment) throw httpError(400, '请填写想要调整的具体要求。')
  if (!isRefine && !images.length && !cleanRequirement) throw httpError(400, '请至少上传 1 张参考插图，或填写风格诉求。')

  const system = buildAnalyzeSystemPrompt(isRefine, images.length)
  const userPayload = isRefine
    ? {
      mode: 'refine',
      currentDraft: {
        name: typeof draft.name === 'string' ? draft.name.trim() : '',
        description: typeof draft.description === 'string' ? draft.description.trim() : '',
        template: normalizeMultiline(draft.template),
        guidance: normalizeMultiline(draft.guidance),
      },
      adjustment: cleanAdjustment,
      originalRequirement: cleanRequirement,
      referenceImageIds: images.map(item => item.id),
    }
    : { mode: 'create', requirement: cleanRequirement, referenceImageIds: images.map(item => item.id) }
  if (images.length > 1) Object.assign(userPayload, { referenceImageCount: images.length, multiImagePolicy: 'synthesize-all' })
  return {
    system,
    user: JSON.stringify(userPayload),
    images,
    isRefine,
    cleanRequirement,
  }
}

export function parseCustomInlineStyleAnalyzeResult(raw, { requirement = '' } = {}) {
  const parsed = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : extractJson(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw httpError(400, '未能解析出有效的 JSON 对象。')
  }
  const cleanRequirement = typeof requirement === 'string' ? requirement.trim() : ''
  const candidate = validateCustomInlineStyleInput({
    name: typeof parsed.name === 'string' ? parsed.name.trim().slice(0, CUSTOM_INLINE_STYLE_LIMITS.maxName) : '',
    description: typeof parsed.description === 'string' ? parsed.description.trim().slice(0, CUSTOM_INLINE_STYLE_LIMITS.maxDescription) : '',
    userRequirement: cleanRequirement,
    template: parsed.template,
    guidance: typeof parsed.guidance === 'string' ? parsed.guidance : '',
  })
  return {
    draft: {
      name: candidate.name,
      description: candidate.description,
      template: candidate.template,
      guidance: candidate.guidance,
    },
  }
}

export async function analyzeCustomInlineStyle(ctx, { referenceImages = [], requirement = '', draft = null, adjustment = '', signal } = {}) {
  const images = validateInlineReferenceImages(referenceImages)
  const cleanRequirement = typeof requirement === 'string' ? requirement.trim() : ''
  const cleanAdjustment = typeof adjustment === 'string' ? adjustment.trim() : ''
  const isRefine = Boolean(draft && typeof draft === 'object' && !Array.isArray(draft))
  if (cleanRequirement.length > CUSTOM_INLINE_STYLE_LIMITS.maxRequirement) {
    throw httpError(400, `风格诉求不能超过 ${CUSTOM_INLINE_STYLE_LIMITS.maxRequirement} 字。`)
  }
  if (cleanAdjustment.length > CUSTOM_INLINE_STYLE_LIMITS.maxRequirement) {
    throw httpError(400, `微调要求不能超过 ${CUSTOM_INLINE_STYLE_LIMITS.maxRequirement} 字。`)
  }
  if (isRefine && !cleanAdjustment) throw httpError(400, '请填写想要调整的具体要求。')
  if (!isRefine && !images.length && !cleanRequirement) throw httpError(400, '请至少上传 1 张参考插图，或填写风格诉求。')
  if (images.length && await modelVisionSupport(ctx, 'inline-style-analyze') === false) {
    throw httpError(400, '当前所选模型不支持识图，请先切换到支持视觉的多模态模型，或移除参考图后仅用文字诉求创建。', { code: 'VISION_UNSUPPORTED' })
  }

  const system = buildAnalyzeSystemPrompt(isRefine, images.length)
  const userPayload = isRefine
    ? {
      mode: 'refine',
      currentDraft: {
        name: typeof draft.name === 'string' ? draft.name.trim() : '',
        description: typeof draft.description === 'string' ? draft.description.trim() : '',
        template: normalizeMultiline(draft.template),
        guidance: normalizeMultiline(draft.guidance),
      },
      adjustment: cleanAdjustment,
      originalRequirement: cleanRequirement,
      referenceImageIds: images.map(item => item.id),
    }
    : { mode: 'create', requirement: cleanRequirement, referenceImageIds: images.map(item => item.id) }
  if (images.length > 1) Object.assign(userPayload, { referenceImageCount: images.length, multiImagePolicy: 'synthesize-all' })
  const baseUser = JSON.stringify(userPayload)

  let issue = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await callModel(ctx, {
      system,
      user: issue ? `${baseUser}\n\n上次输出未通过质检，请修正后重新只输出 JSON：${issue}` : baseUser,
      images,
      strictImages: images.length > 0,
      task: 'inline-style-analyze',
      maxTokens: 4000,
      signal: signal ?? AbortSignal.timeout(90_000),
    })
    const parsed = extractJson(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      issue = '未能解析出有效的 JSON 对象。'
      continue
    }
    try {
      const candidate = validateCustomInlineStyleInput({
        name: typeof parsed.name === 'string' ? parsed.name.trim().slice(0, CUSTOM_INLINE_STYLE_LIMITS.maxName) : '',
        description: typeof parsed.description === 'string' ? parsed.description.trim().slice(0, CUSTOM_INLINE_STYLE_LIMITS.maxDescription) : '',
        userRequirement: cleanRequirement,
        template: parsed.template,
        guidance: typeof parsed.guidance === 'string' ? parsed.guidance : '',
      })
      return { draft: { name: candidate.name, description: candidate.description, template: candidate.template, guidance: candidate.guidance } }
    } catch (err) {
      issue = err.message || '风格模板格式不合法。'
    }
  }
  throw httpError(502, `模型未生成合格的插图风格模板：${issue}`)
}

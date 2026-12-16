// 工作区级个人小红书模板包存储：原子暂存发布、两层幂等去重、受控路径与安全样张读取。
// 仅依赖标准 fs/promises 与 Web Crypto API。
import { createHash, randomBytes } from 'node:crypto'
import * as nodeFs from 'node:fs/promises'
import { join } from 'node:path'
import { withFileLock } from './store.js'
import {
  PREVIEW_ROLES,
  PREVIEW_SVG_CSP,
  renderSafeSvg,
  renderTemplatePreviews,
  validateSafePreviewSvg,
} from './xhs-template-preview.js'
export { PREVIEW_SVG_CSP }
import {
  createClassRenumberer,
  rebuildSafeExemplar,
  sanitizeTemplateCss,
} from './xhs-template-safe.js'
import {
  XHS_PERSONAL_TEMPLATE_LIMITS,
  filterStructSignature,
  isPersonalXhsTemplateId,
  normalizePersonalTemplateRecord,
  normalizePersonalTemplateSpec,
} from './xhs-template-shared.js'

export const PREVIEW_FILES_BY_ROLE = Object.freeze({
  cover: 'preview-cover.svg',
  interior: 'preview-interior.svg',
  end: 'preview-end.svg',
})

const MAX_OP_RECEIPTS_PER_ROOT = 256
const opReceiptsByRoot = new Map()
const timersByRoot = new Map()

function httpError(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra })
}

function getFs(fsOpt) {
  return fsOpt || nodeFs
}

function templatesRoot(root) {
  return join(root, 'xhs-templates')
}

function templateJobsDir(root, id) {
  return join(root, '.jobs', 'xhs-templates', id)
}

function lockPath(root) {
  return join(templatesRoot(root), '.lock')
}

function isInsideDir(parentReal, childReal) {
  const norm = p => String(p || '').replaceAll('\\', '/')
  const parent = norm(parentReal)
  const child = norm(childReal)
  const prefix = parent.endsWith('/') ? parent : `${parent}/`
  return child.startsWith(prefix)
}

async function assertDirNoSymlink(fs, dirPath, parentDirReal) {
  const st = await fs.lstat(dirPath)
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw httpError(400, '非法的个人模板目录或符号链接。')
  }
  const real = await fs.realpath(dirPath)
  if (parentDirReal && !isInsideDir(parentDirReal, real)) {
    throw httpError(400, '个人模板目录超出工作区允许范围。')
  }
  return real
}

async function assertFileNoSymlink(fs, filePath, parentDirReal) {
  const st = await fs.lstat(filePath)
  if (st.isSymbolicLink() || !st.isFile()) {
    throw httpError(400, '非法的个人模板文件或符号链接。')
  }
  const real = await fs.realpath(filePath)
  if (parentDirReal && !isInsideDir(parentDirReal, real)) {
    throw httpError(400, '个人模板文件路径超出工作区允许范围。')
  }
  return real
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const keys = Object.keys(value)
    .filter(k => value[k] !== undefined)
    .sort()
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`
}

function sha256Hex(text) {
  return createHash('sha256').update(String(text ?? '')).digest('hex')
}

export function computePersonalTemplateFingerprint({ spec = {}, referencePage = null } = {}) {
  const canonical = {
    deckStyle: spec?.deckStyle ?? null,
    tweaks: spec?.tweaks ?? null,
    palette: spec?.palette ?? null,
    type: spec?.type ?? null,
    grid: spec?.grid ?? null,
    sharedCss: spec?.sharedCss ?? '',
    layouts: Array.isArray(spec?.layouts) ? spec.layouts : [],
    exemplars: Array.isArray(spec?.exemplars) ? spec.exemplars : [],
    referencePage: Number.isInteger(referencePage) ? referencePage : null,
  }
  return `sha256:${sha256Hex(canonicalJson(canonical))}`
}

function hexToRgb(hex) {
  if (typeof hex !== 'string') return null
  const clean = hex.trim().replace(/^#/, '')
  if (clean.length === 3) {
    return [
      Number.parseInt(clean[0] + clean[0], 16),
      Number.parseInt(clean[1] + clean[1], 16),
      Number.parseInt(clean[2] + clean[2], 16),
    ]
  }
  if (clean.length >= 6) {
    return [
      Number.parseInt(clean.slice(0, 2), 16),
      Number.parseInt(clean.slice(2, 4), 16),
      Number.parseInt(clean.slice(4, 6), 16),
    ]
  }
  return null
}

function inferColorLabel(spec = {}) {
  const accent = spec?.tweaks?.accent || spec?.palette?.primary || ''
  const paper = spec?.tweaks?.surface || spec?.palette?.paper || ''
  const pRgb = hexToRgb(paper)
  if (pRgb && (pRgb[0] + pRgb[1] + pRgb[2]) / 3 < 72) return '深墨'
  const rgb = hexToRgb(accent)
  if (!rgb) {
    const presetLabels = {
      emerald: '青绿',
      editorial: '暖砂',
      tech: '冷蓝',
      bold: '洋红',
      ink: '墨白',
      cream: '暖米',
      rose: '雾粉',
      matcha: '苔绿',
      claude: '紫调',
    }
    return presetLabels[spec?.tweaks?.preset] || '素雅'
  }
  const [r, g, b] = rgb
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max - min < 22) return max < 80 ? '墨黑' : '素灰'
  if (g >= r && g >= b) return b > r + 15 ? '青绿' : '苔绿'
  if (b >= r && b >= g) return r > g + 25 ? '紫调' : '冷蓝'
  if (g > 150 && b < 110) return '暖金'
  if (g > 85 && b < 110) return '暖砂'
  return '朱红'
}

function inferCompositionLabel(spec = {}) {
  const layouts = Array.isArray(spec?.layouts) ? spec.layouts : []
  const patterns = layouts.map(l => String(l?.pattern || '')).join(' ')
  const hasArt = layouts.some(l => l?.regions?.some(r => r.slot === 'art'))
  const hasTwoBody = layouts.some(l => (l?.regions?.filter(r => r.slot === 'body').length || 0) >= 2)
  if (hasTwoBody) return '分栏'
  if (/steps|flow|river/i.test(patterns)) return '流程'
  if (/compare|grid/i.test(patterns)) return '对照'
  if (hasArt) return '插画'
  return '版式'
}

export function generateFallbackTemplateName(spec = {}, existingRecords = []) {
  const prefix = `${inferColorLabel(spec)} · ${inferCompositionLabel(spec)}`
  const used = new Set(existingRecords.map(r => String(r?.name || '').trim()))
  for (let n = 1; n <= 99; n++) {
    const candidate = `${prefix} ${String(n).padStart(2, '0')}`
    if (!used.has(candidate)) return candidate
  }
  return `${prefix} ${Date.now().toString(36).slice(-3)}`
}

export function toTemplateSummary(record, { transientStatus = null } = {}) {
  const roles = PREVIEW_ROLES.filter(role => record?.spec?.layouts?.some(l => l.role === role))
  const v = `r${record.revision}`
  const previews = Object.fromEntries(roles.map(role => [
    role,
    `dsh-xiaoyue-write-flow/xhs-templates/preview?id=${encodeURIComponent(record.id)}&role=${role}&v=${v}`,
  ]))
  return {
    id: record.id,
    name: record.name,
    nameCustomized: Boolean(record.nameCustomized),
    revision: record.revision,
    status: transientStatus || record.extraction.status,
    persistedStatus: record.extraction.status,
    createdAt: record.createdAt || null,
    updatedAt: record.updatedAt || null,
    lastUsedAt: record.lastUsedAt ?? null,
    source: { ...record.source },
    extraction: { ...record.extraction },
    deckStyle: record.spec.deckStyle || 'tech',
    palette: { ...(record.spec.palette || {}) },
    tweaks: record.spec.tweaks ? { ...record.spec.tweaks } : null,
    tags: Array.isArray(record.spec.tags) ? [...record.spec.tags] : [],
    layoutRoles: roles,
    previews,
  }
}

function getReceiptBucket(root) {
  let bucket = opReceiptsByRoot.get(root)
  if (!bucket) {
    bucket = new Map()
    opReceiptsByRoot.set(root, bucket)
  }
  return bucket
}

function setReceipt(root, operationId, payloadHash, response) {
  if (!operationId) return
  const bucket = getReceiptBucket(root)
  if (bucket.size >= MAX_OP_RECEIPTS_PER_ROOT) {
    const oldest = bucket.keys().next().value
    if (oldest !== undefined) bucket.delete(oldest)
  }
  bucket.set(operationId, { payloadHash, response: structuredClone(response) })
}

export function registerPersonalTemplateTimer(root, timerId) {
  let set = timersByRoot.get(root)
  if (!set) {
    set = new Set()
    timersByRoot.set(root, set)
  }
  set.add(timerId)
}

export function resetPersonalTemplateCaches(root = null) {
  if (root == null) {
    opReceiptsByRoot.clear()
    for (const set of timersByRoot.values()) {
      for (const id of set) clearTimeout(id)
    }
    timersByRoot.clear()
    return
  }
  opReceiptsByRoot.delete(root)
  const set = timersByRoot.get(root)
  if (set) {
    for (const id of set) clearTimeout(id)
    timersByRoot.delete(root)
  }
}

function sanitizeIncomingSpec(rawSpec) {
  if (!rawSpec || typeof rawSpec !== 'object' || Array.isArray(rawSpec)) {
    throw httpError(400, '模板 spec 格式无效。')
  }
  const renumberer = createClassRenumberer()
  const rawLayouts = Array.isArray(rawSpec.layouts) ? rawSpec.layouts : []
  // pattern / topology 由服务端按结构词表重写，原文或模型自造词不得落盘
  const structPattern = l => filterStructSignature(l?.pattern, XHS_PERSONAL_TEMPLATE_LIMITS.maxPatternChars)
    || [l?.role, ...(Array.isArray(l?.regions) ? l.regions.map(r => r?.slot) : [])].filter(Boolean).join('-')
  const layouts = rawLayouts.map(l => (l && typeof l === 'object' && !Array.isArray(l)
    ? {
      ...l,
      pattern: structPattern(l),
      ...(l.topology != null ? { topology: filterStructSignature(l.topology, XHS_PERSONAL_TEMPLATE_LIMITS.maxTopologyChars) } : {}),
    }
    : l))
  const rawExemplars = Array.isArray(rawSpec.exemplars) ? rawSpec.exemplars : []
  const cleanExemplars = rawExemplars.map(ex => {
    if (!ex || typeof ex !== 'object') return ex
    const rawMatch = rawLayouts.findIndex(l => l && l.role === ex.role && (!ex.pattern || l.pattern === ex.pattern))
    const matchedLayout = rawMatch >= 0 ? layouts[rawMatch] : null
    return rebuildSafeExemplar({
      nodeTable: ex.nodeTable || null,
      rawHtml: ex.nodeTable ? '' : (ex.skeletonHtml || ''),
      pageCss: ex.pageCss || '',
      role: ex.role || 'interior',
      kind: ex.kind || '',
      pattern: ex.pattern ? (matchedLayout?.pattern || filterStructSignature(ex.pattern, XHS_PERSONAL_TEMPLATE_LIMITS.maxPatternChars)) : '',
      topology: filterStructSignature(ex.topology || '', XHS_PERSONAL_TEMPLATE_LIMITS.maxTopologyChars),
      requiresImage: typeof ex.requiresImage === 'boolean' ? ex.requiresImage : undefined,
      capacity: ex.capacity,
      regions: matchedLayout?.regions || [],
      renumberer,
    })
  })
  const cleanSharedCss = typeof rawSpec.sharedCss === 'string' && rawSpec.sharedCss.trim()
    ? sanitizeTemplateCss(rawSpec.sharedCss, {
      renumberer,
      allowUnmappedClasses: true,
      maxChars: XHS_PERSONAL_TEMPLATE_LIMITS.maxSharedCssChars,
    })
    : ''

  // 语义字段（母题、节奏、设计语言、标签、避免事项）只能由后台提炼回写，收藏入口一律丢弃
  const { motifs: _m, rhythm: _r, designLanguage: _d, tags: _t, avoid: _a, ...structuralSpec } = rawSpec
  return normalizePersonalTemplateSpec({
    ...structuralSpec,
    layouts,
    ...(cleanSharedCss ? { sharedCss: cleanSharedCss } : { sharedCss: '' }),
    ...(cleanExemplars.length ? { exemplars: cleanExemplars } : {}),
  })
}

async function readTemplateDir(fs, templatesDirReal, dirName) {
  if (!isPersonalXhsTemplateId(dirName)) return { skip: true }
  const dirPath = join(templatesDirReal, dirName)
  let dirReal
  try {
    dirReal = await assertDirNoSymlink(fs, dirPath, templatesDirReal)
  } catch {
    return { warning: `个人模板 ${dirName} 目录无效或为符号链接，已跳过。` }
  }
  const jsonPath = join(dirReal, 'template.json')
  try {
    await assertFileNoSymlink(fs, jsonPath, dirReal)
  } catch (err) {
    if (err.code === 'ENOENT') {
      return { warning: `个人模板 ${dirName} 缺少 template.json（可能未提交），已跳过。` }
    }
    return { warning: `个人模板 ${dirName} 的 template.json 路径非法，已跳过。` }
  }
  try {
    const rawText = await fs.readFile(jsonPath, 'utf8')
    const parsed = JSON.parse(rawText)
    if (parsed?.id !== dirName) {
      return { warning: `个人模板 ${dirName} 的 ID 与目录不匹配，已跳过。` }
    }
    const record = normalizePersonalTemplateRecord(parsed)
    return { record, dirReal }
  } catch {
    return { warning: `个人模板 ${dirName} 的 template.json 损坏或不符合契约，已跳过。` }
  }
}

async function scanTemplatesUnlocked(fs, root) {
  const dir = templatesRoot(root)
  let dirReal
  try {
    dirReal = await assertDirNoSymlink(fs, dir, null)
  } catch (err) {
    if (err.code === 'ENOENT') return { records: [], warnings: [] }
    throw err
  }
  const entries = await fs.readdir(dirReal)
  const records = []
  const warnings = []
  for (const name of entries) {
    if (name.startsWith('.')) continue
    const res = await readTemplateDir(fs, dirReal, name)
    if (res.skip) continue
    if (res.warning) {
      warnings.push(res.warning)
      continue
    }
    if (res.record) records.push(res.record)
  }
  records.sort((a, b) => {
    const aUsed = a.lastUsedAt ? Date.parse(a.lastUsedAt) : 0
    const bUsed = b.lastUsedAt ? Date.parse(b.lastUsedAt) : 0
    if (aUsed !== bUsed) return bUsed - aUsed
    const aCreated = a.createdAt ? Date.parse(a.createdAt) : 0
    const bCreated = b.createdAt ? Date.parse(b.createdAt) : 0
    if (aCreated !== bCreated) return bCreated - aCreated
    return a.id.localeCompare(b.id)
  })
  return { records, warnings }
}

export async function listPersonalTemplates(root, { fs: fsOpt = null } = {}) {
  const fs = getFs(fsOpt)
  const { records, warnings } = await scanTemplatesUnlocked(fs, root)
  return { templates: records, warnings }
}

export async function getPersonalTemplate(root, id, { fs: fsOpt = null } = {}) {
  if (!isPersonalXhsTemplateId(id)) {
    throw httpError(400, '个人模板 ID 格式无效。')
  }
  const fs = getFs(fsOpt)
  const dir = templatesRoot(root)
  let dirReal
  try {
    dirReal = await assertDirNoSymlink(fs, dir, null)
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
  const targetDir = join(dirReal, id)
  let targetReal
  try {
    targetReal = await assertDirNoSymlink(fs, targetDir, dirReal)
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
  const jsonPath = join(targetReal, 'template.json')
  try {
    await assertFileNoSymlink(fs, jsonPath, targetReal)
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
  const raw = await fs.readFile(jsonPath, 'utf8')
  const corrupt = () => httpError(422, '个人模板数据已损坏，可删除后重新收藏。', { code: 'template_corrupt' })
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw corrupt()
  }
  if (parsed?.id !== id) throw corrupt()
  try {
    return normalizePersonalTemplateRecord(parsed)
  } catch {
    throw corrupt()
  }
}

export async function readPersonalTemplatePreview(root, id, role, { fs: fsOpt = null } = {}) {
  if (!isPersonalXhsTemplateId(id)) {
    throw httpError(400, '个人模板 ID 格式无效。')
  }
  if (!Object.hasOwn(PREVIEW_FILES_BY_ROLE, role)) {
    throw httpError(400, '未知样张角色。')
  }
  const fs = getFs(fsOpt)
  const record = await getPersonalTemplate(root, id, { fs })
  if (!record) return null

  const dirReal = await assertDirNoSymlink(fs, templatesRoot(root), null)
  const pkgReal = await assertDirNoSymlink(fs, join(dirReal, id), dirReal)
  const filename = PREVIEW_FILES_BY_ROLE[role]
  const filePath = join(pkgReal, filename)

  try {
    await assertFileNoSymlink(fs, filePath, pkgReal)
    const rawSvg = await fs.readFile(filePath, 'utf8')
    const checked = validateSafePreviewSvg(rawSvg)
    if (checked.ok) {
      return { svg: checked.svg, contentType: 'image/svg+xml; charset=utf-8', rebuilt: false }
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }

  // Fallback rebuild from validated spec ONLY if the role genuinely exists in spec.layouts
  const layout = record.spec.layouts.find(l => l.role === role)
  if (!layout) return null
  const svg = renderSafeSvg(layout, record.spec)
  return { svg, contentType: 'image/svg+xml; charset=utf-8', rebuilt: true }
}

export async function createPersonalTemplate(root, input = {}, { fs: fsOpt = null, now = () => new Date().toISOString() } = {}) {
  const fs = getFs(fsOpt)
  const operationId = typeof input?.operationId === 'string' ? input.operationId.trim() : ''
  const onSourceConflict = input?.onSourceConflict === 'create' ? 'create' : 'check'
  const rawSource = input?.source || {}
  const articleId = typeof rawSource.articleId === 'string' ? rawSource.articleId.trim() : ''
  const runId = typeof rawSource.runId === 'string' ? rawSource.runId.trim() : ''
  if (!articleId || !runId) {
    throw httpError(400, '缺少模板来源 articleId 或 runId。')
  }

  const rawExtraction = input?.extraction || {}
  const eligiblePages = Number(rawExtraction.eligiblePages)
  const totalPages = Number(rawExtraction.totalPages)
  const referencePage = Number.isInteger(rawExtraction.referencePage) ? rawExtraction.referencePage : null

  const cleanSpec = sanitizeIncomingSpec(input?.spec)
  const fingerprint = computePersonalTemplateFingerprint({ spec: cleanSpec, referencePage })

  const opPayloadHash = sha256Hex(canonicalJson({
    articleId,
    runId,
    onSourceConflict,
    fingerprint,
    eligiblePages,
    totalPages,
    referencePage,
  }))

  return withFileLock(lockPath(root), async () => {
    await sweepCrashLeftovers(fs, root)
    const bucket = getReceiptBucket(root)
    if (operationId && bucket.has(operationId)) {
      const prior = bucket.get(operationId)
      if (prior.payloadHash !== opPayloadHash) {
        throw httpError(409, '操作 ID 已被不同载荷复用，请使用新的操作 ID 重试。', {
          code: 'operation_id_payload_mismatch',
        })
      }
      return {
        ...structuredClone(prior.response),
        status: 200,
        created: false,
        replayed: true,
      }
    }

    const { records } = await scanTemplatesUnlocked(fs, root)
    const same = records.filter(t => t.source.articleId === articleId && t.source.runId === runId)
    const hit = same.find(t => t.source.fingerprint === fingerprint)
    if (hit) {
      const res = {
        status: 200,
        id: hit.id,
        created: false,
        deduplicated: true,
        template: hit,
      }
      setReceipt(root, operationId, opPayloadHash, res)
      return res
    }
    if (same.length && onSourceConflict !== 'create') {
      const res = {
        status: 200,
        conflict: 'source_modified',
        created: false,
        existing: same.map(r => toTemplateSummary(r)),
      }
      setReceipt(root, operationId, opPayloadHash, res)
      return res
    }

    const possibleDuplicates = records
      .filter(t => t.source.fingerprint === fingerprint && (t.source.articleId !== articleId || t.source.runId !== runId))
      .map(r => toTemplateSummary(r))

    const id = `xpt_${randomBytes(6).toString('hex')}`
    const timestamp = now()
    const fallbackName = generateFallbackTemplateName(cleanSpec, records)

    const record = normalizePersonalTemplateRecord({
      schemaVersion: 1,
      id,
      name: fallbackName,
      nameCustomized: false,
      revision: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      lastUsedAt: null,
      source: { articleId, runId, fingerprint },
      extraction: {
        status: 'basic',
        eligiblePages,
        totalPages,
        ...(referencePage != null ? { referencePage } : {}),
      },
      spec: cleanSpec,
    })

    // 样张一律由服务端按已净化 spec 重建，不采信客户端提交的 SVG（可夹带大模块二维码或文字轮廓）
    const safePreviews = {}
    for (const role of PREVIEW_ROLES) {
      const layout = record.spec.layouts.find(l => l.role === role)
      if (!layout) continue
      safePreviews[role] = renderSafeSvg(layout, record.spec)
    }

    const dir = templatesRoot(root)
    await fs.mkdir(dir, { recursive: true })
    const dirReal = await assertDirNoSymlink(fs, dir, null)
    const stageDir = join(dirReal, `.staging-${id}-${randomBytes(4).toString('hex')}`)
    const finalDir = join(dirReal, id)

    let published = false
    try {
      await fs.mkdir(stageDir, { recursive: true })
      // Stage previews first, template.json last
      for (const [role, svg] of Object.entries(safePreviews)) {
        await fs.writeFile(join(stageDir, PREVIEW_FILES_BY_ROLE[role]), svg, 'utf8')
      }
      await fs.writeFile(join(stageDir, 'template.json'), `${JSON.stringify(record, null, 2)}\n`, 'utf8')
      await fs.rename(stageDir, finalDir)
      published = true
    } finally {
      if (!published) {
        await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {})
      }
    }

    const res = {
      status: 201,
      id: record.id,
      created: true,
      template: record,
      ...(possibleDuplicates.length ? { possibleDuplicates } : {}),
    }
    setReceipt(root, operationId, opPayloadHash, res)
    return res
  }, { fs })
}

async function writeRecordAtomic(fs, dirReal, record) {
  const tmpPath = join(dirReal, `template.json.${randomBytes(4).toString('hex')}.tmp`)
  const targetPath = join(dirReal, 'template.json')
  try {
    await fs.writeFile(tmpPath, `${JSON.stringify(record, null, 2)}\n`, 'utf8')
    await fs.rename(tmpPath, targetPath)
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => {})
    throw err
  }
}

export async function renamePersonalTemplate(root, { id, name, expectedRevision } = {}, { fs: fsOpt = null, now = () => new Date().toISOString() } = {}) {
  if (!isPersonalXhsTemplateId(id)) throw httpError(400, '个人模板 ID 格式无效。')
  if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
    throw httpError(400, '缺少有效的 expectedRevision。')
  }
  const fs = getFs(fsOpt)
  return withFileLock(lockPath(root), async () => {
    const current = await getPersonalTemplate(root, id, { fs })
    if (!current) throw httpError(404, '未找到对应的个人模板。', { code: 'template_not_found' })
    if (current.revision !== expectedRevision) {
      throw httpError(409, '模板版本已更新，请刷新后再试。', {
        code: 'revision_conflict',
        currentRevision: current.revision,
        template: toTemplateSummary(current),
      })
    }
    // 改名只升 revision 做并发保护，保留 enhanced* 标记，生成校验据此识别「仅改名」的修订差
    const updated = normalizePersonalTemplateRecord({
      ...current,
      name,
      nameCustomized: true,
      revision: current.revision + 1,
      updatedAt: now(),
    })
    const dirReal = await assertDirNoSymlink(fs, templatesRoot(root), null)
    const pkgReal = await assertDirNoSymlink(fs, join(dirReal, id), dirReal)
    await writeRecordAtomic(fs, pkgReal, updated)
    return updated
  }, { fs })
}

// 持锁期间不会有进行中的暂存或删除，残留的 .staging-* / .trash-* 都是崩溃垃圾，顺手清掉
async function sweepCrashLeftovers(fs, root) {
  const entries = await fs.readdir(templatesRoot(root)).catch(() => [])
  for (const name of entries) {
    if (/^\.(?:staging|trash)-/.test(String(name))) {
      await fs.rm(join(templatesRoot(root), String(name)), { recursive: true, force: true }).catch(() => {})
    }
  }
}

export async function deletePersonalTemplate(root, { id, expectedRevision = null } = {}, { fs: fsOpt = null } = {}) {
  if (!isPersonalXhsTemplateId(id)) throw httpError(400, '个人模板 ID 格式无效。')
  const fs = getFs(fsOpt)
  return withFileLock(lockPath(root), async () => {
    await sweepCrashLeftovers(fs, root)
    // 损坏包（坏 JSON）或孤儿目录（缺 template.json）也必须能删掉，否则永久告警
    let current = null
    try {
      current = await getPersonalTemplate(root, id, { fs })
    } catch (err) {
      if (err.code !== 'template_corrupt') throw err
    }
    if (!current) {
      const exists = await fs.lstat(join(templatesRoot(root), id)).then(() => true, () => false)
      if (!exists) throw httpError(404, '未找到对应的个人模板。', { code: 'template_not_found' })
    }
    if (current && expectedRevision != null && current.revision !== expectedRevision) {
      throw httpError(409, '模板版本已更新，请刷新后再试。', {
        code: 'revision_conflict',
        currentRevision: current.revision,
        template: toTemplateSummary(current),
      })
    }
    const dirReal = await assertDirNoSymlink(fs, templatesRoot(root), null)
    const pkgReal = await assertDirNoSymlink(fs, join(dirReal, id), dirReal)
    // 先整体改名再删除：中途崩溃只会留下被列表忽略的 .trash-* 目录，不会留下半个模板
    const trashDir = join(dirReal, `.trash-${id}-${randomBytes(4).toString('hex')}`)
    await fs.rename(pkgReal, trashDir)
    await fs.rm(trashDir, { recursive: true, force: true }).catch(() => {})
    // Clean any host-local pending extraction job dir if present
    await fs.rm(templateJobsDir(root, id), { recursive: true, force: true }).catch(() => {})
    const bucket = opReceiptsByRoot.get(root)
    if (bucket) {
      for (const [opId, entry] of bucket.entries()) {
        if (JSON.stringify(entry?.response ?? null).includes(id)) bucket.delete(opId)
      }
    }
    return { deleted: true, id }
  }, { fs })
}

export async function touchPersonalTemplateLastUsed(root, id, { fs: fsOpt = null, now = () => new Date().toISOString() } = {}) {
  if (!isPersonalXhsTemplateId(id)) return null
  const fs = getFs(fsOpt)
  return withFileLock(lockPath(root), async () => {
    const current = await getPersonalTemplate(root, id, { fs })
    if (!current) return null
    // lastUsedAt 不推进内容 revision
    const updated = normalizePersonalTemplateRecord({
      ...current,
      lastUsedAt: now(),
    })
    const dirReal = await assertDirNoSymlink(fs, templatesRoot(root), null)
    const pkgReal = await assertDirNoSymlink(fs, join(dirReal, id), dirReal)
    await writeRecordAtomic(fs, pkgReal, updated)
    return updated
  }, { fs })
}

export async function applyPersonalTemplateEnhancement(root, {
  id,
  fingerprint,
  patchSpec = {},
  suggestedName = '',
  visionLimited = false,
} = {}, { fs: fsOpt = null, now = () => new Date().toISOString() } = {}) {
  if (!isPersonalXhsTemplateId(id)) throw httpError(400, '个人模板 ID 格式无效。')
  const fs = getFs(fsOpt)
  return withFileLock(lockPath(root), async () => {
    const current = await getPersonalTemplate(root, id, { fs })
    if (!current) return null
    if (fingerprint && current.source.fingerprint !== fingerprint) return null
    const nextName = current.nameCustomized
      ? current.name
      : (typeof suggestedName === 'string' && suggestedName.trim() ? suggestedName.trim() : current.name)
    const nextSpec = {
      ...current.spec,
      ...(patchSpec.motifs ? { motifs: patchSpec.motifs } : {}),
      ...(patchSpec.rhythm ? { rhythm: patchSpec.rhythm } : {}),
      ...(patchSpec.designLanguage ? { designLanguage: patchSpec.designLanguage } : {}),
      ...(patchSpec.tags ? { tags: patchSpec.tags } : {}),
      ...(patchSpec.avoid ? { avoid: patchSpec.avoid } : {}),
    }
    const updated = normalizePersonalTemplateRecord({
      ...current,
      name: nextName,
      revision: current.revision + 1,
      updatedAt: now(),
      extraction: {
        ...current.extraction,
        status: 'ready',
        error: undefined,
        ...(visionLimited ? { visionLimited: true } : {}),
        enhancedFromRevision: current.revision,
        enhancedFingerprint: current.source.fingerprint,
      },
      spec: nextSpec,
    })
    const dirReal = await assertDirNoSymlink(fs, templatesRoot(root), null)
    const pkgReal = await assertDirNoSymlink(fs, join(dirReal, id), dirReal)
    await writeRecordAtomic(fs, pkgReal, updated)
    return updated
  }, { fs })
}

export async function resolveTemplateForGeneration(root, {
  templateId,
  templateRevision = null,
} = {}, { fs: fsOpt = null } = {}) {
  if (!isPersonalXhsTemplateId(templateId)) {
    throw httpError(400, '无效的个人模板 ID。', { code: 'invalid_template_id' })
  }
  const fs = getFs(fsOpt)
  const record = await getPersonalTemplate(root, templateId, { fs })
  if (!record) {
    throw httpError(404, '所选个人模板已被删除或不存在，请重新选择模板。', { code: 'template_not_found' })
  }
  if (templateRevision != null && templateRevision !== '') {
    const expected = Number(templateRevision)
    if (!Number.isInteger(expected) || expected < 1) {
      throw httpError(400, '无效的模板修订号。', { code: 'invalid_template_revision' })
    }
    if (record.revision !== expected) {
      // 风格内容只在创建（rev 1）和后台提炼时变化；其后的修订差（改名）不影响生成
      const enhancedFrom = record.extraction.enhancedFromRevision
      const contentRevision = Number.isInteger(enhancedFrom) ? enhancedFrom + 1 : 1
      const metadataOnly = expected < record.revision && expected >= contentRevision
      const pureSameFingerprintUpgrade = (
        record.extraction.status === 'ready'
        && expected < record.revision
        && enhancedFrom === expected
        && record.extraction.enhancedFingerprint === record.source.fingerprint
      )
      if (!metadataOnly && !pureSameFingerprintUpgrade) {
        throw httpError(409, '所选个人模板已更新，请确认最新版本后再生成。', {
          code: 'template_revision_conflict',
          currentRevision: record.revision,
          template: toTemplateSummary(record),
        })
      }
      return { ...record, autoUpgraded: !metadataOnly }
    }
  }
  return { ...record, autoUpgraded: false }
}

export async function refreshPersonalTemplatePreviews(root, id, { fs: fsOpt = null } = {}) {
  if (!isPersonalXhsTemplateId(id)) throw httpError(400, '个人模板 ID 格式无效。')
  const fs = getFs(fsOpt)
  const record = await getPersonalTemplate(root, id, { fs })
  if (!record) return null
  const dirReal = await assertDirNoSymlink(fs, templatesRoot(root), null)
  const pkgReal = await assertDirNoSymlink(fs, join(dirReal, id), dirReal)
  const previews = renderTemplatePreviews(record.spec)
  for (const role of PREVIEW_ROLES) {
    const filePath = join(pkgReal, PREVIEW_FILES_BY_ROLE[role])
    if (previews[role]) {
      await fs.writeFile(filePath, previews[role], 'utf8')
    } else {
      await fs.rm(filePath, { force: true }).catch(() => {})
    }
  }
  return previews
}

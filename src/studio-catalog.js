// src/studio-catalog.js
// 画室资源层：四层读取（本地资源目录 → 本机缓存 → 内置资源 → 离线兜底）与官方资源包同步。
// 资源目录与缓存均为只读素材：不写入用户配置目录，不包含任何密钥。
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeJsonAtomic } from './fs-json.js'
import { isCustomInlineStyleId, listCustomInlineStyles, readCustomInlineStyle } from './custom-inline-styles.js'
import { readZipEntries } from './zip-reader.js'

// 随包内置的 handraw-style 元数据（references）与缩略图（thumbs），见 vendor/handraw-style。
export const STUDIO_BUILTIN_PACK_DIR = fileURLToPath(new URL('../vendor/handraw-style/', import.meta.url))

export const STUDIO_PACK_PREFIX = 'skills/handdraw-style-prompter/references'
export const STUDIO_PACK_SOURCES = [
  { id: 'github', base: `https://raw.githubusercontent.com/yang0/handraw-style/main/${STUDIO_PACK_PREFIX}`, images: 'https://raw.githubusercontent.com/yang0/handraw-style/main/images' },
  { id: 'gitee', base: `https://gitee.com/yang02010/handraw-style/raw/main/${STUDIO_PACK_PREFIX}`, images: 'https://gitee.com/yang02010/handraw-style/raw/main/images' },
]
export const STUDIO_PACK_IMAGE_RE = /^(?:individual\/(?:FA|FB|FC|FD|FE|FF|FG|FH|FI)\/|colors\/|tones\/|layouts\/[\w-]+\/)[\w-]+\.webp$/
export const STUDIO_PACK_MAX_IMAGE = 8 * 1024 * 1024
export const STUDIO_PACK_MAX_JSON = 16 * 1024 * 1024

const STYLE_ID_RE = /^(?:FA|FB|FC|FD|FE|FF|FG|FH|FI)-\d{3}$/
const LAYOUT_ID_RE = /^(?:SC|IG|SB|IP|EC|LG)-\d{3}$/
const COLOR_ID_RE = /^C-\d{2}$/
const TONE_ID_RE = /^T-\d{2}$/

const studioError = (message, status = 400) => Object.assign(new Error(message), { status })

function isInside(base, target) {
  const rel = relative(base, target)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

async function fileExists(file) {
  try { return (await stat(file)).isFile() } catch { return false }
}

async function dirExists(dir) {
  try { return (await stat(dir)).isDirectory() } catch { return false }
}

function parseJsonObject(text, label) {
  let value
  try { value = JSON.parse(text) } catch { throw studioError(`${label}解析失败。`, 500) }
  return value
}

function readJsonFileOrThrow(file, label) {
  return readFile(file, 'utf8').then(text => parseJsonObject(text, label), err => {
    if (err?.code === 'ENOENT') throw studioError(`${label}缺失。`, 500)
    throw err
  })
}

async function readOptionalJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')) } catch { return null }
}

/** 把图片路径解析到真实路径，并确保仍在资源图片目录内。 */
export async function resolvePackImagePath(imagesDir, imageRel) {
  if (!imagesDir || typeof imagesDir !== 'string') return null
  if (!STUDIO_PACK_IMAGE_RE.test(String(imageRel ?? ''))) throw studioError('不支持的图片路径。', 400)
  const base = await realpath(imagesDir).catch(() => null)
  if (!base) return null
  const target = join(base, ...String(imageRel).split('/'))
  const real = await realpath(target).catch(() => null)
  if (!real) return null
  if (!isInside(base, real)) throw studioError('不支持的图片路径。', 400)
  const st = await stat(real).catch(() => null)
  if (!st?.isFile()) return null
  return real
}

/** 解析本地资源目录：兼容 handraw-style 仓库根、references 目录本身、handraw-client builtin 目录与解压包。 */
async function resolveLocalPack(baseDir) {
  if (typeof baseDir !== 'string' || !baseDir.trim()) return null
  const baseReal = await realpath(baseDir).catch(() => null)
  if (!baseReal) return null
  if (!(await dirExists(baseReal))) return null
  const refCandidates = [
    join(baseReal, 'skills', 'handdraw-style-prompter', 'references'),
    join(baseReal, 'references'),
    baseReal,
  ]
  for (const refs of refCandidates) {
    if (!(await fileExists(join(refs, 'styles.json')))) continue
    const refsReal = await realpath(refs).catch(() => null)
    if (!refsReal) continue
    const imageCandidates = [
      join(refsReal, 'images'),
      join(refsReal, '..', 'images'),
      join(refsReal, '..', '..', '..', 'images'),
      join(baseReal, 'images'),
    ]
    let imagesDir = null
    for (const candidate of imageCandidates) {
      const real = await realpath(candidate).catch(() => null)
      if (real && (await dirExists(real))) { imagesDir = real; break }
    }
    return { kind: 'local', referencesDir: refsReal, imagesDir, version: '' }
  }
  return null
}

export function studioCacheRoot(root) {
  if (!root) return ''
  return join(root, 'image-studio', 'pack-cache')
}

async function resolveCachePack(root) {
  if (!root) return null
  const cacheRoot = studioCacheRoot(root)
  if (!(await dirExists(cacheRoot))) return null
  let version = ''
  const current = await readOptionalJson(join(cacheRoot, 'current.json'))
  if (current && typeof current.version === 'string') version = current.version
  if (!version) {
    const entries = await readdir(cacheRoot, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (await fileExists(join(cacheRoot, entry.name, 'references', 'styles.json'))) { version = entry.name; break }
    }
  }
  if (!version || version.includes('/') || version.includes('\\') || version.includes('..')) return null
  const dir = join(cacheRoot, version)
  const referencesDir = join(dir, 'references')
  if (!(await fileExists(join(referencesDir, 'styles.json')))) return null
  const imagesDir = join(dir, 'images')
  const manifest = await readOptionalJson(join(dir, 'manifest.json'))
  return {
    kind: 'cache', version, dir, referencesDir,
    imagesDir: (await dirExists(imagesDir)) ? imagesDir : null,
    manifest: manifest && typeof manifest === 'object' ? manifest : null,
  }
}

async function resolveBuiltinPack() {
  const referencesDir = join(STUDIO_BUILTIN_PACK_DIR, 'references')
  if (!(await fileExists(join(referencesDir, 'styles.json')))) return null
  const thumbsDir = join(STUDIO_BUILTIN_PACK_DIR, 'thumbs')
  return {
    kind: 'builtin',
    referencesDir,
    imagesDir: (await dirExists(thumbsDir)) ? thumbsDir : null,
    version: '',
  }
}

function builtinEnabled(env) {
  const flag = String(env?.HANDRAW_BUILTIN ?? process.env.HANDRAW_BUILTIN ?? '').trim().toLowerCase()
  return !(flag === '0' || flag === 'false' || flag === 'off')
}

/** 定位当前生效的资源包：本地目录优先，其次本机缓存，再次随包内置资源；都没有则离线。 */
export async function resolvePack({ root = '', settings = null, env = null, builtin = true } = {}) {
  const configured = String(env?.HANDRAW_PACK_DIR || settings?.studio?.packDir || '').trim()
  if (configured) {
    const local = await resolveLocalPack(configured)
    if (local) return { source: 'local', pack: local, configured }
  }
  const cached = await resolveCachePack(root)
  if (cached) return { source: 'cache', pack: cached, configured }
  if (builtin && builtinEnabled(env)) {
    const bundled = await resolveBuiltinPack()
    if (bundled) return { source: 'builtin', pack: bundled, configured }
  }
  return { source: 'offline', pack: null, configured }
}

export function normalizeAliasMap(raw) {
  const map = {}
  const put = (from, to) => {
    if (typeof from !== 'string' || typeof to !== 'string') return
    const a = from.trim().toUpperCase()
    const b = to.trim().toUpperCase()
    if (a && b) map[a] = b
  }
  if (Array.isArray(raw)) {
    for (const row of raw) {
      if (!row || typeof row !== 'object') continue
      put(row.alias ?? row.from ?? row.old ?? row.number ?? row.id, row.target ?? row.to ?? row.current ?? row.new ?? row.replacement ?? row.canonical)
    }
    return map
  }
  if (raw && typeof raw === 'object') {
    const nested = raw.aliases ?? raw.map ?? raw.styles ?? raw.rows
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) return normalizeAliasMap(nested)
    if (Array.isArray(nested)) return normalizeAliasMap(nested)
    for (const [key, value] of Object.entries(raw)) {
      if (key.startsWith('_') || key === '$schema' || key === 'version') continue
      if (typeof value === 'string') put(key, value)
      else if (value && typeof value === 'object') put(key, value.target ?? value.to ?? value.current ?? value.number ?? value.canonical)
    }
  }
  return map
}

export function canonicalStyleId(id, aliasMap = {}) {
  let current = String(id ?? '').trim().toUpperCase()
  for (let i = 0; i < 5; i++) {
    const next = aliasMap?.[current]
    if (!next || next === current) break
    current = next
  }
  return current
}

function ensureArray(value, label) {
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object') {
    for (const key of ['items', 'data', 'styles', 'layouts', 'colors', 'tones']) {
      if (Array.isArray(value[key])) return value[key]
    }
  }
  throw studioError(`${label}格式异常。`, 500)
}

function mapStyles(rows) {
  const styles = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') throw studioError('风格编号异常。', 500)
    const id = String(row.id ?? row.number ?? '').trim().toUpperCase()
    if (!STYLE_ID_RE.test(id)) throw studioError('风格编号异常。', 500)
    const image = `individual/${id.slice(0, 2)}/${id}.webp`
    styles.push({
      id, group: id.slice(0, 2), name: String(row.generation_name ?? row.name ?? id),
      author: String(row.reference ?? row.author ?? ''), prompt: String(row.traits ?? row.prompt ?? ''),
      image, thumb: image,
    })
  }
  return styles
}

function mapTones(rows) {
  const tones = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') throw studioError('影调编号异常。', 500)
    const id = String(row.id ?? '').trim().toUpperCase()
    if (!TONE_ID_RE.test(id)) throw studioError('影调编号异常。', 500)
    const image = `tones/${id}.webp`
    tones.push({
      id, group: String(row.category_zh ?? '影调'), name: String(row.name_zh ?? id),
      nameEn: String(row.name_en ?? row.name_zh ?? id),
      prompt: String(row.desc_zh ?? row.prompt ?? ''), promptEn: String(row.desc_en ?? row.desc_zh ?? row.prompt ?? ''),
      image, thumb: image,
    })
  }
  return tones
}

function mapColors(rows) {
  const colors = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') throw studioError('主题色编号异常。', 500)
    const id = String(row.id ?? '').trim().toUpperCase()
    if (!COLOR_ID_RE.test(id)) throw studioError('主题色编号异常。', 500)
    const image = `colors/${id}.webp`
    colors.push({
      id, group: String(row.category_zh ?? '主题色'), name: String(row.name_zh ?? id),
      nameEn: String(row.name_en ?? row.name_zh ?? id),
      prompt: String(row.prompt_zh ?? row.desc_zh ?? ''), promptEn: String(row.prompt_en ?? row.desc_en ?? row.prompt_zh ?? ''),
      image, thumb: image,
    })
  }
  return colors
}

async function mapLayouts(rows, referencesDir) {
  const layouts = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') throw studioError('图型编号异常。', 500)
    const id = String(row.id ?? '').trim().toUpperCase()
    if (!LAYOUT_ID_RE.test(id)) throw studioError('图型编号异常。', 500)
    const image = String(row.image ?? '').split('/images/')[1] ?? ''
    if (!/^layouts\/[\w-]+\/[\w-]+\.webp$/.test(image)) throw studioError('图型图片路径异常。', 500)
    let prompt = String(row.prompt_zh ?? row.prompt ?? '').trim()
    let promptEn = String(row.prompt_en ?? '').trim()
    if (!prompt || !promptEn) {
      const mdFile = join(referencesDir, 'layouts', `${id}.md`)
      const raw = await readFile(mdFile, 'utf8').catch(() => null)
      if (raw !== null) {
        const parts = raw.split('<!-- en -->')
        const mdZh = parts[0].replace('<!-- zh -->', '').trim()
        const mdEn = (parts[1] ?? '').trim()
        if (!prompt) prompt = mdZh
        if (!promptEn) promptEn = mdEn
      }
    }
    if (!prompt) throw studioError(`图型提示词为空：${id}`, 500)
    layouts.push({
      id, group: id.slice(0, 2), category: String(row.category ?? ''),
      name: String(row.name ?? id), nameEn: String(row.name_en ?? row.name ?? id),
      prompt, promptEn, image, thumb: image,
      keywords: Array.isArray(row.keywords) ? row.keywords.map(String) : [],
    })
  }
  return layouts
}

export function offlineCatalog() {
  return {
    ready: false, source: 'offline', version: '',
    styles: [], layouts: [], colors: [], tones: [],
    aliasMap: {}, modelCapabilities: null, attribution: null,
  }
}

async function readPackFromDir(pack) {
  const refs = pack.referencesDir
  const [stylesRaw, layoutsRaw, colorsRaw, tonesRaw] = await Promise.all([
    readJsonFileOrThrow(join(refs, 'styles.json'), '画风资源 styles.json'),
    readJsonFileOrThrow(join(refs, 'layouts.json'), '图型资源 layouts.json'),
    readJsonFileOrThrow(join(refs, 'colors.json'), '主题色资源 colors.json'),
    readJsonFileOrThrow(join(refs, 'tones.json'), '影调资源 tones.json'),
  ])
  const [styles, colors, tones, layouts, aliasRaw, caps, attribution, versionRaw] = await Promise.all([
    Promise.resolve(mapStyles(ensureArray(stylesRaw, 'styles.json'))),
    Promise.resolve(mapColors(ensureArray(colorsRaw, 'colors.json'))),
    Promise.resolve(mapTones(ensureArray(tonesRaw, 'tones.json'))),
    mapLayouts(ensureArray(layoutsRaw, 'layouts.json'), refs),
    readOptionalJson(join(refs, 'style_alias_map.json')),
    readOptionalJson(join(refs, 'model_capabilities.json')),
    readOptionalJson(join(refs, 'attribution.json')),
    readOptionalJson(join(refs, 'version.json')),
  ])
  const version = String(pack.version || versionRaw?.version || versionRaw?.tag || '')
  return {
    ready: true, source: pack.kind, version,
    styles, layouts, colors, tones,
    aliasMap: normalizeAliasMap(aliasRaw),
    modelCapabilities: caps && typeof caps === 'object' ? caps : null,
    attribution: attribution && typeof attribution === 'object' ? attribution : null,
  }
}

/** 读取全部画风资源。离线时返回 ready:false 的空目录。 */
export async function loadCatalog({ root = '', settings = null, env = null } = {}) {
  const located = await resolvePack({ root, settings, env })
  if (!located.pack) return offlineCatalog()
  const catalog = await readPackFromDir(located.pack)
  Object.defineProperty(catalog, '_pack', { value: located.pack, enumerable: false })
  return catalog
}

export function canonicalStyleInput(id, catalog) {
  const raw = String(id ?? '').trim()
  if (!raw) return ''
  return canonicalStyleId(raw, catalog?.aliasMap)
}

export function findStyleEntry(catalog, id) {
  const canonical = canonicalStyleInput(id, catalog)
  return catalog?.styles?.find(item => item.id === canonical) ?? null
}

export function findLayoutEntry(catalog, id) {
  return catalog?.layouts?.find(item => item.id === String(id ?? '').trim().toUpperCase()) ?? null
}

export function findColorEntry(catalog, id) {
  return catalog?.colors?.find(item => item.id === String(id ?? '').trim().toUpperCase()) ?? null
}

export function findToneEntry(catalog, id) {
  return catalog?.tones?.find(item => item.id === String(id ?? '').trim().toUpperCase()) ?? null
}

export async function resolveStudioStyle(root, catalog, styleId) {
  if (!styleId) return null
  const raw = String(styleId).trim()
  if (!raw) return null
  if (raw.startsWith('local:')) {
    const id = raw.slice(6)
    if (!isCustomInlineStyleId(id)) throw studioError(`未知的画风编号：${raw}`)
    const found = await readCustomInlineStyle(root, id).catch(() => null)
    if (!found) throw studioError(`未知的画风编号：${raw}`)
    return { id: raw, local: true, group: 'local', name: found.name || id, author: '', prompt: found.template || found.description || found.userRequirement || '', style: found }
  }
  const canonical = canonicalStyleInput(raw, catalog)
  if (!STYLE_ID_RE.test(canonical)) throw studioError(`未知的画风编号：${raw}`)
  const entry = catalog?.styles?.find(item => item.id === canonical)
  if (!entry) throw studioError(`未知的画风编号：${raw}`)
  return entry
}

export function resolveStudioLayout(catalog, id) {
  const s = String(id ?? '').trim().toUpperCase()
  if (!LAYOUT_ID_RE.test(s)) throw studioError(`未知的图型编号：${id}`)
  const entry = catalog?.layouts?.find(item => item.id === s)
  if (!entry) throw studioError(`未知的图型编号：${id}`)
  return entry
}

export function resolveStudioColor(catalog, id) {
  const s = String(id ?? '').trim().toUpperCase()
  if (!COLOR_ID_RE.test(s)) throw studioError(`未知的主题色编号：${id}`)
  const entry = catalog?.colors?.find(item => item.id === s)
  if (!entry) throw studioError(`未知的主题色编号：${id}`)
  return entry
}

export function resolveStudioTone(catalog, id) {
  const s = String(id ?? '').trim().toUpperCase()
  if (!TONE_ID_RE.test(s)) throw studioError(`未知的影调编号：${id}`)
  const entry = catalog?.tones?.find(item => item.id === s)
  if (!entry) throw studioError(`未知的影调编号：${id}`)
  return entry
}

export function packCounts(catalog) {
  return {
    styles: catalog?.styles?.length ?? 0,
    layouts: catalog?.layouts?.length ?? 0,
    colors: catalog?.colors?.length ?? 0,
    tones: catalog?.tones?.length ?? 0,
  }
}

/** 画室素材目录视图（含「我的画风」本地画风），供 UI / CLI 使用。 */
export async function studioCatalogView({ root = '', settings = null, env = null } = {}) {
  const catalog = await loadCatalog({ root, settings, env })
  let localStyles = []
  try {
    const res = await listCustomInlineStyles(root)
    localStyles = (res?.styles ?? []).map(style => ({
      id: `local:${style.id}`, group: 'local', local: true,
      name: style.name || style.id, author: '',
      prompt: style.description || style.userRequirement || '',
      image: `local:${style.id}`, thumb: `local:${style.id}`,
      hasReference: Boolean(style.hasStyleReference),
    }))
  } catch { localStyles = [] }
  return {
    ready: catalog.ready, source: catalog.source, version: catalog.version,
    guide: catalog.ready ? '' : '画风资源尚未就绪：可在设置里填写本地资源目录，或点击「同步官方资源」从 GitHub / Gitee 下载资源包。',
    counts: packCounts(catalog), attribution: catalog.attribution,
    styles: catalog.styles, layouts: catalog.layouts, colors: catalog.colors, tones: catalog.tones,
    localStyles,
  }
}

// ---------------------------------------------------------------------------
// 图片读取（本地 / 缓存直读 / 懒下载）
// ---------------------------------------------------------------------------

function normalizeImageEntry(catalog, kind, id) {
  if (kind === 'style') return findStyleEntry(catalog, id)
  if (kind === 'layout') return findLayoutEntry(catalog, id)
  if (kind === 'color') return findColorEntry(catalog, id)
  if (kind === 'tone') return findToneEntry(catalog, id)
  throw studioError('未知素材类别。')
}

function isWebpBuffer(buffer) {
  return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP'
}

async function readLimitedBody(res, limit) {
  if (!res?.ok) {
    await res?.body?.cancel?.().catch(() => {})
    throw studioError('资源文件下载失败。', 404)
  }
  if (!res.body) {
    if (typeof res.arrayBuffer === 'function') {
      const buffer = Buffer.from(await res.arrayBuffer())
      if (buffer.length > limit) throw studioError('资源文件超过大小限制。', 502)
      return buffer
    }
    if (res.buffer) {
      const buffer = Buffer.from(res.buffer)
      if (buffer.length > limit) throw studioError('资源文件超过大小限制。', 502)
      return buffer
    }
    throw studioError('资源文件下载失败。', 404)
  }
  if (Number(res.headers?.get?.('content-length')) > limit) {
    await res.body.cancel?.().catch(() => {})
    throw studioError('资源文件超过大小限制。', 502)
  }
  const chunks = []
  let size = 0
  for await (const chunk of res.body) {
    size += chunk.byteLength ?? chunk.length ?? 0
    if (size > limit) throw studioError('资源文件超过大小限制。', 502)
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  return Buffer.concat(chunks, size)
}

function sourceOrder(preferred) {
  if (!preferred) return STUDIO_PACK_SOURCES
  const first = STUDIO_PACK_SOURCES.find(item => item.id === preferred)
  return first ? [first, ...STUDIO_PACK_SOURCES.filter(item => item.id !== first.id)] : STUDIO_PACK_SOURCES
}

async function fetchPackImage(catalog, root, imageRel, { fetchImpl = fetch } = {}) {
  const pack = catalog._pack
  const cacheRoot = studioCacheRoot(root)
  if (!pack || !cacheRoot) throw studioError('资源图片不存在。', 404)
  const version = catalog.version || pack.version || 'default'
  const cacheDir = join(cacheRoot, version)
  const cacheFile = join(cacheDir, 'images', ...imageRel.split('/'))
  const cachedReal = await realpath(cacheFile).catch(() => null)
  if (cachedReal) {
    const base = await realpath(join(cacheDir, 'images')).catch(() => null)
    if (base && isInside(base, cachedReal)) {
      const buffer = await readFile(cachedReal)
      if (isWebpBuffer(buffer)) return { buffer, contentType: 'image/webp' }
    }
  }
  const preferred = pack.kind === 'cache' && typeof pack.manifest?.source === 'string' ? pack.manifest.source : null
  for (const source of sourceOrder(preferred)) {
    const url = `${source.images}/${imageRel.split('/').map(encodeURIComponent).join('/')}`
    let res
    try {
      res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000), headers: { 'user-agent': 'dsh-xiaoyue-write-flow-studio' } })
    } catch { continue }
    let buffer
    try { buffer = await readLimitedBody(res, STUDIO_PACK_MAX_IMAGE) } catch { continue }
    if (!isWebpBuffer(buffer)) continue
    await mkdir(dirname(cacheFile), { recursive: true, mode: 0o700 }).catch(() => {})
    await writeFile(cacheFile, buffer, { mode: 0o600 }).catch(() => {})
    const manifestFile = join(cacheDir, 'manifest.json')
    const manifest = (await readOptionalJson(manifestFile)) ?? pack.manifest ?? { version, source: source.id, files: {} }
    manifest.files = { ...(manifest.files ?? {}), [`images/${imageRel}`]: sha256(buffer) }
    await writeJsonAtomic(manifestFile, manifest).catch(() => {})
    return { buffer, contentType: 'image/webp' }
  }
  throw studioError('资源图片下载失败。', 404)
}

/** 读取资源图片（GET studio/pack-image）。kind=style 且 id 为 local:* 时读取自定义画风预览图。 */
export async function readPackImage(root, kind, id, { settings = null, env = null, fetchImpl = fetch } = {}) {
  if (!['style', 'layout', 'color', 'tone'].includes(kind)) throw studioError('未知素材类别。')
  if (kind === 'style' && String(id ?? '').startsWith('local:')) {
    const { readCustomInlineStylePreview } = await import('./custom-inline-styles.js')
    const styleId = String(id).slice(6)
    if (!isCustomInlineStyleId(styleId)) throw studioError('未知的画风编号。', 404)
    const preview = await readCustomInlineStylePreview(root, styleId).catch(() => null)
    if (!preview) throw studioError('这张画风没有预览图。', 404)
    return preview
  }
  const catalog = await loadCatalog({ root, settings, env })
  if (!catalog.ready) throw studioError('画风资源尚未就绪，请先同步或配置本地资源目录。', 404)
  const entry = normalizeImageEntry(catalog, kind, id)
  if (!entry) throw studioError('未知的资源编号。', 404)
  if (!STUDIO_PACK_IMAGE_RE.test(entry.image)) throw studioError('不支持的图片路径。')
  const pack = catalog._pack
  if (pack.kind === 'local') {
    const file = await resolvePackImagePath(pack.imagesDir, entry.image)
    if (!file) throw studioError('资源图片不存在。', 404)
    return { buffer: await readFile(file), contentType: 'image/webp' }
  }
  if (pack.imagesDir) {
    const file = await resolvePackImagePath(pack.imagesDir, entry.image)
    if (file) {
      const buffer = await readFile(file).catch(() => null)
      if (buffer && isWebpBuffer(buffer)) return { buffer, contentType: 'image/webp' }
    }
  }
  return fetchPackImage(catalog, root, entry.image, { fetchImpl })
}

// ---------------------------------------------------------------------------
// 资源包同步
// ---------------------------------------------------------------------------

function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

function safeVersionName(raw) {
  const text = String(raw ?? '').trim()
  const cleaned = text.replace(/[^A-Za-z0-9._-]/g, '-').replace(/\.{2,}/g, '.').slice(0, 64)
  return cleaned || 'main'
}

async function mapPool(items, limit, worker) {
  const results = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++
      if (index >= items.length) return
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(workers)
  return results
}

async function fetchPackText(fetchImpl, url, maxBytes = STUDIO_PACK_MAX_JSON) {
  let res
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(30_000), headers: { 'user-agent': 'dsh-xiaoyue-write-flow-studio' } })
  } catch {
    throw studioError(`无法连接资源地址：${url}`, 502)
  }
  if (!res?.ok) {
    await res?.body?.cancel?.().catch(() => {})
    throw studioError(`资源文件下载失败：${url}`, 502)
  }
  let buffer
  if (typeof res.text === 'function') {
    const text = await res.text()
    buffer = Buffer.from(String(text), 'utf8')
  } else {
    buffer = await readLimitedBody(res, maxBytes)
  }
  if (buffer.length > maxBytes) throw studioError('资源文件超过大小限制。', 502)
  return buffer.toString('utf8')
}

async function syncFromSource(source, root, { force = false } = {}) {
  const fetchImpl = source.fetchImpl
  const refsBase = source.base
  const files = new Map()
  let versionRaw = null
  try {
    versionRaw = JSON.parse(await fetchPackText(fetchImpl, `${refsBase}/version.json`))
  } catch { versionRaw = null }
  const version = safeVersionName(versionRaw?.version ?? versionRaw?.tag ?? versionRaw?.updated_at ?? 'main')
  const cacheRoot = studioCacheRoot(root)
  const versionDir = join(cacheRoot, version)
  const manifestFile = join(versionDir, 'manifest.json')
  if (!force) {
    const existing = await readOptionalJson(manifestFile)
    if (existing && existing.version === version && (await fileExists(join(versionDir, 'references', 'styles.json')))) {
      return { ...existing, cached: true }
    }
  }
  const coreNames = ['styles.json', 'layouts.json', 'colors.json', 'tones.json']
  const optionalNames = ['model_capabilities.json', 'style_alias_map.json', 'attribution.json']
  const [core, optional] = await Promise.all([
    Promise.all(coreNames.map(async name => [name, await fetchPackText(fetchImpl, `${refsBase}/${name}`)])),
    Promise.all(optionalNames.map(async name => {
      try { return [name, await fetchPackText(fetchImpl, `${refsBase}/${name}`)] } catch { return null }
    })),
  ])
  const coreMap = Object.fromEntries(core)
  for (const [name, text] of core) files.set(`references/${name}`, text)
  for (const item of optional) if (item) files.set(`references/${item[0]}`, item[1])
  let layoutsRaw
  try { layoutsRaw = JSON.parse(coreMap['layouts.json']) } catch { throw studioError('资源文件 layouts.json 解析失败。', 502) }
  const layoutRows = ensureArray(layoutsRaw, 'layouts.json')
  const layoutIds = []
  for (const row of layoutRows) {
    const id = String(row?.id ?? '').trim().toUpperCase()
    if (!LAYOUT_ID_RE.test(id)) throw studioError('图型编号异常。', 502)
    layoutIds.push(id)
  }
  const mdTexts = await mapPool(layoutIds, 8, async id => [id, await fetchPackText(fetchImpl, `${refsBase}/layouts/${id}.md`, 1024 * 1024)])
  for (const [id, text] of mdTexts) files.set(`references/layouts/${id}.md`, text)
  if (!files.has('references/version.json')) files.set('references/version.json', JSON.stringify({ version }))
  // 全部下载成功后才落盘，失败时不会留下半截资源包。
  const referencesDir = join(versionDir, 'references')
  await mkdir(join(referencesDir, 'layouts'), { recursive: true, mode: 0o700 })
  const manifestFiles = {}
  for (const [rel, text] of files) {
    const target = join(versionDir, ...rel.split('/'))
    await mkdir(dirname(target), { recursive: true, mode: 0o700 })
    await writeFile(target, text, { mode: 0o600 })
    manifestFiles[rel] = sha256(Buffer.from(text))
  }
  const manifest = { version, source: source.id, syncedAt: new Date().toISOString(), files: manifestFiles }
  await writeJsonAtomic(manifestFile, manifest)
  await writeJsonAtomic(join(cacheRoot, 'current.json'), { version })
  let counts
  try {
    counts = {
      styles: ensureArray(JSON.parse(coreMap['styles.json']), 'styles.json').length,
      layouts: layoutRows.length,
      colors: ensureArray(JSON.parse(coreMap['colors.json']), 'colors.json').length,
      tones: ensureArray(JSON.parse(coreMap['tones.json']), 'tones.json').length,
    }
  } catch { counts = { styles: 0, layouts: layoutRows.length, colors: 0, tones: 0 } }
  return { version, source: source.id, syncedAt: manifest.syncedAt, files: Object.keys(manifestFiles).length, counts }
}

/** 同步官方资源包到本机缓存，GitHub 失败自动回退 Gitee 镜像。 */
export async function syncPack({ root, source = 'auto', force = false, fetchImpl = fetch } = {}) {
  if (!['auto', 'github', 'gitee'].includes(source)) throw studioError('不支持的同步来源。', 400)
  if (!root) throw studioError('缺少存储目录。', 500)
  const order = source === 'auto' ? STUDIO_PACK_SOURCES : STUDIO_PACK_SOURCES.filter(item => item.id === source)
  for (const item of order) {
    try {
      return await syncFromSource({ ...item, fetchImpl }, root, { force })
    } catch { /* 尝试下一个镜像 */ }
  }
  throw studioError('画风资源同步失败：GitHub 与 Gitee 镜像都不可用，请检查网络或改为配置本地资源目录（studio.packDir / HANDRAW_PACK_DIR）。', 502)
}

function listPackZipFiles(entries) {
  const names = [...entries.keys()]
  const stylesEntry = names.find(name => name === 'references/styles.json' || name.endsWith('/references/styles.json'))
  if (!stylesEntry) throw studioError('资源包里缺少 references/styles.json。', 400)
  const prefix = stylesEntry.slice(0, stylesEntry.length - 'references/styles.json'.length)
  const files = new Map()
  for (const [name, data] of entries) {
    if (!name.startsWith(prefix)) continue
    const rel = name.slice(prefix.length).replace(/^\//, '')
    if (rel.startsWith('__MACOSX/')) continue
    if (!(rel.startsWith('references/') || rel.startsWith('images/'))) continue
    files.set(rel, data)
  }
  return files
}

function packZipCounts(files) {
  const counts = {}
  for (const [key, name] of [['styles', 'styles.json'], ['layouts', 'layouts.json'], ['colors', 'colors.json'], ['tones', 'tones.json']]) {
    const data = files.get(`references/${name}`)
    if (!data) throw studioError(`资源包里缺少 references/${name}。`, 400)
    let parsed
    try { parsed = JSON.parse(Buffer.from(data).toString('utf8')) } catch { throw studioError(`资源包里的 ${name} 解析失败。`, 400) }
    try { counts[key] = ensureArray(parsed, name).length } catch { throw studioError(`资源包里的 ${name} 解析失败。`, 400) }
  }
  return counts
}

/** 导入用户下载的 handraw-style 资源包 zip：校验后写入本机缓存，并设为当前生效资源包。 */
export async function importPackZip({ root, buffer } = {}) {
  if (!root) throw studioError('缺少存储目录。', 500)
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer ?? [])
  if (!bytes.length) throw studioError('资源包文件为空。', 400)
  let entries
  try {
    entries = await readZipEntries(bytes, { maxEntries: 5000, maxFileBytes: STUDIO_PACK_MAX_IMAGE, maxTotalBytes: 300 * 1024 * 1024 })
  } catch (err) {
    throw studioError(err?.message || 'ZIP 文件损坏或无效。', 400)
  }
  const files = listPackZipFiles(entries)
  const counts = packZipCounts(files)
  for (const rel of [...files.keys()]) {
    if (rel.startsWith('images/') && !rel.toLowerCase().endsWith('.webp')) files.delete(rel)
  }
  const versionRaw = await (async () => {
    const data = files.get('references/version.json')
    if (!data) return null
    try { return JSON.parse(Buffer.from(data).toString('utf8')) } catch { return null }
  })()
  const version = safeVersionName(versionRaw?.version ?? versionRaw?.tag ?? 'zip')
  const cacheRoot = studioCacheRoot(root)
  const versionDir = join(cacheRoot, version)
  await rm(versionDir, { recursive: true, force: true }).catch(() => {})
  const manifestFiles = {}
  for (const [rel, data] of files) {
    const target = join(versionDir, ...rel.split('/'))
    await mkdir(dirname(target), { recursive: true, mode: 0o700 })
    await writeFile(target, data, { mode: 0o600 })
    manifestFiles[rel] = sha256(Buffer.from(data))
  }
  const manifest = { version, source: 'zip', syncedAt: new Date().toISOString(), files: manifestFiles }
  await writeJsonAtomic(join(versionDir, 'manifest.json'), manifest)
  await writeJsonAtomic(join(cacheRoot, 'current.json'), { version })
  return { version, source: 'zip', syncedAt: manifest.syncedAt, files: Object.keys(manifestFiles).length, counts }
}

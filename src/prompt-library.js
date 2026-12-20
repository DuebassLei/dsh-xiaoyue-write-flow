import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { readJsonSafe, writeFileAtomicReplace, writeJsonAtomic } from './fs-json.js'
import { withFileLock } from './store.js'
import { parseStudioImageDataUrl } from './studio-store.js'

const MAX_ITEMS = 500
const MAX_CATEGORIES = 100
const DEFAULT_CATEGORY = '未分类'
const DEFAULT_CATEGORIES = [DEFAULT_CATEGORY, '公众号封面', '文章配图', '手绘插画', '知识图解', '漫图分镜', '海报设计', '摄影写实', '通用提示词']
const TYPES = new Set(['full', 'template', 'fragment'])
const SOURCES = new Set(['generated', 'upload', 'history'])

const clean = (value, max) => String(value ?? '').trim().slice(0, max)
const now = () => new Date().toISOString()

export function studioPromptsFile(root) {
  return join(root, 'image-studio', 'prompts.json')
}

function normalizeVariables(value) {
  if (!Array.isArray(value)) return []
  return value.slice(0, 100).map(item => ({
    name: clean(item?.name, 100),
    exampleValue: clean(item?.exampleValue, 1000),
    defaultValue: clean(item?.defaultValue, 1000),
    required: item?.required === true,
  })).filter(item => item.name)
}

function normalizeTags(value) {
  return Array.isArray(value) ? [...new Set(value.map(item => clean(item, 40)).filter(Boolean))].slice(0, 30) : []
}

function normalizeItem(raw, existing = null) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const base = existing ?? {}
  const id = base.id || randomUUID()
  const source = SOURCES.has(input.exampleSource) ? input.exampleSource : (SOURCES.has(base.exampleSource) ? base.exampleSource : 'generated')
  return {
    id,
    name: clean(input.name !== undefined ? input.name : base.name, 120),
    category: clean(input.category !== undefined ? input.category : base.category, 80) || DEFAULT_CATEGORY,
    tags: input.tags !== undefined ? normalizeTags(input.tags) : (base.tags ?? []),
    type: TYPES.has(input.type) ? input.type : (TYPES.has(base.type) ? base.type : 'full'),
    content: clean(input.content !== undefined ? input.content : base.content, 100000),
    variables: input.variables !== undefined ? normalizeVariables(input.variables) : (base.variables ?? []),
    notes: clean(input.notes !== undefined ? input.notes : base.notes, 5000),
    model: clean(input.model !== undefined ? input.model : base.model, 200),
    ratio: clean(input.ratio !== undefined ? input.ratio : base.ratio, 40),
    quality: clean(input.quality !== undefined ? input.quality : base.quality, 80),
    thumbDataUrl: clean(input.thumbDataUrl !== undefined ? input.thumbDataUrl : base.thumbDataUrl, 200000),
    exampleSource: source,
    snapshot: clean(input.snapshot !== undefined ? input.snapshot : base.snapshot, 200000),
    favorite: base.favorite ?? (input.favorite === true),
    usageCount: base.usageCount ?? 0,
    createdAt: base.createdAt || now(),
    updatedAt: now(),
    ...(base.exampleFile ? { exampleFile: base.exampleFile } : {}),
  }
}

async function readStore(root) {
  const result = await readJsonSafe(studioPromptsFile(root))
  if (result.status === 'corrupt') throw new Error('提示词库数据异常，请检查本地备份。')
  const value = result?.value
  return {
    items: Array.isArray(value?.items) ? value.items : [],
    categories: Array.isArray(value?.categories) ? value.categories.filter(item => typeof item === 'string') : DEFAULT_CATEGORIES,
  }
}

function ensureCategories(categories, items) {
  const result = [...new Set(categories.map(item => clean(item, 80)).filter(Boolean))]
  if (!result.includes(DEFAULT_CATEGORY)) result.push(DEFAULT_CATEGORY)
  for (const item of items) if (item.category && !result.includes(item.category)) result.push(item.category)
  if (result.length > MAX_CATEGORIES) throw Object.assign(new Error('提示词分类已达上限。'), { status: 400 })
  return result
}

async function writeStore(root, store) {
  await mkdir(join(root, 'image-studio'), { recursive: true })
  await writeJsonAtomic(studioPromptsFile(root), { version: 1, items: store.items, categories: ensureCategories(store.categories, store.items) })
}

function publicItem(item, includeExample = false) {
  const result = { ...item }
  delete result.exampleFile
  if (!includeExample) delete result.exampleDataUrl
  return result
}

export async function listStudioPrompts(root) {
  const store = await readStore(root)
  return {
    items: store.items.slice().sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))).map(item => publicItem(item)),
    categories: ensureCategories(store.categories, store.items),
  }
}

export async function getStudioPrompt(root, id) {
  const store = await readStore(root)
  const item = store.items.find(entry => entry.id === id)
  if (!item) throw Object.assign(new Error('找不到这个提示词。'), { status: 404 })
  const result = publicItem(item, true)
  if (item.exampleFile) {
    try {
      const buffer = await readFile(join(root, 'image-studio', item.exampleFile.file))
      result.exampleDataUrl = `data:${item.exampleFile.mimeType};base64,${buffer.toString('base64')}`
    } catch { result.exampleDataUrl = '' }
  }
  return result
}

function locked(operation) {
  return (root, ...args) => withFileLock(`${studioPromptsFile(root)}.lock`, () => operation(root, ...args))
}

export const saveStudioPrompt = locked(save)
export const deleteStudioPrompt = locked(remove)
export const useStudioPrompt = locked(recordUse)
export const favoriteStudioPrompt = locked(toggleFavorite)
export const updateStudioPromptCategory = locked(changeCategory)

async function save(root, raw) {
  const store = await readStore(root)
  const existing = raw?.id ? store.items.find(item => item.id === raw.id) : null
  if (raw?.id && !existing) throw Object.assign(new Error('该提示词已不存在，请另存为副本。'), { status: 404 })
  if (raw?.type !== undefined && !TYPES.has(raw.type)) throw Object.assign(new Error('请选择有效的提示词类型。'), { status: 400 })
  if (raw?.content?.length > 100000 || raw?.thumbDataUrl?.length > 200000) throw Object.assign(new Error('正文或缩略图过大。'), { status: 400 })
  const item = normalizeItem(raw, existing)
  if (item.thumbDataUrl) parseStudioImageDataUrl(item.thumbDataUrl)
  if (!item.name || !item.content) throw Object.assign(new Error('提示词名称和内容不能为空。'), { status: 400 })
  if (!existing && store.items.length >= MAX_ITEMS) throw Object.assign(new Error(`提示词库最多保存 ${MAX_ITEMS} 条。`), { status: 400 })
  const dataUrl = typeof raw?.exampleDataUrl === 'string' ? raw.exampleDataUrl.trim() : ''
  if (dataUrl) {
    const parsed = parseStudioImageDataUrl(dataUrl)
    const ext = parsed.mimeType === 'image/jpeg' ? 'jpg' : parsed.mimeType.split('/')[1]
    const file = `prompts/${randomUUID()}.${ext}`
    await writeFileAtomicReplace(join(root, 'image-studio', file), parsed.buffer)
    item.exampleFile = { file, mimeType: parsed.mimeType }
  } else if (raw?.exampleDataUrl === '') {
    delete item.exampleFile
    item.thumbDataUrl = ''
    item.snapshot = ''
  }
  const next = existing ? store.items.map(entry => entry.id === existing.id ? item : entry) : [item, ...store.items]
  store.items = next
  try { await writeStore(root, store) }
  catch (err) {
    if (dataUrl) await rm(join(root, 'image-studio', item.exampleFile.file), { force: true })
    throw err
  }
  if (existing?.exampleFile && existing.exampleFile !== item.exampleFile) {
    await rm(join(root, 'image-studio', existing.exampleFile.file), { force: true })
  }
  return getStudioPrompt(root, item.id)
}

async function remove(root, id) {
  const store = await readStore(root)
  const item = store.items.find(entry => entry.id === id)
  if (!item) throw Object.assign(new Error('找不到这个提示词。'), { status: 404 })
  store.items = store.items.filter(entry => entry.id !== id)
  await writeStore(root, store)
  if (item.exampleFile?.file) await rm(join(root, 'image-studio', item.exampleFile.file), { force: true })
}

async function recordUse(root, id) {
  const store = await readStore(root)
  const item = store.items.find(entry => entry.id === id)
  if (!item) throw Object.assign(new Error('找不到这个提示词。'), { status: 404 })
  item.usageCount = (Number.isFinite(item.usageCount) ? item.usageCount : 0) + 1
  item.updatedAt = now()
  await writeStore(root, store)
  return publicItem(item)
}

async function toggleFavorite(root, id) {
  const store = await readStore(root)
  const item = store.items.find(entry => entry.id === id)
  if (!item) throw Object.assign(new Error('找不到这个提示词。'), { status: 404 })
  item.favorite = !item.favorite
  item.updatedAt = now()
  await writeStore(root, store)
  return publicItem(item)
}

async function changeCategory(root, action, name, newName) {
  const store = await readStore(root)
  const categories = ensureCategories(store.categories, store.items)
  const source = clean(name, 80)
  const target = clean(newName, 80)
  if (!['add', 'rename', 'delete', 'up', 'down'].includes(action)) throw Object.assign(new Error('分类操作不正确。'), { status: 400 })
  if (action === 'add') {
    if (!target && !source) throw Object.assign(new Error('分类名称不能为空。'), { status: 400 })
    const value = target || source
    if (!categories.includes(value)) categories.push(value)
  } else {
    const index = categories.indexOf(source)
    if (index < 0) throw Object.assign(new Error('找不到这个分类。'), { status: 404 })
    if (action === 'rename') {
      if (source === DEFAULT_CATEGORY) throw Object.assign(new Error('不能重命名未分类。'), { status: 400 })
      if (!target) throw Object.assign(new Error('新分类名称不能为空。'), { status: 400 })
      if (target !== source && categories.includes(target)) throw Object.assign(new Error('分类名称已存在。'), { status: 400 })
      categories[index] = target
      for (const item of store.items) if (item.category === source) item.category = target
    } else if (action === 'delete') {
      if (source === DEFAULT_CATEGORY) throw Object.assign(new Error('不能删除未分类。'), { status: 400 })
      categories.splice(index, 1)
      for (const item of store.items) if (item.category === source) item.category = DEFAULT_CATEGORY
    } else {
      const next = action === 'up' ? index - 1 : index + 1
      if (next >= 0 && next < categories.length) [categories[index], categories[next]] = [categories[next], categories[index]]
    }
  }
  store.categories = ensureCategories(categories, store.items)
  await writeStore(root, store)
  return { categories: store.categories }
}

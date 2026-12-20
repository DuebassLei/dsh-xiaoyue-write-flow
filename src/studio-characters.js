import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readJsonSafe, writeJsonAtomic } from './fs-json.js'
import { parseStudioImageDataUrl } from './studio-store.js'

const MAX_CHARACTERS = 100
const MAX_TEXT = 1000
const MAX_REFERENCES = 6
const MAX_VERSIONS = 5
const REFERENCE_TYPES = new Set(['front', 'side', 'back', 'expression', 'pose', 'outfit', 'turnaround', 'standard'])

const clean = (value, max = MAX_TEXT) => String(value ?? '').trim().slice(0, max)

export function studioCharactersFile(root) {
  return join(root, 'image-studio', 'characters.json')
}

function safeStoredFile(file) {
  const value = clean(file, 200).replaceAll('\\', '/')
  return /^characters\/[A-Za-z0-9_-]+\.(png|jpg|jpeg|webp)$/i.test(value) ? value : ''
}

function normalizeMedia(raw) {
  if (!raw || typeof raw !== 'object') return null
  const file = safeStoredFile(raw.file)
  return file && /^image\/(png|jpeg|webp)$/.test(raw.mimeType) ? { file, mimeType: raw.mimeType } : null
}

function normalizeCharacter(raw, id = randomUUID(), media = {}) {
  return {
    id: clean(raw?.id || id, 80),
    name: clean(raw?.name, 60),
    identity: clean(raw?.identity, 120),
    description: clean(raw?.description, 400),
    outfit: clean(raw?.outfit, 300),
    palette: clean(raw?.palette, 120),
    personality: clean(raw?.personality, 500),
    notes: clean(raw?.notes, 300),
    role: ['protagonist', 'supporting', 'background'].includes(raw?.role) ? raw.role : 'supporting',
    tags: Array.isArray(raw?.tags) ? [...new Set(raw.tags.map(tag => clean(tag, 24)).filter(Boolean))].slice(0, 12) : [],
    category: clean(raw?.category, 40) || '未分类',
    locks: {
      appearance: raw?.locks?.appearance !== false,
      outfit: raw?.locks?.outfit !== false,
      palette: raw?.locks?.palette !== false,
      personality: raw?.locks?.personality === true,
    },
    relations: Array.isArray(raw?.relations) ? raw.relations.slice(0, 20).map(item => ({ targetId: clean(item?.targetId, 80), label: clean(item?.label, 80) })).filter(item => item.targetId && item.label) : [],
    references: media.references ?? [],
    versions: media.versions ?? [],
    image: media.image ?? null,
    createdAt: raw?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

async function readCharacters(root) {
  const result = await readJsonSafe(studioCharactersFile(root))
  return result?.value && Array.isArray(result.value.characters) ? result.value.characters : []
}

async function writeStoredImage(root, dataUrl, slot) {
  const parsed = parseStudioImageDataUrl(dataUrl)
  const ext = parsed.mimeType === 'image/jpeg' ? 'jpg' : parsed.mimeType.split('/')[1].replace(/[^a-z0-9]/gi, '') || 'bin'
  const file = `characters/${slot}-${randomUUID()}.${ext}`
  const dir = join(root, 'image-studio', 'characters')
  const target = join(root, 'image-studio', file)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const temp = `${target}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, parsed.buffer, { mode: 0o600, flag: 'wx' })
    await rename(temp, target)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
  return { file, mimeType: parsed.mimeType }
}

function mediaFromExisting(character) {
  return {
    image: normalizeMedia(character?.image),
    references: Array.isArray(character?.references) ? character.references.map(item => ({
      type: REFERENCE_TYPES.has(item?.type) ? item.type : 'standard', label: clean(item?.label, 80), ...normalizeMedia(item),
    })).filter(item => item.file) : [],
    versions: Array.isArray(character?.versions) ? character.versions.map(item => ({ ...normalizeMedia(item), at: item?.at || new Date().toISOString() })).filter(item => item.file).slice(-MAX_VERSIONS) : [],
  }
}

export async function listStudioCharacters(root) {
  const characters = await readCharacters(root)
  return characters.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
}

// 同一工作区的读改写串行执行，避免两次保存互相覆盖或提前清理图片。
const writes = new Map()
function serializeWrite(root, action) {
  const current = (writes.get(root) ?? Promise.resolve()).then(action, action)
  writes.set(root, current)
  return current.finally(() => { if (writes.get(root) === current) writes.delete(root) })
}

export function saveStudioCharacter(root, raw) {
  return serializeWrite(root, () => saveCharacter(root, raw))
}

async function saveCharacter(root, raw) {
  const characters = await readCharacters(root)
  const existing = raw?.id ? characters.find(item => item.id === raw.id) : null
  const media = mediaFromExisting(existing)
  const character = normalizeCharacter(existing ? { ...existing, ...raw, locks: raw?.locks ?? existing.locks, relations: raw?.relations ?? existing.relations } : raw, existing?.id || randomUUID(), media)
  if (!character.name || !character.description) throw Object.assign(new Error('角色名称和稳定特征不能为空。'), { status: 400 })

  if (!existing && characters.length >= MAX_CHARACTERS) throw Object.assign(new Error(`角色库最多保存 ${MAX_CHARACTERS} 个角色。`), { status: 400 })
  if (raw.references !== undefined && (!Array.isArray(raw.references) || raw.references.length > MAX_REFERENCES)) throw Object.assign(new Error('最多上传 6 张角色参考图。'), { status: 400 })
  const created = []
  const storeImage = async (url, previous, slot) => {
    if (previous && await characterImageDataUrl(root, previous) === url) return normalizeMedia(previous)
    const image = await writeStoredImage(root, url, slot)
    created.push(image)
    return image
  }
  try {
    if (raw.refDataUrl !== undefined) {
      character.image = raw.refDataUrl === '' ? null : await storeImage(raw.refDataUrl, media.image, 'standard')
      if (media.image && media.image.file !== character.image?.file) {
        character.versions = [...media.versions, { ...media.image, at: new Date().toISOString() }].slice(-MAX_VERSIONS)
      }
    }
    if (raw.references) {
      character.references = []
      for (const [index, item] of raw.references.entries()) {
        const type = REFERENCE_TYPES.has(item?.type) ? item.type : 'standard'
        const stored = await storeImage(item?.refDataUrl, media.references[index], 'reference')
        character.references.push({ type, label: clean(item.label, 80), ...stored })
      }
    }
    const next = existing ? characters.map(item => item.id === existing.id ? character : item) : [character, ...characters]
    await mkdir(join(root, 'image-studio'), { recursive: true, mode: 0o700 })
    await writeJsonAtomic(studioCharactersFile(root), { version: 2, characters: next })
  } catch (err) {
    await removeUnusedImages(root, created)
    throw err
  }
  await removeUnusedImages(root, imagesOf(media), imagesOf(character))
  return character
}

function plainCharacter(character) {
  return Object.fromEntries(Object.entries(character).filter(([key]) => !['image', 'references', 'versions'].includes(key)))
}

export async function exportStudioCharacters(root) {
  const characters = await readCharacters(root)
  return { version: 2, exportedAt: new Date().toISOString(), characters: characters.map(plainCharacter) }
}

// 先为整组角色分配正式 ID，再一次写入，避免部分保存或留下候选 ID。
export function saveStoryCast(root, selected) {
  return serializeWrite(root, async () => {
    const invalid = message => Object.assign(new Error(message), { status: 400 })
    if (!Array.isArray(selected) || !selected.length || selected.length > 3) throw invalid('请选择 1–3 位角色。')
    const current = await readCharacters(root)
    const chosen = new Map()
    const additions = []
    const names = new Set()
    for (const item of selected) {
      const key = clean(item?.key, 80)
      if (!key || chosen.has(key)) throw invalid('候选角色编号无效。')
      let entry
      if (item.libraryId) {
        entry = current.find(c => c.id === item.libraryId)
        if (!entry) throw invalid('复用的角色已不存在，请重新选择。')
      } else {
        entry = normalizeCharacter({ ...item, id: randomUUID(), createdAt: undefined, relations: [] })
        if (!entry.name || !entry.description) throw invalid('请补全角色名称和稳定特征。')
        additions.push(entry)
      }
      if (names.has(entry.name)) throw invalid('所选角色重名，请修改后再试。')
      names.add(entry.name)
      chosen.set(key, entry)
    }
    if (current.length + additions.length > MAX_CHARACTERS) throw invalid('角色库容量不足，最多保存 100 个角色。')
    const cast = [...chosen.values()].map(entry => ({ ...entry, relations: [...(entry.relations ?? [])] }))
    for (const [i, item] of selected.entries()) {
      if (!Array.isArray(item.relations)) continue
      for (const link of item.relations.slice(0, 20)) {
        const target = chosen.get(link?.targetId)
        const label = clean(link?.label, 80)
        if (!target || target.id === cast[i].id || !label) continue
        const relation = { targetId: target.id, label }
        const at = cast[i].relations.findIndex(r => r.targetId === target.id)
        if (at >= 0) cast[i].relations[at] = relation
        else cast[i].relations.unshift(relation)
      }
      const added = additions.find(c => c.id === cast[i].id)
      if (added) added.relations = cast[i].relations
    }
    if (additions.length) {
      await mkdir(join(root, 'image-studio'), { recursive: true, mode: 0o700 })
      await writeJsonAtomic(studioCharactersFile(root), { version: 2, characters: [...additions, ...current] })
    }
    return cast
  })
}

export function importStudioCharacters(root, payload) {
  return serializeWrite(root, () => mergeCharacters(root, payload))
}

async function mergeCharacters(root, payload) {
  const incoming = Array.isArray(payload?.characters) ? payload.characters : []
  if (!incoming.length) throw Object.assign(new Error('导入文件中没有角色。'), { status: 400 })
  const current = await readCharacters(root)
  const byId = new Map(current.map(item => [item.id, item]))
  for (const raw of incoming.slice(0, MAX_CHARACTERS)) {
    const existing = byId.get(raw?.id)
    const character = normalizeCharacter(raw, raw?.id || randomUUID(), mediaFromExisting(existing))
    if (character.name && character.description) byId.set(character.id, character)
  }
  const characters = [...byId.values()].slice(0, MAX_CHARACTERS)
  await mkdir(join(root, 'image-studio'), { recursive: true, mode: 0o700 })
  await writeJsonAtomic(studioCharactersFile(root), { version: 2, characters })
  return characters
}

function imagesOf({ image, references, versions }) {
  return [image, ...references, ...versions].filter(Boolean)
}

async function removeUnusedImages(root, images, keep = []) {
  const retained = new Set(keep.map(image => image.file))
  for (const { file } of images) {
    if (!retained.has(file)) await unlink(join(root, 'image-studio', file)).catch(() => {})
  }
}

export function deleteStudioCharacter(root, id) {
  return serializeWrite(root, () => removeCharacter(root, id))
}

async function removeCharacter(root, id) {
  const characters = await readCharacters(root)
  const next = characters.filter(item => item.id !== id)
  if (next.length === characters.length) throw Object.assign(new Error('找不到这个角色。'), { status: 404 })
  await writeJsonAtomic(studioCharactersFile(root), { version: 2, characters: next })
  await removeUnusedImages(root, imagesOf(mediaFromExisting(characters.find(item => item.id === id))))
}

export async function readCharacterImage(root, character) {
  const media = normalizeMedia(character?.image || character)
  if (!media) return null
  return { mimeType: media.mimeType, buffer: await readFile(join(root, 'image-studio', media.file)) }
}

export async function characterImageDataUrl(root, character) {
  const image = await readCharacterImage(root, character)
  return image ? `data:${image.mimeType};base64,${image.buffer.toString('base64')}` : ''
}

export async function characterDetail(root, id) {
  const character = (await readCharacters(root)).find(item => item.id === id)
  if (!character) throw Object.assign(new Error('找不到这个角色。'), { status: 404 })
  const detail = plainCharacter(character)
  detail.refDataUrl = await characterImageDataUrl(root, character)
  detail.references = await Promise.all((character.references ?? []).map(async item => ({
    type: item.type, label: item.label, refDataUrl: await characterImageDataUrl(root, { image: item }),
  })))
  detail.versions = await Promise.all((character.versions ?? []).map(async item => ({
    at: item.at, refDataUrl: await characterImageDataUrl(root, { image: item }),
  })))
  return detail
}


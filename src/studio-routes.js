// src/studio-routes.js
// /dsh-xiaoyue-write-flow/studio/* 接口。host.js 在 route() 开头分流到这里。
import { readSettings } from './settings.js'
import { importPackZip, loadCatalog, readPackImage, studioCatalogView, syncPack } from './studio-catalog.js'
import { MAX_STUDIO_ITEMS, normalizeStudioRecipe, studioOptionsView, studioTrim } from './studio-options.js'
import {
  buildStudioItem, buildStudioJob, deleteStudioJob, listStudioJobs, parseStudioImageDataUrl, readStudioItemImage, readStudioJob,
  readStudioVersionImage, removeStudioItemHistory, removeStudioItemImage, saveStudioJob, writeStudioRefImage,
} from './studio-store.js'
import {
  cancelStudioJob, continueStudioJob, retryStudioJob, startStudioJob,
} from './studio-runner.js'
import { buildSeriesOutline, parseStudioCsv, planComic, planSeries, replanComicPage } from './studio-planner.js'
import { applyStudioItem } from './studio-apply.js'
import { editStudioItem } from './studio-edit.js'
import { stitchStudioJob } from './studio-stitch.js'
import { generatePromptPreview, promptHistory } from './prompt-preview.js'
import { inferPromptFromImage } from './prompt-infer.js'
import { characterDetail, characterImageDataUrl, deleteStudioCharacter, exportStudioCharacters, importStudioCharacters, listStudioCharacters, readCharacterImage, saveStoryCast, saveStudioCharacter } from './studio-characters.js'
import { extractStoryCast, generateCharacterAsset } from './studio-character-ai.js'
import { checkConsistency } from './studio-consistency.js'
import { deleteScene, listScenes, saveScene, sceneDetail, snapshotScene } from './studio-scenes.js'
import { comicCharacterNotes } from './studio-prompt.js'
import {
  deleteStudioPrompt, favoriteStudioPrompt, getStudioPrompt, listStudioPrompts,
  saveStudioPrompt, updateStudioPromptCategory, useStudioPrompt,
} from './prompt-library.js'
import { createZip } from './zip.js'

export function isStudioPath(path) {
  return path === 'studio' || path.startsWith('studio/')
}

const httpError = (message, status = 400) => Object.assign(new Error(message), { status })

function jobPreview(item) {
  if (!item || item.status !== 'succeeded' || !item.file || !item.id) return null
  return {
    itemId: item.id,
    index: Number.isInteger(item.index) ? item.index : 0,
    title: typeof item.title === 'string' ? item.title : '',
    prompt: typeof item.prompt === 'string' ? item.prompt : '',
    updatedAt: item.updatedAt || item.attempts || item.createdAt || '',
  }
}

function jobSummary(job) {
  const items = Array.isArray(job.items) ? job.items : []
  const previews = items.map(jobPreview).filter(Boolean).slice(0, 6)
  return {
    id: job.id, mode: job.mode, title: job.title, status: job.status, stage: job.stage,
    ...(job.recipe?.comic?.book ? { book: true } : {}),
    summary: job.summary, createdAt: job.createdAt, updatedAt: job.updatedAt,
    anchorItemId: job.anchorItemId ?? null, sampleOnly: job.sampleOnly === true,
    previews,
  }
}

export function limitStudioHistory(jobs, limit = 30) {
  const counts = new Map()
  return jobs.filter(job => {
    const mode = job.mode === 'comic' && job.recipe?.comic?.book ? 'book' : job.mode
    const count = counts.get(mode) || 0
    counts.set(mode, count + 1)
    return count < limit
  })
}

function sanitizeRefsForExport(input) {
  if (!Array.isArray(input)) return []
  return input
    .filter((r) => r && typeof r === 'object')
    .map((r) => {
      const out = {}
      if (typeof r.role === 'string' && r.role) out.role = r.role
      if (typeof r.assetId === 'string' && r.assetId) out.assetId = r.assetId
      if (typeof r.url === 'string' && /^https?:\/\//i.test(r.url)) out.url = r.url
      return out
    })
    .filter((r) => r.role || r.assetId || r.url)
}

const SECRET_KEYS = new Set(['apikey', 'api_key', 'key', 'token', 'secret', 'password', 'authorization', 'baseurl', 'base_url'])

function sanitizeForExport(value) {
  if (Array.isArray(value)) return value.map(sanitizeForExport)
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [k, v] of Object.entries(value)) {
    const lower = k.toLowerCase()
    if (SECRET_KEYS.has(lower)) continue
    if (k === 'refs') { out.refs = sanitizeRefsForExport(v); continue }
    if (k === 'path' || k === 'extraRefs' || k === 'refDataUrl') continue
    out[k] = sanitizeForExport(v)
  }
  return out
}

async function buildStudioZip(root, job, itemId = null, options = {}) {
  const files = []
  const items = []
  const sourceItems = itemId
    ? (job.items ?? []).filter((it) => it.id === itemId)
    : (job.items ?? [])
  if (itemId && !sourceItems.length) throw httpError('找不到这张图片。', 404)
  for (const it of sourceItems) {
    const meta = {
      index: it.index, title: it.title, theme: it.theme, text: it.text, layout: it.layout,
      ratio: it.ratio, mode: it.mode, extra: it.extra, status: it.status,
      prompt: it.prompt ?? '', width: it.width ?? null, height: it.height ?? null,
    }
    if (it.layoutVariant !== undefined) meta.layoutVariant = it.layoutVariant
    if (it.narration !== undefined) meta.narration = it.narration === true
    if (it.bubble !== undefined) meta.bubble = it.bubble === true
    if (Array.isArray(it.characterIds)) meta.characterIds = it.characterIds
    if (it.sceneId) meta.sceneId = it.sceneId
    if (it.spread) meta.spread = true
    if (it.status === 'succeeded' && it.file) {
      try {
        const img = await readStudioItemImage(root, job.id, it.id, job)
        const name = `images/${String(it.index + 1).padStart(2, '0')}-${it.id}.${img.ext || 'png'}`
        files.push({ name, data: img.buffer })
        meta.image = name
      } catch { /* 图片缺失时仍导出其余内容 */ }
    }
    items.push(meta)
  }
  if (options?.stitch === true && !itemId) {
    try {
      const stitched = await stitchStudioJob(root, job)
      files.push({ name: 'long.png', data: stitched.buffer })
    } catch { /* 没有成功图片或尺寸超限时不附带长图 */ }
  }
  const doc = {
    v: 1,
    id: job.id, title: job.title, mode: job.mode, topic: job.topic,
    seriesOutline: job.seriesOutline ?? '',
    status: job.status, createdAt: job.createdAt, updatedAt: job.updatedAt,
    recipe: sanitizeForExport(job.recipe ?? {}),
    items,
  }
  return createZip([
    { name: 'job.json', data: Buffer.from(JSON.stringify(doc, null, 2), 'utf8') },
    ...files,
  ], { mtime: job.updatedAt || job.createdAt || new Date() })
}

export function exportStudioRecipe(job) {
  return {
    v: 1,
    title: job.title,
    mode: job.mode,
    topic: job.topic,
    seriesOutline: job.seriesOutline ?? '',
    recipe: sanitizeForExport(job.recipe ?? {}),
    items: (job.items ?? []).map((it) => {
      const item = {
        title: it.title, theme: it.theme, text: it.text, layout: it.layout,
        ratio: it.ratio, mode: it.mode, extra: it.extra,
        ...(Array.isArray(it.characterIds) ? { characterIds: it.characterIds } : {}),
        ...(it.sceneId ? { sceneId: it.sceneId } : {}),
        ...(typeof it.spread === 'boolean' ? { spread: it.spread } : {}),
        refs: sanitizeRefsForExport(it.refs),
      }
      if (it.layoutVariant !== undefined) item.layoutVariant = it.layoutVariant
      return item
    }),
  }
}

const EDITABLE_ITEM_KEYS = ['title', 'theme', 'text', 'layout', 'layoutVariant', 'ratio', 'mode', 'extra', 'refs', 'characterIds', 'sceneId', 'spread']

function characterSummary({ image, references, versions, ...fields }) {
  return { ...fields, hasImage: Boolean(image), refCount: references?.length ?? 0, versionCount: versions?.length ?? 0 }
}

function itemFieldsChanged(a, b) {
  return EDITABLE_ITEM_KEYS.some((key) => JSON.stringify(a[key] ?? null) !== JSON.stringify(b[key] ?? null))
}

function mergeExistingItem(existing, raw, recipe) {
  const merged = buildStudioItem({ ...existing, ...raw, id: existing.id }, existing.index, recipe)
  if (merged.layout === 'SC-021' && (raw.layoutVariant === undefined || raw.layoutVariant === null || raw.layoutVariant === '')) {
    const prev = Number(existing.layoutVariant)
    if (Number.isInteger(prev) && prev >= 1 && prev <= 7) merged.layoutVariant = prev
  }
  merged.status = existing.status
  merged.attempts = existing.attempts ?? 0
  merged.error = existing.error ?? ''
  merged.prompt = existing.prompt ?? ''
  merged.file = existing.file ?? null
  merged.format = existing.format ?? null
  merged.assetId = existing.assetId ?? null
  merged.width = existing.width ?? null
  merged.height = existing.height ?? null
  merged.durationMs = existing.durationMs ?? null
  merged.parentItemId = existing.parentItemId ?? null
  if (existing.narration !== undefined) merged.narration = existing.narration
  if (existing.bubble !== undefined) merged.bubble = existing.bubble
  if (Array.isArray(existing.history) && existing.history.length) merged.history = existing.history
  return merged
}

/** 创建任务时复制角色图片，后续重试不受角色库改动影响。 */
async function persistCharacterRefData(root, job, rawRecipe) {
  const refs = job.recipe?.comic?.characterRefs ?? []
  const rawList = rawRecipe?.comic?.characterRefs ?? []
  const library = refs.some(c => c.libraryId) ? await listStudioCharacters(root) : []
  const copy = async data => {
    if (typeof data !== 'string' || !/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(data)) throw httpError('角色参考图仅支持 PNG、JPEG 或 WebP 图片。')
    const { buffer, mimeType } = parseStudioImageDataUrl(data.replace(/^data:image\/jpg;/i, 'data:image/jpeg;'))
    return (await writeStudioRefImage(root, job.id, buffer, mimeType)).assetId
  }
  for (const [index, ref] of refs.entries()) {
    const raw = ref.characterId ? rawList.find(c => (c?.characterId || c?.id || c?.key || c?.libraryId) === ref.characterId) : rawList[index]
    if (ref.useReferences === false || raw?.useReferences === false) {
      delete ref.assetId
      delete ref.extraRefs
      continue
    }
    const entry = library.find(c => c.id === ref.libraryId)
    if (ref.libraryId && !entry && !ref.assetId) throw httpError(`角色「${ref.name}」已失效，请重新绑定。`, 409)
    const standard = raw?.refDataUrl || (!ref.assetId && entry && !raw?.omitStandard ? await characterImageDataUrl(root, entry) : '')
    if (standard) ref.assetId = await copy(standard)
    if (!entry?.references?.length || ref.extraRefs?.length) continue
    ref.extraRefs = []
    for (const image of entry.references) {
      const data = await characterImageDataUrl(root, { ...entry, image })
      if (data && data !== standard) ref.extraRefs.push({ type: image.type, assetId: await copy(data) })
    }
  }
}

async function planningScenes(root, ids) {
  if (!Array.isArray(ids) || !ids.length) return []
  const selected = new Set(ids.slice(0, MAX_STUDIO_ITEMS))
  return (await listScenes(root)).filter(scene => selected.has(scene.id))
}

async function bindScenes(root, job, items) {
  const snapshots = new Map(job.items.filter(item => item.scene).map(item => [item.scene.id, item.scene]))
  for (const item of items) {
    if (!item.sceneId) continue
    if (!snapshots.has(item.sceneId)) snapshots.set(item.sceneId, await snapshotScene(root, job.id, item.sceneId))
    item.scene = snapshots.get(item.sceneId)
  }
}

async function handleStudio(deps, req, res, path, url, helpers) {
  if (req.method === 'POST' && path === 'studio/prompts/infer') {
    const { imageDataUrl, mode } = await helpers.readJson(req, 18 * 1024 * 1024) ?? {}
    const prompt = await inferPromptFromImage({ ctx: deps.ctx, imageDataUrl, mode })
    return helpers.json(res, 200, { prompt, mode })
  }
  const { store } = deps
  const root = store.root
  const env = deps.env ?? null
  const fetchImpl = deps.fetchImpl
  if (req.method === 'GET' && path === 'studio/prompts/history') {
    const jobId = url.searchParams.get('job')
    if (!jobId) return helpers.json(res, 200, await promptHistory(root))
    const itemId = url.searchParams.get('item')
    const job = await readStudioJob(root, jobId)
    const { mimeType, buffer } = await readStudioItemImage(root, jobId, itemId, job)
    const entry = job.items.find(item => item.id === itemId)
    const { provider, model, ratio, resolution } = job.recipe || {}
    return helpers.json(res, 200, {
      exampleDataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
      exampleSource: 'history', content: entry.prompt, ratio: entry.ratio || ratio,
      model: provider && model ? `${provider}:${model}` : model, quality: resolution,
    })
  }
  if (req.method === 'POST' && path === 'studio/prompts/generate') {
    const body = await helpers.readJson(req, 128 * 1024)
    return helpers.json(res, 200, await generatePromptPreview(root, body, fetchImpl, env))
  }
  const runnerOpts = () => ({
    root, fetchImpl, ownerId: deps.ownerId ?? null, hostLabel: deps.hostLabel || 'dsh', env,
  })

  if (req.method === 'GET') {
    if (path === 'studio/prompts') return helpers.json(res, 200, await listStudioPrompts(root))
    if (path === 'studio/prompts/detail') {
      return helpers.json(res, 200, { item: await getStudioPrompt(root, String(url.searchParams.get('id') ?? '')) })
    }
    if (path === 'studio/state') {
      const settings = await readSettings(root)
      const view = await studioCatalogView({ root, settings, env })
      const catalog = await loadCatalog({ root, settings, env })
      const [jobs, characters, scenes] = await Promise.all([listStudioJobs(root), listStudioCharacters(root), listScenes(root)])
      return helpers.json(res, 200, {
        options: studioOptionsView({ settings, catalog }),
        pack: view,
        characters: characters.map(characterSummary), scenes,
        jobs: limitStudioHistory(jobs).map(jobSummary),
        running: jobs.filter((j) => j.status === 'running' || j.status === 'queued'),
      })
    }
    if (path === 'studio/character/image') {
      const entry = (await listStudioCharacters(root)).find(c => c.id === url.searchParams.get('id'))
      const image = await readCharacterImage(root, entry)
      if (!image) throw httpError('标准形象不存在。', 404)
      res.setHeader('content-type', image.mimeType)
      res.setHeader('cache-control', 'private, no-cache')
      res.setHeader('x-content-type-options', 'nosniff')
      return res.end(image.buffer)
    }
    if (path === 'studio/character/detail') {
      return helpers.json(res, 200, { character: await characterDetail(root, url.searchParams.get('id')) })
    }
    if (path === 'studio/character/result') {
      const job = await readStudioJob(root, url.searchParams.get('job'))
      const item = job.items.find(entry => entry.id === url.searchParams.get('item'))
      const version = url.searchParams.get('version')
      if (!item || (version && !item.history?.some(entry => entry.versionId === version))) throw httpError('找不到所选图片。', 404)
      const image = version ? await readStudioVersionImage(root, job.id, version) : await readStudioItemImage(root, job.id, item.id, job)
      return helpers.json(res, 200, { refDataUrl: `data:${image.mimeType};base64,${image.buffer.toString('base64')}` })
    }
    if (path === 'studio/characters/export') {
      return helpers.json(res, 200, await exportStudioCharacters(root))
    }
    if (path === 'studio/catalog') {
      const settings = await readSettings(root)
      const view = await studioCatalogView({ root, settings, env })
      const kind = (url.searchParams.get('kind') ?? 'all').toLowerCase()
      if (kind === 'all' || kind === '') return helpers.json(res, 200, view)
      if (!['style', 'layout', 'color', 'tone'].includes(kind)) return helpers.json(res, 400, { error: '未知素材类别。' })
      const listKey = kind === 'style' ? 'styles' : `${kind}s`
      const filtered = {
        ready: view.ready, source: view.source, version: view.version, guide: view.guide,
        counts: view.counts, attribution: view.attribution, kind,
        [listKey]: view[listKey] ?? [],
      }
      if (kind === 'style') filtered.localStyles = view.localStyles ?? []
      return helpers.json(res, 200, filtered)
    }
    if (path === 'studio/pack-image') {
      const kind = String(url.searchParams.get('kind') ?? '').toLowerCase()
      const id = String(url.searchParams.get('id') ?? '')
      if (!['style', 'layout', 'color', 'tone'].includes(kind)) return helpers.json(res, 400, { error: '未知素材类别。' })
      if (!/^(?:local:)?[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id)) return helpers.json(res, 400, { error: '资源编号不正确。' })
      const settings = await readSettings(root)
      const img = await readPackImage(root, kind, id, { settings, env, fetchImpl })
      res.setHeader('content-type', img.contentType || 'image/webp')
      res.setHeader('cache-control', 'private, max-age=86400')
      res.setHeader('x-content-type-options', 'nosniff')
      return res.end(img.buffer)
    }
    if (path === 'studio/job') {
      const job = await readStudioJob(root, String(url.searchParams.get('id') ?? ''))
      return helpers.json(res, 200, { job })
    }
    if (path === 'studio/zip') {
      const job = await readStudioJob(root, String(url.searchParams.get('id') ?? ''))
      const rawItem = String(url.searchParams.get('item') ?? '').trim()
      if (rawItem && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(rawItem)) {
        return helpers.json(res, 400, { error: '图片编号不正确。' })
      }
      const itemId = rawItem || null
      const withStitch = !itemId && ['1', 'true'].includes(String(url.searchParams.get('stitch') ?? '').toLowerCase())
      const zip = await buildStudioZip(root, job, itemId, { stitch: withStitch })
      const suffix = itemId ? `-${itemId.slice(0, 8)}` : ''
      res.statusCode = 200
      res.setHeader('content-type', 'application/zip')
      res.setHeader('content-disposition', `attachment; filename="studio-${String(job.id).slice(0, 8)}${suffix}.zip"`)
      res.setHeader('cache-control', 'no-store')
      res.setHeader('x-content-type-options', 'nosniff')
      return res.end(zip)
    }
    if (path === 'studio/stitch') {
      const job = await readStudioJob(root, String(url.searchParams.get('id') ?? ''))
      const result = await stitchStudioJob(root, job)
      res.statusCode = 200
      res.setHeader('content-type', 'image/png')
      res.setHeader('content-disposition', `attachment; filename="${result.filename}"`)
      res.setHeader('cache-control', 'no-store')
      res.setHeader('x-content-type-options', 'nosniff')
      return res.end(result.buffer)
    }
    if (path === 'studio/image') {
      const jobId = String(url.searchParams.get('job') ?? '')
      const itemId = String(url.searchParams.get('item') ?? '')
      const version = String(url.searchParams.get('version') ?? '').trim()
      if (version) {
        const img = await readStudioVersionImage(root, jobId, version)
        res.setHeader('content-type', img.mimeType || 'image/png')
        res.setHeader('cache-control', 'private, max-age=31536000, immutable')
        res.setHeader('x-content-type-options', 'nosniff')
        return res.end(img.buffer)
      }
      const img = await readStudioItemImage(root, jobId, itemId)
      res.setHeader('content-type', img.mimeType || 'image/png')
      res.setHeader('cache-control', 'private, max-age=31536000, immutable')
      res.setHeader('x-content-type-options', 'nosniff')
      return res.end(img.buffer)
    }
    return helpers.json(res, 404, { error: '没有这个接口' })
  }

  if (req.method !== 'POST') return helpers.json(res, 405, { error: '不支持的请求方法' })

  if (path === 'studio/import-pack') {
    const buffer = await helpers.readBuffer(req, 300 * 1024 * 1024)
    if (!buffer?.length) throw httpError('资源包文件为空。', 400)
    const result = await importPackZip({ root, buffer })
    return helpers.json(res, 200, result)
  }

  const limitMB = path === 'studio/character/save' ? 225
    : ['studio/create', 'studio/update'].includes(path) ? 97
      : ['studio/prompts/save', 'studio/character/generate', 'studio/scene/save'].includes(path) ? 34 : 12
  const body = await helpers.readJson(req, limitMB * 1024 * 1024)

  if (path === 'studio/prompts/save') {
    return helpers.json(res, 200, { item: await saveStudioPrompt(root, body) })
  }
  if (path === 'studio/prompts/delete') {
    await deleteStudioPrompt(root, String(body?.id ?? ''))
    return helpers.json(res, 200, { ok: true })
  }
  if (path === 'studio/prompts/use') {
    return helpers.json(res, 200, { item: await useStudioPrompt(root, String(body?.id ?? '')) })
  }
  if (path === 'studio/prompts/favorite') {
    return helpers.json(res, 200, { item: await favoriteStudioPrompt(root, String(body?.id ?? '')) })
  }
  if (path === 'studio/prompts/categories') {
    return helpers.json(res, 200, await updateStudioPromptCategory(root, body?.action, body?.name, body?.newName))
  }

  if (path === 'studio/consistency') return helpers.json(res, 200, await checkConsistency(deps, body))
  if (path === 'studio/scene/detail') return helpers.json(res, 200, { scene: await sceneDetail(root, body?.id) })
  if (path === 'studio/scene/save' || path === 'studio/scene/delete') {
    if (path === 'studio/scene/save') await saveScene(root, body)
    else await deleteScene(root, body?.id)
    return helpers.json(res, 200, { scenes: await listScenes(root) })
  }
  if (path === 'studio/character/extract') {
    return helpers.json(res, 200, { characters: await extractStoryCast(deps.ctx, body?.source) })
  }
  if (path === 'studio/character/confirm') {
    const cast = await saveStoryCast(root, body?.characters)
    return helpers.json(res, 200, { cast: cast.map(characterSummary), characters: (await listStudioCharacters(root)).map(characterSummary) })
  }
  if (path === 'studio/character/generate') {
    return helpers.json(res, 200, await generateCharacterAsset(deps, body))
  }
  if (path === 'studio/character/save') {
    const saved = await saveStudioCharacter(root, body)
    return helpers.json(res, 200, { character: characterSummary(saved) })
  }

  if (path === 'studio/character/delete') {
    await deleteStudioCharacter(root, String(body?.id ?? ''))
    return helpers.json(res, 200, { ok: true })
  }

  if (path === 'studio/character/import') {
    const characters = await importStudioCharacters(root, body)
    return helpers.json(res, 200, { characters: characters.map(characterSummary) })
  }

  if (path === 'studio/sync-pack') {
    const source = body?.source === undefined ? 'auto' : String(body.source)
    if (!['auto', 'github', 'gitee'].includes(source)) throw httpError('资源包来源不正确。', 400)
    const result = await syncPack({ root, source, force: body?.force === true, fetchImpl })
    return helpers.json(res, 200, result)
  }

  if (path === 'studio/plan') {
    const rawMode = typeof body?.mode === 'string' ? body.mode.trim().toLowerCase() : ''
    if (rawMode && rawMode !== 'series' && rawMode !== 'comic') throw httpError('规划模式只能是 series 或 comic。', 400)
    const mode = rawMode === 'comic' ? 'comic' : 'series'
    const settings = await readSettings(root)
    const catalog = await loadCatalog({ root, settings, env })
    const recipe = await normalizeStudioRecipe(body?.recipe ?? {}, { root, catalog, settings })
    const layoutMode = typeof body?.layoutMode === 'string' && body.layoutMode.trim() ? body.layoutMode.trim().toLowerCase() : 'ai'
    const fixedLayout = body?.fixedLayout ?? ''
    const runtime = { ctx: deps.ctx ?? null }
    if (mode === 'series') {
      const result = await planSeries({
        topic: body?.topic ?? '', count: body?.count, layoutMode, fixedLayout,
        layoutRequirement: body?.layoutRequirement ?? '', recipe, catalog,
      }, runtime)
      return helpers.json(res, 200, result)
    }
    const characterNotes = comicCharacterNotes(recipe.comic?.characterRefs ?? [])
    const result = await planComic({
      source: body?.source ?? body?.topic ?? '', count: body?.count ?? body?.pages, layoutMode,
      fixedLayout, recipe, characterNotes, catalog, scenes: await planningScenes(root, body.sceneIds),
    }, runtime)
    return helpers.json(res, 200, result)
  }

  if (path === 'studio/replan-page') {
    const settings = await readSettings(root)
    const catalog = await loadCatalog({ root, settings, env })
    const layoutMode = typeof body?.layoutMode === 'string' && body.layoutMode.trim() ? body.layoutMode.trim().toLowerCase() : 'ai'
    const fixedLayout = body?.fixedLayout ?? ''
    const runtime = { ctx: deps.ctx ?? null }
    const jobId = typeof body?.id === 'string' && body.id.trim() ? body.id.trim() : ''
    if (jobId) {
      const job = await readStudioJob(root, jobId)
      const itemId = typeof body?.itemId === 'string' ? body.itemId.trim() : ''
      const item = job.items.find((it) => it.id === itemId)
      if (!item) throw httpError('找不到这一页。', 404)
      if (item.status === 'running') throw httpError('正在生成的条目不能修改。', 409)
      const recipe = await normalizeStudioRecipe(body?.recipe ?? job.recipe ?? {}, { root, catalog, settings, base: job.recipe })
      const characterRefs = Array.isArray(recipe.comic?.characterRefs) && recipe.comic.characterRefs.length
        ? recipe.comic.characterRefs
        : (job.recipe?.comic?.characterRefs ?? [])
      const characterNotes = comicCharacterNotes(characterRefs, item.characterIds)
      const result = await replanComicPage({
        source: job.topic || body?.source || '', pages: job.items, pageIndex: item.index,
        outline: job.seriesOutline || body?.outline || '', layoutMode, fixedLayout, recipe,
        characterNotes, catalog, scenes: item.scene ? [item.scene] : [],
      }, runtime)
      if (Array.isArray(result.page.characterIds)) item.characterIds = result.page.characterIds
      item.title = result.page.title
      item.theme = result.page.theme
      item.text = result.page.text
      item.layout = result.page.layout
      if (item.layout === 'SC-021') {
        const variantRaw = Number(body?.layoutVariant ?? item.layoutVariant ?? job.recipe?.layoutVariant)
        item.layoutVariant = Number.isInteger(variantRaw) && variantRaw >= 1 && variantRaw <= 7 ? variantRaw : 1
      } else {
        delete item.layoutVariant
      }
      item.status = 'pending'
      item.error = ''
      item.prompt = ''
      job.updatedAt = new Date().toISOString()
      await saveStudioJob(root, job)
      return helpers.json(res, 200, { job, page: result.page, source: result.source, pageIndex: item.index })
    }
    const pages = Array.isArray(body?.pages) ? body.pages : null
    if (body?.pages !== undefined && !pages) throw httpError('分镜页格式不正确。', 400)
    if (pages && pages.length > MAX_STUDIO_ITEMS) throw httpError(`画室最多支持 ${MAX_STUDIO_ITEMS} 张。`, 400)
    const recipe = await normalizeStudioRecipe(body?.recipe ?? {}, { root, catalog, settings })
    const characterNotes = comicCharacterNotes(recipe.comic?.characterRefs ?? [], pages?.[body.pageIndex]?.characterIds)
    const result = await replanComicPage({
      source: body?.source ?? body?.topic ?? '', pages: pages ?? undefined, pageIndex: body?.pageIndex,
      outline: body?.outline ?? body?.seriesOutline ?? '', layoutMode, fixedLayout, recipe,
      characterNotes, catalog, scenes: await planningScenes(root, [pages?.[body.pageIndex]?.sceneId].filter(Boolean)),
    }, runtime)
    return helpers.json(res, 200, result)
  }

  if (path === 'studio/csv') {
    if (typeof body?.csv !== 'string') throw httpError('CSV 内容不能为空。', 400)
    const settings = await readSettings(root)
    const catalog = await loadCatalog({ root, settings, env })
    const result = parseStudioCsv(body.csv, { catalog })
    return helpers.json(res, 200, result)
  }

  if (path === 'studio/create') {
    const mode = ['single', 'series', 'comic', 'edit'].includes(body?.mode) ? body.mode : 'single'
    const settings = await readSettings(root)
    const catalog = await loadCatalog({ root, settings, env })
    const recipe = await normalizeStudioRecipe(body?.recipe ?? {}, { root, catalog, settings })
    let rawItems = Array.isArray(body?.items) ? body.items : []
    if (mode === 'single' || mode === 'edit') {
      if (rawItems.length > 1) throw httpError('单张模式只支持 1 张。', 400)
      if (!rawItems.length) {
        rawItems = [{ title: body?.title || '', theme: body?.topic || '', text: body?.text ?? body?.brief ?? '', ...(mode === 'edit' && body?.refs ? { refs: body.refs } : {}) }]
      }
    } else if (mode === 'series') {
      if (!rawItems.length) throw httpError('请先规划分镜或填写分镜内容。', 400)
      if (rawItems.length > MAX_STUDIO_ITEMS) throw httpError(`画室最多支持 ${MAX_STUDIO_ITEMS} 张。`, 400)
    } else if (mode === 'comic') {
      if (!rawItems.length) throw httpError('请先规划分镜或填写分镜内容。', 400)
      if (rawItems.length < 2) throw httpError('漫图至少需要 2 页。', 400)
      if (rawItems.length > MAX_STUDIO_ITEMS) throw httpError(`画室最多支持 ${MAX_STUDIO_ITEMS} 张。`, 400)
    }
    const outlineIn = mode === 'comic'
      ? (body?.seriesOutline ?? body?.outline ?? '')
      : (body?.seriesOutline ?? '')
    const job = buildStudioJob({
      mode, title: body?.title ?? '', topic: body?.topic ?? '', seriesOutline: outlineIn,
      recipe, items: rawItems, articleId: body?.articleId ?? null,
      ownerId: deps.ownerId ?? null, host: deps.hostLabel ?? 'dsh',
    })
    const page = body?.page && typeof body.page === 'object' ? body.page : {}
    job.sampleOnly = page.sampleOnly === true
    job.anchorIndex = Number.isInteger(page.anchorIndex) && page.anchorIndex >= 0 && page.anchorIndex < job.items.length ? page.anchorIndex : 0
    if (mode === 'series' && !job.seriesOutline) {
      job.seriesOutline = buildSeriesOutline({ topic: job.topic || job.title || '', cards: job.items, max: 420 })
    }
    try {
      if (mode === 'comic') {
        await bindScenes(root, job, job.items)
        await persistCharacterRefData(root, job, body?.recipe ?? {})
      }
      await saveStudioJob(root, job)
    } catch (error) {
      await deleteStudioJob(root, job.id).catch(() => {})
      throw error
    }
    return helpers.json(res, 200, { job })
  }

  if (path === 'studio/start') {
    const job = await startStudioJob({ ...runnerOpts(), jobId: String(body?.id ?? ''), sampleOnly: body?.sampleOnly === true })
    return helpers.json(res, 200, { job })
  }

  if (path === 'studio/update') {
    const job = await readStudioJob(root, String(body?.id ?? ''))
    if (body?.recipe !== undefined) {
      const settings = await readSettings(root)
      const catalog = await loadCatalog({ root, settings, env })
      const previous = job.recipe.comic?.characterRefs
      job.recipe = await normalizeStudioRecipe(body.recipe, { root, catalog, settings, base: job.recipe })
      if (job.mode === 'comic') {
        if (body.recipe?.comic?.characterRefs === undefined && previous) job.recipe.comic.characterRefs = previous
        else await persistCharacterRefData(root, job, body.recipe)
      }
    }
    if (body?.title !== undefined) job.title = studioTrim(body.title, 120) || job.title
    if (body?.topic !== undefined) job.topic = studioTrim(body.topic, job.mode === 'comic' ? 8000 : 4000)
    if (body?.seriesOutline !== undefined) job.seriesOutline = studioTrim(body.seriesOutline, 4000)
    if (body?.items !== undefined) {
      if (!Array.isArray(body.items)) throw httpError('画室条目格式不正确。', 400)
      if (!body.items.length) throw httpError('画室任务至少需要 1 张。', 400)
      if (job.mode === 'comic' && body.items.length < 2) throw httpError('漫图至少需要 2 页。', 400)
      if (body.items.length > MAX_STUDIO_ITEMS) throw httpError(`画室最多支持 ${MAX_STUDIO_ITEMS} 张。`, 400)
      const byId = new Map(job.items.map((it) => [it.id, it]))
      const seen = new Set()
      const nextItems = []
      for (let i = 0; i < body.items.length; i += 1) {
        const raw = body.items[i] && typeof body.items[i] === 'object' ? body.items[i] : {}
        const existing = typeof raw.id === 'string' ? byId.get(raw.id) : null
        if (existing) {
          if (seen.has(existing.id)) throw httpError('画室条目编号重复。', 400)
          seen.add(existing.id)
          const candidate = mergeExistingItem(existing, raw, job.recipe)
          if (raw.narration !== undefined) candidate.narration = raw.narration !== false
          if (raw.bubble !== undefined) candidate.bubble = raw.bubble !== false
          const changed = itemFieldsChanged(existing, candidate) || (raw.narration !== undefined && raw.narration !== existing.narration) || (raw.bubble !== undefined && raw.bubble !== existing.bubble)
          if (existing.status === 'running' && changed) throw httpError('正在生成的条目不能修改。', 409)
          if (changed && existing.status !== 'running') {
            candidate.status = 'pending'
            candidate.error = ''
            candidate.prompt = ''
            candidate.attempts = existing.attempts ?? 0
          }
          candidate.id = existing.id
          candidate.index = i
          nextItems.push(candidate)
        } else {
          const created = buildStudioItem(raw, i, job.recipe)
          if (raw.narration !== undefined) created.narration = raw.narration !== false
          if (raw.bubble !== undefined) created.bubble = raw.bubble !== false
          nextItems.push(created)
        }
      }
      if (job.mode === 'comic') await bindScenes(root, job, nextItems)
      for (const old of job.items) {
        if (!seen.has(old.id)) {
          if (old.status === 'running') throw httpError('正在生成的条目不能删除。', 409)
          await removeStudioItemImage(root, job.id, old).catch(() => {})
          await removeStudioItemHistory(root, job.id, old).catch(() => {})
        }
      }
      job.items = nextItems
      if (job.anchorItemId && !nextItems.some((it) => it.id === job.anchorItemId)) job.anchorItemId = null
      if (Number.isInteger(job.anchorIndex) && job.anchorIndex >= nextItems.length) job.anchorIndex = 0
    }
    job.updatedAt = new Date().toISOString()
    await saveStudioJob(root, job)
    return helpers.json(res, 200, { job })
  }

  if (path === 'studio/cancel') {
    const job = await cancelStudioJob({ root, jobId: String(body?.id ?? '') })
    return helpers.json(res, 200, { job })
  }

  if (path === 'studio/retry') {
    const job = await retryStudioJob({
      ...runnerOpts(), jobId: String(body?.id ?? ''),
      itemId: typeof body?.itemId === 'string' && body.itemId ? body.itemId : null,
      all: body?.all === true,
    })
    return helpers.json(res, 200, { job })
  }

  if (path === 'studio/continue') {
    const job = await continueStudioJob({ ...runnerOpts(), jobId: String(body?.id ?? '') })
    return helpers.json(res, 200, { job })
  }

  if (path === 'studio/delete') {
    const job = await readStudioJob(root, String(body?.id ?? ''))
    if (job.status === 'running' || job.status === 'queued') throw httpError('任务正在运行，请先取消后再删除。', 409)
    await deleteStudioJob(root, job.id)
    return helpers.json(res, 200, { ok: true })
  }

  if (path === 'studio/export-recipe') {
    const job = await readStudioJob(root, String(body?.id ?? ''))
    return helpers.json(res, 200, {
      filename: `studio-recipe-${job.id.slice(0, 8)}.json`,
      recipe: exportStudioRecipe(job),
    })
  }

  if (path === 'studio/apply') {
    const result = await applyStudioItem({ store, root, env, fetchImpl }, body ?? {}, helpers?.guards ?? {})
    return helpers.json(res, 200, result)
  }

  if (path === 'studio/edit') {
    const settings = await readSettings(root)
    const result = await editStudioItem({
      store, root, env, fetchImpl, settings,
      ownerId: deps.ownerId ?? null, hostLabel: deps.hostLabel || 'dsh',
    }, body ?? {})
    return helpers.json(res, 200, result)
  }

  return helpers.json(res, 404, { error: '没有这个接口' })
}

export async function routeStudio(deps, req, res, path, url, helpers) {
  try {
    return await handleStudio(deps, req, res, path, url, helpers)
  } catch (err) {
    if (res.headersSent) return res.end()
    return helpers.json(res, err?.status || 500, { error: err?.message || '画室操作失败', ...(err?.code ? { code: err.code } : {}) })
  }
}

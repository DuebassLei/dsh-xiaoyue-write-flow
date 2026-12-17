// src/studio-routes.js
// /dsh-xiaoyue-write-flow/studio/* 接口。host.js 在 route() 开头分流到这里。
import { readSettings } from './settings.js'
import { importPackZip, loadCatalog, readPackImage, studioCatalogView, syncPack } from './studio-catalog.js'
import { MAX_STUDIO_ITEMS, normalizeStudioRecipe, studioOptionsView, studioTrim } from './studio-options.js'
import {
  buildStudioItem, buildStudioJob, deleteStudioJob, listStudioJobs, readStudioItemImage, readStudioJob,
  readStudioVersionImage, removeStudioItemHistory, removeStudioItemImage, saveStudioJob, writeStudioRefImage,
} from './studio-store.js'
import {
  cancelStudioJob, continueStudioJob, retryStudioJob, startStudioJob,
} from './studio-runner.js'
import { buildSeriesOutline, parseStudioCsv, planComic, planSeries, replanComicPage } from './studio-planner.js'
import { applyStudioItem } from './studio-apply.js'
import { editStudioItem } from './studio-edit.js'
import { stitchStudioJob } from './studio-stitch.js'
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
    summary: job.summary, createdAt: job.createdAt, updatedAt: job.updatedAt,
    anchorItemId: job.anchorItemId ?? null, sampleOnly: job.sampleOnly === true,
    previews,
  }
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
    if (k === 'path') continue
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
        refs: sanitizeRefsForExport(it.refs),
      }
      if (it.layoutVariant !== undefined) item.layoutVariant = it.layoutVariant
      return item
    }),
  }
}

const EDITABLE_ITEM_KEYS = ['title', 'theme', 'text', 'layout', 'layoutVariant', 'ratio', 'mode', 'extra', 'refs']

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

const CHAR_REF_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i

/** 把创建时随配方提交的角色参考图 data URL 落盘成 job refs 资源，只保留 assetId。 */
async function persistCharacterRefData(root, job, rawRecipe) {
  const refs = job.recipe?.comic?.characterRefs
  if (!Array.isArray(refs) || !refs.length) return
  const rawList = Array.isArray(rawRecipe?.comic?.characterRefs) ? rawRecipe.comic.characterRefs : []
  if (!rawList.length) return
  let changed = false
  for (let i = 0; i < refs.length; i += 1) {
    const ref = refs[i]
    if (!ref || ref.assetId) continue
    const raw = rawList.find((r) => r && typeof r === 'object' && String(r.name ?? '').trim() === ref.name) ?? rawList[i]
    const dataUrl = raw && typeof raw.refDataUrl === 'string' ? raw.refDataUrl.trim() : ''
    if (!dataUrl) continue
    const match = CHAR_REF_DATA_URL_RE.exec(dataUrl)
    if (!match) throw httpError('角色参考图仅支持 PNG、JPEG 或 WebP 图片。', 400)
    const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64')
    if (!buffer.length) throw httpError('角色参考图内容为空。', 400)
    const subtype = match[1].toLowerCase() === 'jpg' ? 'jpeg' : match[1].toLowerCase()
    try {
      const stored = await writeStudioRefImage(root, job.id, buffer, `image/${subtype}`)
      ref.assetId = stored.assetId
      changed = true
    } catch (err) {
      throw httpError(err?.message || '角色参考图保存失败。', 400)
    }
  }
  if (changed) await saveStudioJob(root, job)
}

async function handleStudio(deps, req, res, path, url, helpers) {
  const { store } = deps
  const root = store.root
  const env = deps.env ?? null
  const fetchImpl = deps.fetchImpl
  const runnerOpts = () => ({
    root, fetchImpl, ownerId: deps.ownerId ?? null, hostLabel: deps.hostLabel || 'dsh', env,
  })

  if (req.method === 'GET') {
    if (path === 'studio/state') {
      const settings = await readSettings(root)
      const view = await studioCatalogView({ root, settings, env })
      const catalog = await loadCatalog({ root, settings, env })
      const jobs = await listStudioJobs(root)
      return helpers.json(res, 200, {
        options: studioOptionsView({ settings, catalog }),
        pack: view,
        jobs: jobs.slice(0, 30).map(jobSummary),
        running: jobs.filter((j) => j.status === 'running' || j.status === 'queued'),
      })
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

  const body = await helpers.readJson(req, 12 * 1024 * 1024).catch((err) => { throw err })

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
    const characterNotes = (recipe.comic?.characterRefs ?? []).map((c) => `${c.name}：${c.description}`)
    const result = await planComic({
      source: body?.source ?? body?.topic ?? '', count: body?.count ?? body?.pages, layoutMode,
      fixedLayout, recipe, characterNotes, catalog,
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
      const characterNotes = characterRefs.map((c) => `${c.name}：${c.description}`)
      const result = await replanComicPage({
        source: job.topic || body?.source || '', pages: job.items, pageIndex: item.index,
        outline: job.seriesOutline || body?.outline || '', layoutMode, fixedLayout, recipe,
        characterNotes, catalog,
      }, runtime)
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
    const characterNotes = (recipe.comic?.characterRefs ?? []).map((c) => `${c.name}：${c.description}`)
    const result = await replanComicPage({
      source: body?.source ?? body?.topic ?? '', pages: pages ?? undefined, pageIndex: body?.pageIndex,
      outline: body?.outline ?? body?.seriesOutline ?? '', layoutMode, fixedLayout, recipe,
      characterNotes, catalog,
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
    if (mode === 'comic') await persistCharacterRefData(root, job, body?.recipe ?? {})
    await saveStudioJob(root, job)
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
      job.recipe = await normalizeStudioRecipe(body.recipe, { root, catalog, settings, base: job.recipe })
      if (job.mode === 'comic') await persistCharacterRefData(root, job, body.recipe)
    }
    if (body?.title !== undefined) job.title = studioTrim(body.title, 120) || job.title
    if (body?.topic !== undefined) job.topic = studioTrim(body.topic, 4000)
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

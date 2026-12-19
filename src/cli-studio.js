// CLI 画室命令：studio 各子命令的处理逻辑与配套辅助函数。


import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { readStudioItemImage, writeStudioRefImage, readStudioJob, listStudioJobs, buildStudioJob, saveStudioJob } from './studio-store.js'
import { join } from 'node:path'
import { normalizeStudioRecipe, studioOptionsView, MAX_STUDIO_ITEMS } from './studio-options.js'
import { Store } from './store.js'
import { toMarkdown } from './article.js'
import { waitForStudioIdle, startStudioJob, retryStudioJob, continueStudioJob, cancelStudioJob } from './studio-runner.js'
import { readSettings, updateSettings } from './settings.js'
import { loadCatalog, studioCatalogView, syncPack } from './studio-catalog.js'
import { planSeries, planComic } from './studio-planner.js'
import { applyStudioItem } from './studio-apply.js'
import { stitchStudioJob } from './studio-stitch.js'
import { editStudioItem } from './studio-edit.js'
import { UsageError, readJsonFile, resolveDataDir, readStdin, extractCommand, parseSubcommandArgs, emitSuccess, readTextFile } from './cli-shared.js'
import { SUB_HELP } from './cli-help.js'



export function studioExtraOptions() {
  return {
    json: { type: 'boolean', default: false },
    'data-dir': { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
    prompt: { type: 'string' },
    'prompt-file': { type: 'string' },
    style: { type: 'string' },
    style2: { type: 'string' },
    fusion: { type: 'boolean', default: false },
    layout: { type: 'string' },
    color: { type: 'string' },
    tone: { type: 'string' },
    ratio: { type: 'string' },
    provider: { type: 'string' },
    model: { type: 'string' },
    resolution: { type: 'string' },
    mode: { type: 'string' },
    whitespace: { type: 'string' },
    language: { type: 'string' },
    extra: { type: 'string' },
    mood: { type: 'string' },
    title: { type: 'string' },
    ref: { type: 'string', multiple: true },
    'ref-role': { type: 'string', multiple: true },
    out: { type: 'string' },
    'pack-dir': { type: 'string' },
    source: { type: 'string' },
    kind: { type: 'string' },
    group: { type: 'string' },
    search: { type: 'string' },
    item: { type: 'string' },
    target: { type: 'string' },
    article: { type: 'string' },
    block: { type: 'string' },
    instruction: { type: 'string' },
    'edit-mode': { type: 'string' },
    'mask-file': { type: 'string' },
    'layout-variant': { type: 'string' },
    count: { type: 'string' },
    pages: { type: 'string' },
    recipe: { type: 'string' },
    'layout-mode': { type: 'string' },
    'layout-requirement': { type: 'string' },
    narration: { type: 'string' },
    bubble: { type: 'string' },
    character: { type: 'string', multiple: true },
    topic: { type: 'string' },
    force: { type: 'boolean', default: false },
    watch: { type: 'boolean', default: false },
    'sample-only': { type: 'boolean', default: false },
  }
}


export function studioEnv(io, values) {
  const packDir = values['pack-dir']
  if (!packDir) return io.env
  return { ...io.env, HANDRAW_PACK_DIR: packDir }
}


export function studioJobSummary(job) {
  return {
    id: job.id, mode: job.mode, title: job.title, status: job.status, stage: job.stage,
    updatedAt: job.updatedAt, summary: job.summary,
    items: (job.items || []).map(it => ({
      id: it.id, index: it.index, title: it.title, status: it.status,
      file: it.file || null, error: it.error || '',
    })),
  }
}


export function studioJobHuman(job) {
  const lines = [`画室任务 ${job.id}（${job.title}）状态：${job.status}`]
  for (const it of job.items || []) {
    const suffix = it.status === 'succeeded' ? ` → ${it.file || ''}` : (it.error ? `（${it.error}）` : '')
    lines.push(`  ${it.index + 1}. [${it.status}] ${it.title || it.theme || it.id}${suffix}`)
  }
  return lines.join('\n')
}


export async function exportStudioImages(root, job, outDir) {
  if (!outDir) return []
  await mkdir(outDir, { recursive: true })
  const files = []
  for (const item of job.items || []) {
    if (item.status !== 'succeeded' || !item.file) continue
    const img = await readStudioItemImage(root, job.id, item.id, job)
    const target = join(outDir, `studio-${job.id.slice(0, 8)}-${String(item.index + 1).padStart(2, '0')}.${img.ext}`)
    await writeFile(target, img.buffer)
    files.push(target)
  }
  return files
}


export function guessRefMime(filePath) {
  const lower = String(filePath || '').toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.webp')) return 'image/webp'
  throw new UsageError('参考图仅支持 PNG、JPEG 或 WebP 格式。')
}


export async function attachCliRefs(root, job, refPaths, refRoles) {
  if (!refPaths.length) return
  const refs = []
  for (let i = 0; i < refPaths.length; i += 1) {
    const filePath = refPaths[i]
    const role = (refRoles[i] ?? refRoles[0] ?? 'style').trim() || 'style'
    let buffer
    try { buffer = await readFile(filePath) } catch (err) {
      if (err.code === 'ENOENT') throw new UsageError(`找不到参考图：${filePath}`)
      throw err
    }
    if (buffer.length > 24 * 1024 * 1024) throw new UsageError('参考图过大，请压缩到 24MB 以内后再使用。')
    const stored = await writeStudioRefImage(root, job.id, buffer, guessRefMime(filePath))
    refs.push({ role, assetId: stored.assetId })
  }
  job.recipe = { ...(job.recipe || {}), refs }
  for (const item of job.items || []) item.refs = refs.map(r => ({ ...r }))
}


export function parseStudioCount(raw, min, max, label, fallback) {
  const text = raw === undefined || raw === null ? '' : String(raw).trim()
  if (!text) return fallback
  if (!/^-?\d+$/.test(text)) throw new UsageError(`${label}需为 ${min}–${max} 之间的整数。`)
  const n = Number(text)
  if (!Number.isInteger(n) || n < min || n > max) throw new UsageError(`${label}需为 ${min}–${max} 之间的整数。`)
  return n
}


export async function readStudioRecipeFile(filePath, io) {
  const raw = await readJsonFile(filePath, '配方文件', io)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new UsageError('配方文件格式不正确：需要 JSON 对象。')
  }
  const nested = raw.recipe && typeof raw.recipe === 'object' && !Array.isArray(raw.recipe) ? raw.recipe : null
  const recipe = { ...(nested ?? raw) }
  // 参考图按任务隔离存储，导入配方时只接受 --ref 本地附加，不沿用旧任务的 assetId。
  delete recipe.refs
  if (!recipe.comic && raw.comic && typeof raw.comic === 'object' && !Array.isArray(raw.comic)) recipe.comic = raw.comic
  if (recipe.comic && typeof recipe.comic === 'object' && Array.isArray(recipe.comic.characterRefs)) {
    // 角色参考图按任务隔离存储，导入配方时只保留文字设定，不沿用旧任务的 assetId。
    recipe.comic = {
      ...recipe.comic,
      characterRefs: recipe.comic.characterRefs
        .filter(c => c && typeof c === 'object')
        .map(c => ({ name: String(c.name ?? ''), description: String(c.description ?? '') })),
    }
  }
  const items = Array.isArray(raw.items) ? raw.items : null
  return { recipe, items, doc: raw }
}


export async function resolveCliStudioRecipe(root, values, io, { catalog, settings, layoutMode = '', fixedLayout = '', skipRecipeMode = false } = {}) {
  let recipeRaw = {}
  let importedItems = null
  let importedDoc = null
  if (values.recipe) {
    const file = await readStudioRecipeFile(values.recipe, io)
    recipeRaw = file.recipe
    importedItems = file.items
    importedDoc = file.doc
  }
  const input = { ...recipeRaw }
  for (const key of ['style', 'style2', 'layout', 'color', 'tone', 'mode', 'whitespace', 'language', 'extra', 'mood', 'ratio', 'provider', 'model', 'resolution']) {
    if (skipRecipeMode && key === 'mode') continue
    if (values[key] !== undefined && values[key] !== '') input[key] = values[key]
  }
  if (values.fusion) input.fusion = true
  if (values['layout-variant'] !== undefined && String(values['layout-variant']).trim() !== '') {
    input.layoutVariant = parseStudioCount(values['layout-variant'], 1, 7, '构图变体', 1)
  }
  if (layoutMode === 'fixed' && fixedLayout) input.layout = fixedLayout
  if (layoutMode === 'none') input.layout = 'none'
  let recipe
  try {
    recipe = await normalizeStudioRecipe(input, { root, catalog, settings })
  } catch (err) {
    if (err?.status === 400) throw new UsageError(err.message)
    throw err
  }
  return { recipe, importedItems, importedDoc }
}


export function resolveCliLayoutMode(values, fallback = 'ai') {
  const raw = values['layout-mode'] !== undefined ? String(values['layout-mode']).trim().toLowerCase() : ''
  const mode = raw || fallback
  if (!['ai', 'fixed', 'none'].includes(mode)) throw new UsageError('图型策略只能是 ai、fixed 或 none。')
  const fixedLayout = mode === 'fixed' ? String(values.layout ?? '').trim() : ''
  if (mode === 'fixed' && !fixedLayout) throw new UsageError('固定图型策略需要 --layout <图型编号>。')
  return { layoutMode: mode, fixedLayout }
}


export function resolveComicCliLayout(values) {
  const rawMode = values['layout-mode'] !== undefined ? String(values['layout-mode']).trim().toLowerCase() : ''
  const rawLayout = values.layout !== undefined && values.layout !== null ? String(values.layout).trim() : ''
  if (!rawMode) {
    const lower = rawLayout.toLowerCase()
    if (!rawLayout || lower === 'auto') return { layoutMode: 'ai', fixedLayout: '' }
    if (lower === 'none') return { layoutMode: 'none', fixedLayout: '' }
    return { layoutMode: 'fixed', fixedLayout: rawLayout.toUpperCase() }
  }
  return resolveCliLayoutMode(values, 'ai')
}


export function parseOnOffFlag(raw, label) {
  if (raw === undefined || raw === null) return undefined
  const text = String(raw).trim().toLowerCase()
  if (!text) return undefined
  if (['on', 'true', '1', 'yes', '开'].includes(text)) return true
  if (['off', 'false', '0', 'no', '关'].includes(text)) return false
  throw new UsageError(`${label}只能是 on 或 off。`)
}


/** 解析 --character name=描述[,参考图路径]，最多 3 个；只做语法与长度校验，读写参考图由调用方处理。 */
export function parseCliCharacterSpecs(values) {
  const rawList = [].concat(values.character ?? []).filter(s => String(s ?? '').trim())
  if (!rawList.length) return []
  if (rawList.length > 3) throw new UsageError('角色设定最多 3 个。')
  const specs = []
  for (const raw of rawList) {
    const text = String(raw)
    const eq = text.indexOf('=')
    if (eq <= 0) throw new UsageError('--character 格式应为 name=描述[,参考图路径]。')
    const name = text.slice(0, eq).trim()
    const restRaw = text.slice(eq + 1).trim()
    let refPath = ''
    let description = restRaw
    const parts = restRaw.split(',')
    if (parts.length > 1 && /\.(?:png|jpe?g|webp)$/i.test(parts[parts.length - 1].trim())) {
      refPath = parts.pop().trim()
      description = parts.join(',').trim()
    }
    if (!name) throw new UsageError('角色设定缺少名称：--character name=描述[,参考图路径]。')
    if (!description) throw new UsageError(`角色「${name}」缺少描述：--character name=描述[,参考图路径]。`)
    if (Array.from(name).length > 60) throw new UsageError('角色名称过长（最多 60 字）。')
    if (Array.from(description).length > 400) throw new UsageError(`角色「${name}」的描述过长（最多 400 字）。`)
    specs.push(refPath ? { name, description, refPath } : { name, description })
  }
  return specs
}


export async function attachCliCharacterRefs(root, job, specs) {
  if (!specs.some(s => s.refPath)) return
  const refs = job.recipe?.comic?.characterRefs
  if (!Array.isArray(refs) || refs.length !== specs.length) throw new UsageError('角色设定解析失败。')
  const loaded = []
  for (const spec of specs) {
    if (!spec.refPath) { loaded.push(null); continue }
    let buffer
    try { buffer = await readFile(spec.refPath) } catch (err) {
      if (err.code === 'ENOENT') throw new UsageError(`找不到角色参考图：${spec.refPath}`)
      throw err
    }
    if (buffer.length > 24 * 1024 * 1024) throw new UsageError('参考图过大，请压缩到 24MB 以内后再使用。')
    loaded.push({ spec, buffer })
  }
  for (let i = 0; i < loaded.length; i += 1) {
    if (!loaded[i]) continue
    const stored = await writeStudioRefImage(root, job.id, loaded[i].buffer, guessRefMime(loaded[i].spec.refPath))
    refs[i].assetId = stored.assetId
  }
  job.recipe = { ...(job.recipe || {}), comic: { ...(job.recipe?.comic || {}), characterRefs: refs } }
}


export async function resolveStudioSourceText(values, io) {
  const articleId = values.article !== undefined && values.article !== null ? String(values.article).trim() : ''
  if (articleId) {
    const store = new Store(resolveDataDir(values, io.env))
    const state = await store.read()
    const articles = Array.isArray(state?.articles) ? state.articles : []
    const article = articles.find(a => a && a.id === articleId)
    if (!article) throw new UsageError(`找不到稿件：${articleId}`)
    return toMarkdown(article)
  }
  const raw = values.source !== undefined && values.source !== null && String(values.source) !== ''
    ? String(values.source)
    : (values.topic !== undefined && values.topic !== null ? String(values.topic) : '')
  if (!raw) return ''
  if (raw === '-') return await readStdin(io)
  if (raw.includes('\n')) return raw
  try {
    return await readFile(raw, 'utf8')
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'EISDIR') return raw
    throw err
  }
}


export async function awaitStudioJob(root, jobId, { watch = false, stream = null } = {}) {
  if (!watch) return await waitForStudioIdle(root)
  const deadline = Date.now() + 60000
  let last = ''
  while (Date.now() < deadline) {
    let job = null
    try { job = await readStudioJob(root, jobId) } catch { return false }
    const s = job.summary || {}
    const line = `${job.status}|${job.stage || ''}|${s.succeeded ?? 0}|${s.failed ?? 0}`
    if (line !== last) {
      last = line
      stream?.write(`[${job.status}] ${job.stage || 'stage'} · 完成 ${s.succeeded ?? 0}/${s.total ?? 0}${s.failed ? ` · 失败 ${s.failed}` : ''}\n`)
    }
    if (!['queued', 'running'].includes(job.status)) {
      return await waitForStudioIdle(root, { timeoutMs: Math.max(1000, deadline - Date.now()) })
    }
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
  return false
}


export async function handleStudio(argv, io) {
  const found = extractCommand(argv)
  const action = found ? found.command : null
  if (!action) {
    const parsed = parseSubcommandArgs(argv, studioExtraOptions())
    return emitSuccess(io, parsed.values.json, { help: SUB_HELP.studio }, SUB_HELP.studio)
  }
  const rest = [...argv.slice(0, found.index), ...argv.slice(found.index + 1)]
  const parsed = parseSubcommandArgs(rest, studioExtraOptions())
  const values = parsed.values
  const positionals = parsed.positionals
  if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.studio }, SUB_HELP.studio)
  const root = resolveDataDir(values, io.env)
  const env = studioEnv(io, values)

  if (action === 'options') {
    const settings = await readSettings(root)
    const catalog = await loadCatalog({ root, settings, env })
    const options = studioOptionsView({ settings, catalog })
    const payload = {
      options, maxItems: MAX_STUDIO_ITEMS,
      catalog: { ready: catalog.ready, source: catalog.source, version: catalog.version, counts: { styles: catalog.styles?.length ?? 0, layouts: catalog.layouts?.length ?? 0, colors: catalog.colors?.length ?? 0, tones: catalog.tones?.length ?? 0 } },
    }
    const human = [
      `画室选项（最多 ${MAX_STUDIO_ITEMS} 张）`,
      `资源包：${catalog.source}${catalog.ready ? ` · ${catalog.version}` : '（未就绪）'}`,
      `比例：${options.ratios.map(r => r.id).join('、')}`,
      `提供方：${options.providers.map(p => p.id).join('、')}`,
    ].join('\n')
    return emitSuccess(io, values.json, payload, human)
  }

  if (action === 'catalog') {
    const settings = await readSettings(root)
    const view = await studioCatalogView({ root, settings, env })
    const kind = String(values.kind ?? 'all').toLowerCase()
    if (!['all', 'style', 'layout', 'color', 'tone', ''].includes(kind)) throw new UsageError('未知素材类别。')
    const group = String(values.group ?? '').trim().toUpperCase()
    const search = String(values.search ?? '').trim().toLowerCase()
    const pick = (list) => (list ?? []).filter((it) => {
      if (group && String(it.group ?? it.id?.slice(0, 2) ?? '').toUpperCase() !== group) return false
      if (search) {
        const hay = `${it.id ?? ''} ${it.name ?? ''} ${it.nameEn ?? ''} ${it.author ?? ''}`.toLowerCase()
        if (!hay.includes(search)) return false
      }
      return true
    })
    let payload = { ready: view.ready, source: view.source, version: view.version, guide: view.guide, counts: view.counts, attribution: view.attribution }
    if (kind === 'all' || kind === '') {
      payload = {
        ...payload,
        styles: pick(view.styles), localStyles: view.localStyles, layouts: pick(view.layouts),
        colors: pick(view.colors), tones: pick(view.tones),
      }
    } else {
      const key = kind === 'style' ? 'styles' : `${kind}s`
      payload = { ...payload, kind, [key]: pick(view[key]) }
      if (kind === 'style') payload.localStyles = view.localStyles
    }
    if (!view.ready) {
      const human = view.guide || '画风资源尚未就绪。'
      return emitSuccess(io, values.json, payload, human)
    }
    const humanLines = [`资源包（${view.source} · ${view.version}）：画风 ${view.counts.styles}、图型 ${view.counts.layouts}、主题色 ${view.counts.colors}、影调 ${view.counts.tones}`]
    const list = kind === 'style' ? payload.styles : kind === 'layout' ? payload.layouts : kind === 'color' ? payload.colors : kind === 'tone' ? payload.tones : payload.styles
    for (const it of (list ?? []).slice(0, 50)) humanLines.push(`  ${it.id}  ${it.name ?? ''}${it.author ? ` — ${it.author}` : ''}`)
    return emitSuccess(io, values.json, payload, humanLines.join('\n'))
  }

  if (action === 'sync-pack') {
    if (values['pack-dir']) {
      await updateSettings(root, { studio: { packDir: values['pack-dir'] } })
      const settings = await readSettings(root)
      const catalog = await loadCatalog({ root, settings, env })
      if (!catalog.ready) throw new UsageError('本地资源目录不可用，请确认是有效的 handraw-style 目录。')
      const payload = { ok: true, source: catalog.source, version: catalog.version, configured: values['pack-dir'], counts: { styles: catalog.styles?.length ?? 0, layouts: catalog.layouts?.length ?? 0, colors: catalog.colors?.length ?? 0, tones: catalog.tones?.length ?? 0 } }
      return emitSuccess(io, values.json, payload, `已配置本地资源目录：${values['pack-dir']}（${catalog.version}）`)
    }
    const source = values.source === undefined ? 'auto' : String(values.source)
    if (!['auto', 'github', 'gitee'].includes(source)) throw new UsageError('资源包来源不正确（支持 auto、github、gitee）。')
    const result = await syncPack({ root, source, force: values.force === true, fetchImpl: io.fetchImpl })
    const fileCount = typeof result.files === 'number' ? result.files : Object.keys(result.files || {}).length
    const counts = result.counts ? `，画风 ${result.counts.styles}、图型 ${result.counts.layouts}、主题色 ${result.counts.colors}、影调 ${result.counts.tones}` : ''
    return emitSuccess(io, values.json, result, `资源包同步完成：${result.version}（${result.source || source}，${fileCount} 个文件${counts}）`)
  }

  if (action === 'list') {
    const jobs = await listStudioJobs(root)
    const list = jobs.map(studioJobSummary)
    const human = list.length ? list.map(j => `${j.id}  [${j.status}]  ${j.mode}  ${j.title}`).join('\n') : '暂无画室任务。'
    return emitSuccess(io, values.json, { jobs: list }, human)
  }

  if (action === 'show') {
    const jobId = positionals[0]
    if (!jobId) throw new UsageError('缺少画室任务编号。')
    const job = await readStudioJob(root, jobId)
    return emitSuccess(io, values.json, { job }, studioJobHuman(job))
  }

  if (action === 'plan') {
    const planMode = String(values.mode ?? 'series').trim().toLowerCase() || 'series'
    if (!['series', 'comic'].includes(planMode)) throw new UsageError('规划模式只能是 series 或 comic。')
    const settings = await readSettings(root)
    const catalog = await loadCatalog({ root, settings, env })
    const { layoutMode, fixedLayout } = resolveCliLayoutMode(values, 'ai')
    const { recipe } = await resolveCliStudioRecipe(root, values, io, {
      catalog, settings, layoutMode, fixedLayout, skipRecipeMode: true,
    })
    const runtime = { ctx: io.ctx ?? null }
    let result
    try {
      if (planMode === 'series') {
        const count = parseStudioCount(values.count, 1, MAX_STUDIO_ITEMS, '系列图张数', 6)
        result = await planSeries({
          topic: values.topic ?? '',
          count,
          layoutMode,
          fixedLayout,
          layoutRequirement: values['layout-requirement'] ?? '',
          recipe,
          catalog,
        }, runtime)
      } else {
        const count = parseStudioCount(values.count ?? values.pages, 2, MAX_STUDIO_ITEMS, '漫图页数', 6)
        const source = await resolveStudioSourceText(values, io)
        const characterNotes = (recipe.comic?.characterRefs ?? []).map(c => `${c.name}：${c.description}`)
        result = await planComic({
          source, count, layoutMode, fixedLayout, recipe, characterNotes, catalog,
        }, runtime)
      }
    } catch (err) {
      if (err?.status === 400) throw new UsageError(err.message)
      throw err
    }
    const sourceLabel = result.source === 'ai' ? 'AI 规划' : '占位回退'
    const humanLines = planMode === 'series'
      ? [
        `系列规划（${sourceLabel}）：${result.count} 张`,
        ...result.cards.map((c, i) => `  ${i + 1}. ${c.title}：${c.theme}${c.text ? `｜${c.text}` : ''} [${c.layout || 'none'}]`),
      ]
      : [
        `漫图规划（${sourceLabel}）：${result.count} 页`,
        ...result.pages.map((p, i) => `  ${i + 1}. ${p.title}：${p.theme}${p.text ? `｜${p.text}` : ''} [${p.layout}]`),
      ]
    return emitSuccess(io, values.json, result, humanLines.join('\n'))
  }

  if (action === 'series') {
    let articleId = null
    let articleTitle = ''
    let articleMarkdown = ''
    if (values.article !== undefined && String(values.article).trim() !== '') {
      const articleIdRaw = String(values.article).trim()
      const store = new Store(root)
      const state = await store.read()
      const article = (Array.isArray(state?.articles) ? state.articles : []).find(a => a && a.id === articleIdRaw)
      if (!article) throw new UsageError(`找不到稿件：${articleIdRaw}`)
      articleId = article.id
      articleTitle = String(article.title ?? '').trim()
      articleMarkdown = toMarkdown(article)
    }
    const topic = String(values.topic ?? '').trim() || articleTitle || articleMarkdown.replace(/\s+/g, ' ').trim().slice(0, 200)
    if (!topic) throw new UsageError('缺少系列母题：请使用 --topic "..." 或 --article <稿件编号> 指定整套系列图的主题。')
    const settings = await readSettings(root)
    const catalog = await loadCatalog({ root, settings, env })
    const { layoutMode, fixedLayout } = resolveCliLayoutMode(values, 'ai')
    const { recipe, importedItems, importedDoc } = await resolveCliStudioRecipe(root, values, io, {
      catalog, settings, layoutMode, fixedLayout,
    })
    const count = parseStudioCount(values.count, 1, MAX_STUDIO_ITEMS, '系列图张数', 4)

    let cards = []
    let seriesOutline = ''
    if (Array.isArray(importedItems) && importedItems.length) {
      if (importedItems.length > MAX_STUDIO_ITEMS) {
        throw new UsageError(`系列图最多 ${MAX_STUDIO_ITEMS} 张（配方文件有 ${importedItems.length} 项），请删减后再导入。`)
      }
      cards = importedItems.map((raw, index) => {
        const src = raw && typeof raw === 'object' ? raw : {}
        const theme = String(src.theme ?? src.title ?? '').trim()
        let title = String(src.title ?? '').trim()
        if (!title) title = theme
        if (!theme && !title) throw new UsageError(`配方文件第 ${index + 1} 项缺少主题。`)
        let layout = src.layout !== undefined && src.layout !== null && String(src.layout).trim() !== '' ? String(src.layout).trim() : ''
        if (layoutMode === 'fixed' && fixedLayout) layout = fixedLayout
        else if (layoutMode === 'none') layout = 'none'
        const card = { title, theme: theme || title, text: src.text ?? '', layout }
        if (src.layoutVariant !== undefined && src.layoutVariant !== null && String(src.layoutVariant).trim() !== '') {
          card.layoutVariant = parseStudioCount(src.layoutVariant, 1, 7, '构图变体', 1)
        }
        for (const key of ['ratio', 'mode', 'extra']) {
          if (typeof src[key] === 'string' && src[key]) card[key] = src[key]
        }
        return card
      })
      seriesOutline = String(importedDoc?.seriesOutline ?? '').trim() || String(importedDoc?.topic ?? topic).trim()
    } else {
      let plan
      try {
        plan = await planSeries({
          topic,
          count,
          layoutMode,
          fixedLayout,
          layoutRequirement: [
            values['layout-requirement'] ?? '',
            articleMarkdown ? `文章正文摘要：${articleMarkdown.replace(/\s+/g, ' ').trim().slice(0, 600)}` : '',
          ].filter(Boolean).join('\n'),
          recipe,
          catalog,
        }, { ctx: io.ctx ?? null })
      } catch (err) {
        if (err?.status === 400) throw new UsageError(err.message)
        throw err
      }
      cards = plan.cards
      seriesOutline = plan.seriesOutline
    }

    const job = buildStudioJob({
      mode: 'series',
      title: values.title ?? topic.slice(0, 40),
      topic,
      seriesOutline,
      recipe,
      items: cards,
      articleId,
      ownerId: null,
      host: 'cli',
    })
    job.sampleOnly = values['sample-only'] === true
    job.anchorIndex = 0
    await saveStudioJob(root, job)
    const refPaths = [].concat(values.ref ?? []).filter(Boolean)
    const refRoles = [].concat(values['ref-role'] ?? []).filter(Boolean)
    if (refRoles.length && refRoles.length !== 1 && refRoles.length !== refPaths.length) {
      throw new UsageError('--ref-role 数量需与 --ref 一致（或只给一个默认角色）。')
    }
    await attachCliRefs(root, job, refPaths, refRoles)
    await saveStudioJob(root, job)
    await startStudioJob({ root, jobId: job.id, sampleOnly: job.sampleOnly, settings, fetchImpl: io.fetchImpl, env, hostLabel: 'cli' })
    const idle = await awaitStudioJob(root, job.id, { watch: values.watch === true && !values.json, stream: io.stdout })
    if (!idle) throw new Error('画室任务仍在运行，请稍后用 studio show 查看结果。')
    const finished = await readStudioJob(root, job.id)
    const files = await exportStudioImages(root, finished, values.out)
    const payload = { job: finished, files, cards, seriesOutline }
    return emitSuccess(io, values.json, payload, studioJobHuman(finished) + (files.length ? `\n已导出：\n${files.map(f => `  ${f}`).join('\n')}` : ''))
  }

  if (action === 'comic') {
    const settings = await readSettings(root)
    const catalog = await loadCatalog({ root, settings, env })
    const source = (await resolveStudioSourceText(values, io)).trim()
    if (!source) throw new UsageError('请提供故事梗概或原文：使用 --source、--article 或 --topic。')
    const count = parseStudioCount(values.pages ?? values.count, 2, MAX_STUDIO_ITEMS, '漫图页数', 6)
    const { layoutMode, fixedLayout } = resolveComicCliLayout(values)
    const narration = parseOnOffFlag(values.narration, '旁白开关')
    const bubble = parseOnOffFlag(values.bubble, '气泡开关')
    const charSpecs = parseCliCharacterSpecs(values)
    const { recipe: baseRecipe, importedItems, importedDoc } = await resolveCliStudioRecipe(root, values, io, {
      catalog, settings, layoutMode, fixedLayout,
    })
    let recipe = baseRecipe
    const comicPatch = {}
    if (narration !== undefined) comicPatch.narration = narration
    if (bubble !== undefined) comicPatch.bubble = bubble
    if (charSpecs.length) comicPatch.characterRefs = charSpecs.map(c => ({ name: c.name, description: c.description }))
    if (Object.keys(comicPatch).length) {
      try {
        recipe = await normalizeStudioRecipe(
          { ...baseRecipe, comic: { ...(baseRecipe.comic || {}), ...comicPatch } },
          { root, catalog, settings, base: baseRecipe },
        )
      } catch (err) {
        if (err?.status === 400) throw new UsageError(err.message)
        throw err
      }
    }

    const recipeLayoutRaw = typeof recipe.layout === 'string' ? recipe.layout.trim().toUpperCase() : ''
    const fallbackSb = /^SB-\d{3}$/.test(recipeLayoutRaw) ? recipeLayoutRaw : 'SB-002'
    let pages = []
    let outline = ''
    if (Array.isArray(importedItems) && importedItems.length) {
      if (importedItems.length > MAX_STUDIO_ITEMS) {
        throw new UsageError(`漫图最多 ${MAX_STUDIO_ITEMS} 页（配方文件有 ${importedItems.length} 页），请删减后再导入。`)
      }
      if (importedItems.length < 2) throw new UsageError('漫图至少需要 2 页。')
      pages = importedItems.map((raw, index) => {
        const src = raw && typeof raw === 'object' ? raw : {}
        const theme = String(src.theme ?? src.title ?? '').trim()
        let title = String(src.title ?? '').trim()
        if (!title) title = theme
        if (!theme && !title) throw new UsageError(`配方文件第 ${index + 1} 页缺少主题。`)
        const rawLayout = src.layout !== undefined && src.layout !== null ? String(src.layout).trim().toUpperCase() : ''
        let layout = ''
        if (layoutMode === 'fixed' && fixedLayout) layout = fixedLayout
        else if (layoutMode === 'none') layout = fallbackSb
        else layout = /^SB-\d{3}$/.test(rawLayout) ? rawLayout : fallbackSb
        const page = { title, theme: theme || title, text: src.text ?? '', layout }
        if (src.layoutVariant !== undefined && src.layoutVariant !== null && String(src.layoutVariant).trim() !== '') {
          page.layoutVariant = parseStudioCount(src.layoutVariant, 1, 7, '构图变体', 1)
        }
        if (typeof src.narration === 'boolean') page.narration = src.narration
        if (typeof src.bubble === 'boolean') page.bubble = src.bubble
        for (const key of ['ratio', 'mode', 'extra']) {
          if (typeof src[key] === 'string' && src[key]) page[key] = src[key]
        }
        return page
      })
      outline = String(importedDoc?.seriesOutline ?? importedDoc?.outline ?? '').trim()
    } else {
      const characterNotes = (recipe.comic?.characterRefs ?? []).map(c => `${c.name}：${c.description}`)
      let plan
      try {
        plan = await planComic({ source, count, layoutMode, fixedLayout, recipe, characterNotes, catalog }, { ctx: io.ctx ?? null })
      } catch (err) {
        if (err?.status === 400) throw new UsageError(err.message)
        throw err
      }
      pages = plan.pages
      outline = plan.outline
    }

    const job = buildStudioJob({
      mode: 'comic',
      title: values.title ?? source.slice(0, 40),
      topic: source.slice(0, 8000),
      seriesOutline: outline,
      recipe,
      items: pages,
      articleId: values.article !== undefined && String(values.article).trim() !== '' ? String(values.article).trim() : null,
      ownerId: null,
      host: 'cli',
    })
    job.sampleOnly = values['sample-only'] === true
    job.anchorIndex = 0
    const refPaths = [].concat(values.ref ?? []).filter(Boolean)
    const refRoles = [].concat(values['ref-role'] ?? []).filter(Boolean)
    if (refRoles.length && refRoles.length !== 1 && refRoles.length !== refPaths.length) {
      throw new UsageError('--ref-role 数量需与 --ref 一致（或只给一个默认角色）。')
    }
    // 参考图先校验并落盘，再保存任务，避免参考图无效时留下未运行的孤儿任务。
    await attachCliCharacterRefs(root, job, charSpecs)
    await attachCliRefs(root, job, refPaths, refRoles)
    await saveStudioJob(root, job)
    await startStudioJob({ root, jobId: job.id, sampleOnly: job.sampleOnly, settings, fetchImpl: io.fetchImpl, env, hostLabel: 'cli' })
    const idle = await awaitStudioJob(root, job.id, { watch: values.watch === true && !values.json, stream: io.stdout })
    if (!idle) throw new Error('画室任务仍在运行，请稍后用 studio show 查看结果。')
    const finished = await readStudioJob(root, job.id)
    const files = await exportStudioImages(root, finished, values.out)
    const payload = { job: finished, files, pages, outline }
    return emitSuccess(io, values.json, payload, studioJobHuman(finished) + (files.length ? `\n已导出：\n${files.map(f => `  ${f}`).join('\n')}` : ''))
  }

  if (action === 'single') {
    let prompt = values.prompt
    if (!prompt && values['prompt-file']) prompt = await readTextFile(values['prompt-file'], '提示词文件', io)
    prompt = String(prompt ?? '').trim()
    if (!prompt) throw new UsageError('缺少提示词：请使用 --prompt "..." 指定画面主题。')
    if (prompt.length > 4000) throw new UsageError('提示词过长，请控制在 4000 字以内。')
    let settings = await readSettings(root)
    const catalog = await loadCatalog({ root, settings, env })
    const recipeInput = { ratio: values.ratio, provider: values.provider, model: values.model, resolution: values.resolution }
    for (const key of ['style', 'style2', 'layout', 'color', 'tone', 'mode', 'whitespace', 'language', 'extra', 'mood']) {
      if (values[key] !== undefined) recipeInput[key] = values[key]
    }
    if (values.fusion) recipeInput.fusion = true
    if (values['layout-variant'] !== undefined && String(values['layout-variant']).trim() !== '') {
      recipeInput.layoutVariant = parseStudioCount(values['layout-variant'], 1, 7, '构图变体', 1)
    }
    let recipe
    try {
      recipe = await normalizeStudioRecipe(recipeInput, { root, catalog, settings })
    } catch (err) {
      if (err?.status === 400) throw new UsageError(err.message)
      throw err
    }
    const job = buildStudioJob({
      mode: 'single', title: values.title ?? '', topic: prompt, recipe,
      items: [{ title: values.title ?? '', theme: prompt, extra: values.extra ?? '' }],
      ownerId: null, host: 'cli',
    })
    await saveStudioJob(root, job)
    const refPaths = [].concat(values.ref ?? []).filter(Boolean)
    const refRoles = [].concat(values['ref-role'] ?? []).filter(Boolean)
    if (refRoles.length && refRoles.length !== 1 && refRoles.length !== refPaths.length) {
      throw new UsageError('--ref-role 数量需与 --ref 一致（或只给一个默认角色）。')
    }
    await attachCliRefs(root, job, refPaths, refRoles)
    await saveStudioJob(root, job)
    await startStudioJob({ root, jobId: job.id, sampleOnly: false, settings, fetchImpl: io.fetchImpl, env, hostLabel: 'cli' })
    const done = await waitForStudioIdle(root)
    if (!done) throw new Error('画室任务仍在运行，请稍后用 studio show 查看结果。')
    const finished = await readStudioJob(root, job.id)
    const files = await exportStudioImages(root, finished, values.out)
    return emitSuccess(io, values.json, { job: finished, files }, studioJobHuman(finished) + (files.length ? `\n已导出：\n${files.map(f => `  ${f}`).join('\n')}` : ''))
  }

  if (action === 'apply') {
    const jobId = positionals[0]
    if (!jobId) throw new UsageError('缺少画室任务编号。')
    const itemId = String(values.item ?? '').trim()
    if (!itemId) throw new UsageError('缺少图片编号：请使用 --item <id> 指定要回写的图片。')
    const target = String(values.target ?? '').trim().toLowerCase()
    if (!['cover', 'inline', 'library'].includes(target)) {
      throw new UsageError('回写目标只能是 cover、inline 或 library（--target）。')
    }
    const articleId = values.article !== undefined && String(values.article).trim() !== '' ? String(values.article).trim() : null
    const blockId = values.block !== undefined && String(values.block).trim() !== '' ? String(values.block).trim() : null
    const store = new Store(root)
    let result
    try {
      result = await applyStudioItem({ store, root, env, fetchImpl: io.fetchImpl }, { id: jobId, itemId, target, articleId, blockId }, {})
    } catch (err) {
      if (err?.status && err.status < 500) throw new UsageError(err.message)
      throw err
    }
    const human = target === 'cover'
      ? `已把画室作品设为稿件 ${result.articleId} 的封面（副本 ${result.imageId}，47:20），画室原图保持不变。`
      : target === 'inline'
        ? `已把画室作品回写为稿件 ${result.articleId} 的插图候选（${result.diagramId}），请到正文确认位置后插入。`
        : `已把画室作品存入图库（${result.assetId}）。`
    return emitSuccess(io, values.json, { result }, human)
  }

  if (action === 'stitch') {
    const jobId = positionals[0]
    if (!jobId) throw new UsageError('缺少画室任务编号。')
    const job = await readStudioJob(root, jobId)
    let result
    try {
      result = await stitchStudioJob(root, job)
    } catch (err) {
      if (err?.status && err.status < 500) throw new UsageError(err.message)
      throw err
    }
    const files = []
    let outFile = null
    if (values.out) {
      const outDir = String(values.out)
      await mkdir(outDir, { recursive: true })
      outFile = join(outDir, result.filename)
      await writeFile(outFile, result.buffer)
      files.push(outFile)
    }
    const payload = { jobId: job.id, filename: result.filename, width: result.width, height: result.height, count: result.count, bytes: result.buffer.length, files }
    return emitSuccess(io, values.json, payload, `已拼接 ${result.count} 张为竖条长图：${result.width}×${result.height}${outFile ? ` → ${outFile}` : ''}`)
  }

  if (action === 'edit') {
    const jobId = positionals[0]
    if (!jobId) throw new UsageError('缺少画室任务编号。')
    const itemId = String(values.item ?? '').trim()
    if (!itemId) throw new UsageError('缺少图片编号：请使用 --item <id> 指定要改的图片。')
    const instruction = String(values.instruction ?? '').trim()
    if (!instruction) throw new UsageError('请使用 --instruction "..." 写一句改法。')
    const mode = String(values['edit-mode'] ?? 'rewrite').trim().toLowerCase() || 'rewrite'
    if (!['rewrite', 'inpaint'].includes(mode)) throw new UsageError('改图方式只能是 rewrite 或 inpaint。')
    let mask = ''
    if (mode === 'inpaint') {
      const maskFile = String(values['mask-file'] ?? '').trim()
      if (!maskFile) throw new UsageError('局部重绘需要 --mask-file <蒙版 PNG 路径>。')
      let buf
      try { buf = await readFile(maskFile) } catch (err) {
        if (err?.code === 'ENOENT') throw new UsageError(`找不到蒙版文件：${maskFile}`)
        throw err
      }
      if (!buf.length) throw new UsageError('蒙版文件内容为空。')
      if (buf.length > 24 * 1024 * 1024) throw new UsageError('蒙版文件过大，请压缩到 24MB 以内。')
      mask = `data:image/png;base64,${buf.toString('base64')}`
    }
    const settings = await readSettings(root)
    const store = new Store(root)
    let result
    try {
      result = await editStudioItem(
        { store, root, env, settings, fetchImpl: io.fetchImpl, ownerId: null, hostLabel: 'cli' },
        { id: jobId, itemId, instruction, mode, mask },
      )
    } catch (err) {
      if (err?.status && err.status < 500) throw new UsageError(err.message)
      throw err
    }
    const files = []
    if (values.out) {
      const img = await readStudioItemImage(root, result.job.id, itemId, result.job)
      const outDir = String(values.out)
      await mkdir(outDir, { recursive: true })
      const target = join(outDir, `studio-${result.job.id.slice(0, 8)}-${String((result.item?.index ?? 0) + 1).padStart(2, '0')}.${img.ext}`)
      await writeFile(target, img.buffer)
      files.push(target)
    }
    const payload = { job: result.job, item: result.item, files }
    const historyCount = Array.isArray(result.item?.history) ? result.item.history.length : 0
    const human = `已改图（${mode === 'inpaint' ? '局部重绘' : '整图改写'}）：${result.item?.title || result.item?.id || itemId}，历史版本 ${historyCount} 个`
      + (files.length ? `\n已导出：\n${files.map(f => `  ${f}`).join('\n')}` : '')
    return emitSuccess(io, values.json, payload, human)
  }

  if (action === 'retry') {
    const jobId = positionals[0]
    if (!jobId) throw new UsageError('缺少画室任务编号。')
    const settings = await readSettings(root)
    await retryStudioJob({ root, jobId, itemId: values.item || null, all: values.item ? false : true, settings, fetchImpl: io.fetchImpl, env, hostLabel: 'cli' })
    await waitForStudioIdle(root)
    const job = await readStudioJob(root, jobId)
    const files = await exportStudioImages(root, job, values.out)
    return emitSuccess(io, values.json, { job, files }, studioJobHuman(job))
  }

  if (action === 'continue') {
    const jobId = positionals[0]
    if (!jobId) throw new UsageError('缺少画室任务编号。')
    const settings = await readSettings(root)
    await continueStudioJob({ root, jobId, settings, fetchImpl: io.fetchImpl, env, hostLabel: 'cli' })
    await waitForStudioIdle(root)
    const job = await readStudioJob(root, jobId)
    const files = await exportStudioImages(root, job, values.out)
    return emitSuccess(io, values.json, { job, files }, studioJobHuman(job))
  }

  if (action === 'cancel') {
    const jobId = positionals[0]
    if (!jobId) throw new UsageError('缺少画室任务编号。')
    const job = await cancelStudioJob({ root, jobId })
    return emitSuccess(io, values.json, { job }, studioJobHuman(job))
  }

  throw new UsageError(`未知的 studio 子命令：${action}（支持 plan、options、catalog、sync-pack、single、series、comic、list、show、apply、edit、stitch、retry、continue、cancel）`)
}

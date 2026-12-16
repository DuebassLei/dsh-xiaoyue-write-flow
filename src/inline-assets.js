import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { generateCoverImage } from './cover.js'
import { INLINE_IMAGE_SIZES, acceptsReferenceImage } from './cover-options.js'
import { STYLE_REFERENCE_DIRECTIVE } from './cover-prompt.js'
import { readCustomInlineStyleReferenceDataUrl } from './custom-inline-styles.js'
import { loadInlineStyle } from './inline-skill.js'

const PNG_SIGNATURE = '89504e470d0a1a0a'
const MAX_IMAGE = 24 * 1024 * 1024

const KIND_PROMPTS = {
  concept: 'Use a centered concept with 3–5 surrounding elements. Connect them with clear directional lines so the composition explains the concept rather than decorating it.',
  flow: 'Use a left-to-right sequence or an explicit loop. Show every step in reading order with unambiguous directional arrows and no crossing lines.',
  comparison: 'Use balanced left and right groups with the same comparison dimensions on both sides. Make the key difference immediately legible.',
  architecture: 'Use a layered or grouped system diagram. Keep module responsibilities short and show the primary data or control flow from top to bottom.',
}

const TEXT_ONLY_DIAGRAM_DIRECTIVE = 'Draw a fresh 16:9 flat vector explanatory diagram purely from text. Render the title and outline below strictly as diagram text labels, cards, icons, and arrows.'
const TEXT_ONLY_CONTENT_GUARD = 'Standalone text-to-image diagram task: generate a brand-new 16:9 diagram illustration from scratch. Any action words or media terms below (such as editing, modifying, video, assets, or revision loops) are strictly literal text labels printed inside diagram nodes and arrows — draw the flowchart or diagram itself directly.'

export function buildInlineDiagramPrompt(diagram, selected, { referenceImage = null } = {}) {
  if (!Object.hasOwn(KIND_PROMPTS, diagram?.kind)) throw Object.assign(new Error('插图类型无效。'), { status: 400 })
  return [
    referenceImage ? STYLE_REFERENCE_DIRECTIVE : TEXT_ONLY_DIAGRAM_DIRECTIVE,
    selected.content,
    ...(selected.guidance ? ['STYLE USAGE GUIDANCE:', selected.guidance] : []),
    'Create one 16:9 landscape explanatory diagram. Use large, short Simplified Chinese labels (2–6 characters where possible), established English technical terms only when necessary, and generous clear space around every label.',
    KIND_PROMPTS[diagram.kind],
    ...(!referenceImage ? [TEXT_ONLY_CONTENT_GUARD] : []),
    `Diagram title: ${String(diagram.title ?? '').replace(/[\r\n]+/g, ' ').slice(0, 60)}`,
    `Diagram text labels and steps to visualize:\n${String(diagram.brief ?? '').slice(0, 1500)}`,
    'Use only facts, nodes, labels and relationships stated above. Do not invent numbers, prices, brands, logos, people, interface screenshots, URLs, file paths, or extra annotations. Do not add decorative paragraphs or a footer slogan. Keep all diagram edges and labels comfortably inside the canvas frame without clipping.',
  ].join('\n\n')
}

async function resolveInlineStyle(style, { skillsDir, storeRoot } = {}) {
  const selected = await loadInlineStyle(style, skillsDir, { storeRoot })
  const referenceImage = storeRoot && selected.source === 'custom' && selected.useStyleReference
    ? await readCustomInlineStyleReferenceDataUrl(storeRoot, selected.id)
    : null
  return { selected, referenceImage }
}

export async function inlineDiagramPrompt(diagram, style, { skillsDir, storeRoot } = {}) {
  const { selected, referenceImage } = await resolveInlineStyle(style, { skillsDir, storeRoot })
  return buildInlineDiagramPrompt(diagram, selected, { referenceImage })
}

export async function generateInlineImage(diagram, { style, provider, model, apiKey, baseUrl = '', compat = null, skillsDir, storeRoot }, fetchImpl = fetch) {
  if (!Object.hasOwn(INLINE_IMAGE_SIZES, provider)) {
    throw Object.assign(new Error('请选择有效的生图提供方。'), { status: 400 })
  }
  const resolved = await resolveInlineStyle(style, { skillsDir, storeRoot })
  const { selected } = resolved
  const referenceImage = acceptsReferenceImage(provider, { compatEdits: compat?.edits === true }) ? resolved.referenceImage : null
  const prompt = buildInlineDiagramPrompt(diagram, selected, { referenceImage })
  const options = {
    apiKey, model, referenceImage, format: 'png', resolution: INLINE_IMAGE_SIZES[provider],
    // 自定义接口沿用 compat.coverSize / inlineSize 设置（历史行为），不传固定尺寸覆盖。
    ...(provider === 'openai-compat' ? {} : { size: INLINE_IMAGE_SIZES[provider] }),
    subject: '插图',
    ...(storeRoot ? { storeRoot } : {}),
    ...(baseUrl ? { baseUrl } : {}),
    ...(compat ? { compat } : {}),
    ...(provider === 'gemini' || compat ? { aspectRatio: '16:9' } : {}),
  }
  return generateCoverImage(provider, prompt, options, fetchImpl)
}

export async function saveInlineImage(root, image) {
  if (!Buffer.isBuffer(image) || image.length > MAX_IMAGE || image.toString('hex', 0, 8) !== PNG_SIGNATURE) {
    throw new Error('插图保存失败：需要不超过 24 MB 的有效 PNG 图片。')
  }
  const dir = join(root, 'inline-images')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const id = randomUUID()
  const output = join(dir, `${id}.png`)
  const temporary = join(dir, `.${id}.tmp`)
  try {
    await writeFile(temporary, image, { mode: 0o600 })
    await rename(temporary, output)
    return id
  } catch (err) {
    await rm(temporary, { force: true }).catch(() => {})
    throw Object.assign(new Error(`插图保存失败：${err.message}`), { cause: err })
  }
}

export function readInlineImage(root, id, format = 'png') {
  if (!/^[a-f0-9-]{36}$/.test(id ?? '') || format !== 'png') throw new Error('无效的插图资产。')
  return readFile(join(root, 'inline-images', `${id}.png`))
}

export const MAX_INLINE_HISTORY = 5

export function inlineDiagramAssetEntries(diagrams) {
  const seen = new Set()
  const entries = []
  const push = (assetId, format = 'png') => {
    if (!/^[a-f0-9-]{36}$/.test(assetId ?? '') || format !== 'png' || seen.has(assetId)) return
    seen.add(assetId)
    entries.push({ assetId, format: 'png' })
  }
  for (const item of diagrams ?? []) {
    if (!item) continue
    push(item.assetId, item.format ?? 'png')
    for (const version of item.history ?? []) {
      if (version) push(version.assetId, version.format ?? 'png')
    }
  }
  return entries
}

export function recordInlineDiagramVersion(record, entry, allDiagrams = [record]) {
  const now = entry.generatedAt ?? new Date().toISOString()
  const baseHistory = Array.isArray(record.history) && record.history.length
    ? record.history.filter(item => item?.assetId)
    : record.assetId
      ? [{
          assetId: record.assetId,
          format: record.format ?? 'png',
          style: record.style,
          styleName: record.styleName,
          provider: record.provider,
          model: record.model,
          generatedAt: record.generatedAt ?? null,
          ...(record.publicUrl ? { publicUrl: record.publicUrl } : {}),
        }]
      : []
  const nextEntry = {
    assetId: entry.assetId,
    format: entry.format ?? 'png',
    style: entry.style ?? record.style,
    styleName: entry.styleName ?? record.styleName,
    provider: entry.provider ?? record.provider,
    model: entry.model ?? record.model,
    generatedAt: now,
    ...(entry.publicUrl ? { publicUrl: entry.publicUrl } : {}),
  }
  const merged = [...baseHistory.filter(item => item.assetId !== nextEntry.assetId), nextEntry]
  const overflow = merged.length > MAX_INLINE_HISTORY ? merged.slice(0, merged.length - MAX_INLINE_HISTORY) : []
  record.history = merged.slice(-MAX_INLINE_HISTORY)
  Object.assign(record, {
    assetId: nextEntry.assetId,
    format: nextEntry.format,
    style: nextEntry.style,
    styleName: nextEntry.styleName,
    provider: nextEntry.provider,
    model: nextEntry.model,
    generatedAt: now,
  })
  const referenced = new Set(inlineDiagramAssetEntries(allDiagrams).map(item => item.assetId))
  return overflow.filter(item => !referenced.has(item.assetId))
}

function inlineAssetIds(diagrams) {
  return new Set(inlineDiagramAssetEntries(diagrams).map(item => item.assetId))
}

export async function removeInlineImageFiles(root, diagrams) {
  const ids = [...inlineAssetIds(diagrams)]
  const results = await Promise.allSettled(ids.map(id => rm(join(root, 'inline-images', `${id}.png`), { force: true, maxRetries: 5, retryDelay: 30 })))
  const removed = []
  const failed = []
  for (let i = 0; i < ids.length; i++) {
    const assetId = ids[i]
    const result = results[i]
    if (result.status === 'fulfilled') removed.push({ assetId, format: 'png' })
    else failed.push({ assetId, format: 'png', error: result.reason?.message || '删除失败' })
  }
  return { ok: failed.length === 0, removed, failed }
}

export async function removeInlineImages(root, diagrams) {
  const { ok } = await removeInlineImageFiles(root, diagrams)
  return ok
}

export async function removeOrphanInlineImages(root, articles) {
  const referenced = inlineAssetIds((articles ?? []).flatMap(article => article.inlineDiagrams ?? []))
  let entries
  try {
    entries = await readdir(join(root, 'inline-images'), { withFileTypes: true })
  } catch (err) {
    if (err.code === 'ENOENT') return true
    throw err
  }
  const orphaned = entries.filter(entry => {
    if (!entry.isFile()) return false
    if (/^\.[a-f0-9-]{36}\.tmp$/.test(entry.name)) return true
    return /^[a-f0-9-]{36}\.png$/.test(entry.name) && !referenced.has(entry.name.slice(0, -4))
  })
  const results = await Promise.allSettled(orphaned.map(entry => rm(join(root, 'inline-images', entry.name), { force: true })))
  return results.every(result => result.status === 'fulfilled')
}

export async function readInlineAsset(root, article, diagramId, assetId) {
  const diagram = article.inlineDiagrams?.find(item => item.id === diagramId)
  const matchesCurrent = Boolean(diagram && diagram.assetId === assetId && (diagram.format ?? 'png') === 'png')
  const matchesHistory = Boolean(diagram?.history?.some(item => item?.assetId === assetId && (item.format ?? 'png') === 'png'))
  if (!matchesCurrent && !matchesHistory) {
    throw Object.assign(new Error('这篇文章没有这张插图。'), { status: 404 })
  }
  return readInlineImage(root, assetId, 'png')
}

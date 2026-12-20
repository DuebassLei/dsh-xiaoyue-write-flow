import { generateCoverImage } from './cover.js'
import { findBlocked, loadCoverBlocklist } from './cover-prompt.js'
import { COVER_MODELS, COVER_RESOLUTIONS, providerMeta } from './cover-options.js'
import { hasImageProviderAuth, readSettings } from './settings.js'
import { normalizeStudioRatio } from './studio-options.js'
import {
  buildStudioProviderOptions, detectStudioImageFormat, formatStudioError, resolveRunConfig, toDataUrl,
} from './studio-runner.js'
import { listStudioJobs, readStudioItemImage } from './studio-store.js'

const badRequest = message => Object.assign(new Error(message), { status: 400 })
const HISTORY_BYTES = 12 * 1024 * 1024

function selectModel(value, settings) {
  if (value == null || value === '') return {}
  if (typeof value !== 'string') throw badRequest('生图模型格式不正确。')
  const key = value.trim()
  if (!key) return {}
  const choices = [...COVER_MODELS]
  if (settings.compatModel) choices.push({ id: settings.compatModel, provider: 'openai-compat' })
  // 同名模型可能分别走订阅和 API，优先使用 provider:id 明确选择服务。
  const matches = choices.filter(({ provider, id }) => `${provider}:${id}` === key || id === key)
  const selected = matches.length === 1 ? matches[0] : matches.find(m => m.provider === settings.coverProvider)
  if (!selected) throw badRequest('请从画室可用的生图模型中选择。')
  return { provider: selected.provider, model: selected.id }
}

export async function generatePromptPreview(root, body, fetchImpl, env = null) {
  if (typeof body?.prompt !== 'string' || !body.prompt.trim()) throw badRequest('请填写提示词。')
  if (findBlocked(await loadCoverBlocklist(), body.prompt)) throw badRequest('提示词含有图室限制的内容，请调整后重试。')
  const ratio = normalizeStudioRatio(body.ratio)
  const resolution = body.quality ?? '2K'
  if (!COVER_RESOLUTIONS.includes(resolution)) throw badRequest('不支持的生图清晰度。')
  const settings = await readSettings(root)
  const recipe = { ...selectModel(body.model, settings), resolution }
  const run = await resolveRunConfig({ settings, env, recipe })
  if (!await hasImageProviderAuth(root, settings, run.provider, env)) {
    throw badRequest(providerMeta(run.provider).missingKeyError)
  }
  const options = buildStudioProviderOptions({ ...run, ratio, referenceImages: [], storeRoot: root })
  try {
    const buffer = await generateCoverImage(run.provider, body.prompt, options, fetchImpl)
    const format = detectStudioImageFormat(buffer)
    if (!format) throw new Error('生成结果不是有效的图片。')
    return { dataUrl: toDataUrl(`image/${format}`, buffer) }
  } catch (err) {
    throw Object.assign(new Error(formatStudioError(err, run.config.apiKey)), { status: 502 })
  }
}

export async function promptHistory(root) {
  const items = []
  let remaining = HISTORY_BYTES - Buffer.byteLength('{"items":[]}')
  for (const job of await listStudioJobs(root)) {
    for (const item of job.items.slice().reverse()) {
      if (item.status !== 'succeeded' || !item.file) continue
      const image = await readStudioItemImage(root, job.id, item.id, job).catch(() => null)
      if (!image) continue
      const { mimeType, buffer } = image
      const entry = { name: item.title || job.title, dataUrl: `data:${mimeType};base64,`, prompt: item.prompt || '' }
      const bytes = Buffer.byteLength(JSON.stringify(entry)) + 4 * Math.ceil(buffer.length / 3) + (items.length ? 1 : 0)
      if (bytes > remaining) {
        if (items.length) return { items }
        continue
      }
      entry.dataUrl += buffer.toString('base64')
      items.push(entry)
      remaining -= bytes
      if (items.length === 12) return { items }
    }
  }
  return { items }
}

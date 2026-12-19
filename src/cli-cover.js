// CLI 封面命令：cover 生图与提示词模式的处理逻辑。


import { resolveCoverStyle, listCoverStyles, resolveCoverReferenceImage } from './custom-cover-styles.js'
import { COVER_RESOLUTIONS, COVER_FORMATS, COVER_PROVIDERS, providerFormats, providerMeta } from './cover-options.js'
import { readSettings, imageProviderConfig, hasImageProviderAuth } from './settings.js'
import { splitMarkdown } from './article.js'
import { basename, join } from 'node:path'
import { buildCoverPromptRequest } from './cover-prompt.js'
import { coverPrompt, generateCoverImage, saveCover, readCover } from './cover.js'
import { parseSubcommandArgs, LLM_OPTIONS, emitSuccess, UsageError, assertPositionals, resolveDataDir, readTextFile, resolveCtx, writeOutFile } from './cli-shared.js'
import { SUB_HELP } from './cli-help.js'



export async function handleCover(argv, io, secrets) {
  const { values, positionals } = parseSubcommandArgs(argv, {
    ...LLM_OPTIONS,
    style: { type: 'string', default: 'classic' },
    resolution: { type: 'string', default: '2K' },
    format: { type: 'string', default: 'png' },
    provider: { type: 'string' },
    out: { type: 'string' },
    'prompt-only': { type: 'boolean', default: false },
    'prompt-file': { type: 'string' },
  })
  if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.cover }, SUB_HELP.cover)
  const usage = '用法：dsh-xiaoyue-write-flow cover <file.md|-> [--style <id>] [--prompt-only] | dsh-xiaoyue-write-flow cover --prompt-file <file|-> [--out <file>]'
  if (values['prompt-only'] && values['prompt-file']) {
    throw new UsageError('--prompt-only 和 --prompt-file 不能同时使用。')
  }
  assertPositionals(positionals, 1, usage)
  const file = positionals[0]
  if (!values['prompt-file'] && !file) throw new UsageError(usage)
  const dataDir = resolveDataDir(values, io.env)
  const resolvedStyle = await resolveCoverStyle(dataDir, values.style)
  if (!resolvedStyle) {
    const { styles } = await listCoverStyles(dataDir)
    throw new UsageError(`不支持的封面风格：${values.style}（可选：${styles.map(s => s.id).join(', ')}）`)
  }
  if (!COVER_RESOLUTIONS.includes(values.resolution)) {
    throw new UsageError(`不支持的分辨率：${values.resolution}（可选：${COVER_RESOLUTIONS.join(', ')}）`)
  }
  if (!COVER_FORMATS.includes(values.format)) {
    throw new UsageError(`不支持的图片格式：${values.format}（可选：${COVER_FORMATS.join(', ')}）`)
  }
  const settings = await readSettings(dataDir)
  const provider = values.provider ?? settings.coverProvider ?? 'ark'
  if (!COVER_PROVIDERS.some(p => p.id === provider)) {
    throw new UsageError(`不支持的封面提供方：${provider}（可选：${COVER_PROVIDERS.map(p => p.id).join('、')}）`)
  }
  if (!values['prompt-only'] && !providerFormats(provider).includes(values.format)) {
    throw new UsageError(`提供方 ${provider} 仅支持格式：${providerFormats(provider).join(', ')}`)
  }
  const { referenceImage, referenceKind } = await resolveCoverReferenceImage(dataDir, resolvedStyle, settings, provider)
  const customStyle = resolvedStyle.source === 'custom' ? resolvedStyle : null

  let prompt
  if (values['prompt-file']) {
    prompt = (await readTextFile(values['prompt-file'], '封面提示词文件', io)).trim()
    if (!prompt) throw new UsageError('封面提示词文件为空。')
  } else {
    const markdown = await readTextFile(file, 'Markdown 文件', io)
    const parsed = splitMarkdown(markdown)
    const title = parsed.title || (file === '-' ? '未命名文章' : basename(file, '.md'))
    if (values['prompt-only']) {
      const req = await buildCoverPromptRequest(title, markdown, resolvedStyle.id, settings.persona, {
        hasReference: referenceKind === 'portrait',
        customStyle,
      })
      return emitSuccess(io, values.json, {
        style: req.style,
        styleName: resolvedStyle.name,
        title: req.title,
        promptOnly: true,
        slots: req.slots,
        template: req.template,
        fragments: req.fragments,
        personSegments: req.personSegments,
        system: req.system,
        user: req.user,
      }, `${req.system}\n\n---\n\n${req.user}`)
    }
    const ctx = resolveCtx(io, values, secrets)
    prompt = await coverPrompt(ctx, title, markdown, resolvedStyle.id, settings.persona, {
      hasReference: referenceKind === 'portrait',
      referenceKind,
      customStyle,
    })
  }

  const meta = providerMeta(provider)
  const config = imageProviderConfig(settings, provider, io.env)
  const apiKey = config.apiKey.trim()
  if (apiKey) secrets.push(apiKey)
  if (!(await hasImageProviderAuth(dataDir, settings, provider, io.env))) {
    throw new UsageError(meta.authMode === 'subscription'
      ? meta.missingKeyError
      : `缺少 ${provider} 生图 API Key，请设置环境变量 ${meta.envKey} 或在工作区设置中保存。`)
  }
  const { model, compat } = config
  const baseUrl = config.baseUrl.trim()
  const rawImage = await generateCoverImage(provider, prompt, {
    apiKey, model, resolution: values.resolution, format: values.format, referenceImage, baseUrl, compat, storeRoot: dataDir,
  }, io.fetchImpl)
  const id = await saveCover(dataDir, rawImage, values.format)
  const savedPath = join(dataDir, 'covers', `${id}.${values.format}`)
  if (values.out) {
    const cropped = await readCover(dataDir, id, values.format)
    await writeOutFile(values.out, cropped)
  }
  return emitSuccess(io, values.json, {
    id,
    style: values.style,
    provider,
    format: values.format,
    resolution: meta.fixedResolution ? null : values.resolution,
    savedPath,
    out: values.out ?? null,
    prompt,
  }, `已生成封面：${values.out ?? savedPath}`)
}

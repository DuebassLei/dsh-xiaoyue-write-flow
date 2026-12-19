// CLI 排版与检测命令：layout、svg-card、detect 的处理逻辑。


import { STYLES, THEMES, checkBanner, resolveLayoutPreferences, renderLayout, SVG_CARD_KINDS, renderSvgCard, detectionText } from './layout.js'
import { readSettings } from './settings.js'
import { DEFAULT_ENDPOINT, detect, mapSegments } from './zhuque.js'
import { createArticle } from './article.js'
import { analyzeSyntaxMetrics } from './syntax-metrics.js'
import { parseSubcommandArgs, emitSuccess, assertPositionals, UsageError, resolveDataDir, readTextFile, readJsonFile, writeOutFile } from './cli-shared.js'
import { SUB_HELP } from './cli-help.js'



export const ENV_ZHUQUE_KEY = ['ZHUQUE', 'API', 'KEY'].join('_')


export async function handleLayout(argv, io) {
  const { values, positionals } = parseSubcommandArgs(argv, {
    style: { type: 'string' },
    theme: { type: 'string' },
    banner: { type: 'string' },
    'follow-card': { type: 'boolean', default: false },
    out: { type: 'string' },
  })
  if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.layout }, SUB_HELP.layout)
  const usage = '用法：dsh-xiaoyue-write-flow layout <file.md|-> [--style <id>] [--theme <id>] [--banner <spec.json>] [--follow-card] [--out <file.html>]'
  assertPositionals(positionals, 1, usage)
  const file = positionals[0]
  if (!file) throw new UsageError(usage)
  if (values.style && !STYLES.includes(values.style)) {
    throw new UsageError(`不支持的排版风格：${values.style}（可选：${STYLES.join(', ')}）`)
  }
  if (values.theme && !THEMES.includes(values.theme)) {
    throw new UsageError(`不支持的配色主题：${values.theme}（可选：${THEMES.join(', ')}）`)
  }
  if (file === '-' && values.banner === '-') {
    throw new UsageError('正文和 --banner 不能同时从标准输入 - 读取。')
  }
  const dataDir = resolveDataDir(values, io.env)
  const [markdown, settings, bannerSpec] = await Promise.all([
    readTextFile(file, 'Markdown 文件', io),
    readSettings(dataDir),
    values.banner ? readJsonFile(values.banner, '横幅规格 JSON', io) : Promise.resolve(null),
  ])
  let bannerWarnings = []
  if (bannerSpec !== null) {
    if (!bannerSpec || typeof bannerSpec !== 'object' || Array.isArray(bannerSpec)) {
      throw new UsageError('横幅规格必须是 JSON 对象（请参考 skills/banner.md）。')
    }
    bannerWarnings = await checkBanner(bannerSpec)
    const fatal = bannerWarnings.find(w => w.startsWith('规格画不出来'))
    if (fatal) throw new UsageError(`横幅规格无效：${fatal}`)
  }
  const prefs = resolveLayoutPreferences(settings)
  const style = values.style ?? prefs.style
  const theme = values.theme ?? prefs.theme
  const { html, report } = await renderLayout(markdown, {
    style,
    theme,
    banner: bannerSpec ?? undefined,
    followCard: values['follow-card'],
    brand: settings.brand,
  })
  if (values.out) await writeOutFile(values.out, html)
  const payload = {
    style,
    theme,
    out: values.out ?? null,
    chars: html.length,
    report,
    ...(bannerSpec ? { bannerWarnings } : {}),
    ...(values.out ? {} : { html }),
  }
  const text = values.out
    ? `已生成排版页面：${values.out}（${style} · ${theme}，${html.length} 字符）${report ? `\n${report}` : ''}`
    : html
  return emitSuccess(io, values.json, payload, text)
}


export async function handleSvgCard(argv, io) {
  const { values, positionals } = parseSubcommandArgs(argv, {
    title: { type: 'string' },
    line: { type: 'string', multiple: true },
    'lines-file': { type: 'string' },
    style: { type: 'string', default: 'std' },
    theme: { type: 'string', default: 'orange' },
    out: { type: 'string' },
  })
  if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP['svg-card'] }, SUB_HELP['svg-card'])
  const usage = '用法：dsh-xiaoyue-write-flow svg-card <kind> --title <标题> (--line <条目>... | --lines-file <文件|->) [--style <id>] [--theme <id>] [--out <file.html>]'
  assertPositionals(positionals, 1, usage)
  const kind = positionals[0]
  if (!kind || !values.title) throw new UsageError(usage)
  if (!SVG_CARD_KINDS.includes(kind)) {
    throw new UsageError(`不支持的 SVG 卡片类型：${kind}（可选：${SVG_CARD_KINDS.join(', ')}）`)
  }
  if (!STYLES.includes(values.style)) throw new UsageError(`不支持的风格：${values.style}`)
  if (!THEMES.includes(values.theme)) throw new UsageError(`不支持的配色：${values.theme}`)
  let lines = Array.isArray(values.line) ? [...values.line] : []
  if (values['lines-file']) {
    const raw = await readTextFile(values['lines-file'], '条目文件', io)
    lines.push(...raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean))
  }
  if (!lines.length) throw new UsageError('请至少通过 --line 或 --lines-file 提供一条卡片内容。')
  const { html, report } = await renderSvgCard(
    { kind, title: values.title, lines },
    { style: values.style, theme: values.theme },
  )
  if (values.out) await writeOutFile(values.out, html)
  const payload = { kind, title: values.title, style: values.style, theme: values.theme, out: values.out ?? null, report, html }
  const text = values.out ? `已生成 SVG 动画卡：${values.out}` : html
  return emitSuccess(io, values.json, payload, text)
}


export async function handleDetect(argv, io, secrets) {
  const { values, positionals } = parseSubcommandArgs(argv, {
    key: { type: 'string' },
    endpoint: { type: 'string' },
  })
  if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.detect }, SUB_HELP.detect)
  const usage = '用法：dsh-xiaoyue-write-flow detect <file.md|-> [--key <key>] [--endpoint <url>]'
  assertPositionals(positionals, 1, usage)
  const file = positionals[0]
  if (!file) throw new UsageError(usage)
  const dataDir = resolveDataDir(values, io.env)
  const [markdown, settings] = await Promise.all([readTextFile(file, 'Markdown 文件', io), readSettings(dataDir)])
  const key = String(values.key ?? io.env[ENV_ZHUQUE_KEY] ?? settings.zhuqueKey ?? '').trim()
  if (key) secrets.push(key)
  if (!key) throw new UsageError(`缺少朱雀 API Key，请通过 --key、环境变量 ${ENV_ZHUQUE_KEY} 或工作区设置配置。`)
  const endpoint = String(values.endpoint ?? settings.zhuqueEndpoint ?? DEFAULT_ENDPOINT).trim() || DEFAULT_ENDPOINT
  const article = createArticle({ markdown })
  const text = await detectionText(markdown, settings.fixedLines)
  const metrics = analyzeSyntaxMetrics(text)
  const result = await detect(text, { key, endpoint, fetchImpl: io.fetchImpl })
  const mapped = mapSegments(article, result.segments)
  const flaggedSegments = result.segments
    .map((seg, idx) => ({
      order: seg.order,
      label: seg.label,
      conf: seg.conf,
      text: seg.text,
      blocks: mapped.segmentBlocks[idx] ?? [],
    }))
    .filter(seg => seg.label !== 0)
    .sort((a, b) => {
      const rankA = a.label === 1 ? 2 : 1
      const rankB = b.label === 1 ? 2 : 1
      if (rankB !== rankA) return rankB - rankA
      return b.conf - a.conf
    })
  const payload = {
    overall: result.overall,
    flagged: mapped.segments,
    flaggedSegments,
    metrics,
    coveredBlocks: mapped.covered.size,
    totalBlocks: article.blocks.length,
    tokens: result.tokens,
  }
  const human = `朱雀检测完成：标红 ${mapped.segments.length} 段` + (result.overall ? `（人工 ${result.overall.human}% / 疑似 ${result.overall.suspect}% / AI ${result.overall.ai}%）` : '')
  return emitSuccess(io, values.json, payload, human)
}

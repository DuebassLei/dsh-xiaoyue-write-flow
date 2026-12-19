// CLI 一稿多发命令：derive markdown/thread/xhs 的处理逻辑及小红书辅助函数。


import { MARKDOWN_TARGETS, THREAD_VARIANTS, threadClipboardText, normalizeXhsTweaks, xhsNewspicContent, computeNewspicCardKey, DERIVE_LIMITS, xhsClipboardText } from './derive-shared.js'
import { Store, JsonStore } from './store.js'
import { readSettings } from './settings.js'
import { toPortableMarkdown } from './derive-markdown.js'
import { prepareDerivePrompt, generateDerivative, articleSourceHash, extractArticleImages, applyXhsDerivative, xhsRunsView, selectXhsRun, syncActiveXhsRun, recordXhsNewspicPush } from './derive.js'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { XHS_DESIGN_STYLE_OPTIONS, resolveXhsStyleKit, isStandardShanshui, resolveXhsDesignPromptOption } from './xhs-style-kits.js'
import { XHS_STYLE_PRESETS, DEFAULT_XHS_TWEAKS } from '../client/xhs-card-html.js'
import { XHS_DECOR_PRESETS, XHS_DECOR_SCOPES } from '../client/xhs-card-decor.js'
import { createArticle } from './article.js'
import { alpineReferenceFor } from './xhs-alpine-layouts.js'
import { exportXhsDeckToDir } from './xhs-cli-export.js'
import { join, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { pushWechatNewspicDraft } from './wechat.js'
import { resolveStandaloneLlmConfig } from './cli-llm.js'
import { splitSubAction, parseSubcommandArgs, emitSuccess, assertPositionals, UsageError, resolveDataDir, writeOutFile, writeLine, LLM_OPTIONS, resolveCtx, readTextFile, readJsonFile, ENV_WECHAT_APP_ID, ENV_WECHAT_APP_SECRET } from './cli-shared.js'
import { SUB_HELP } from './cli-help.js'
import { resolveMpAccount } from './cli-settings.js'



export async function handleDerive(argv, io, secrets) {
  const { action, rest } = splitSubAction(argv)
  if (!action) {
    const { values } = parseSubcommandArgs(rest)
    return emitSuccess(io, values.json, { help: SUB_HELP.derive }, SUB_HELP.derive)
  }
  if (action === 'markdown') {
    const { values, positionals } = parseSubcommandArgs(rest, {
      target: { type: 'string', default: 'blog' },
      out: { type: 'string' },
    })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.derive }, SUB_HELP.derive)
    const usage = '用法：dsh-xiaoyue-write-flow derive markdown <articleId> [--target zhihu|juejin|blog] [--out <file.md>]'
    assertPositionals(positionals, 1, usage)
    const id = positionals[0]
    if (!id) throw new UsageError(usage)
    if (!MARKDOWN_TARGETS.includes(values.target)) {
      throw new UsageError(`不支持的导出目标：${values.target}（可选：${MARKDOWN_TARGETS.join(', ')}）`)
    }
    const dataDir = resolveDataDir(values, io.env)
    const store = new Store(dataDir)
    const [state, settings] = await Promise.all([store.read(), readSettings(dataDir)])
    const article = state.articles.find(a => a.id === id)
    if (!article) throw Object.assign(new Error(`找不到稿件：${id}`), { status: 404 })
    const result = toPortableMarkdown(article, { target: values.target, fixedLines: settings.fixedLines })
    if (values.out) {
      await writeOutFile(values.out, result.markdown)
      const warnText = result.warnings.length ? `\n提醒：\n${result.warnings.map(w => `- ${w}`).join('\n')}` : ''
      return emitSuccess(io, values.json, { id: article.id, target: values.target, out: values.out, ...result }, `已导出通用 Markdown：${values.out}${warnText}`)
    }
    if (!values.json && result.warnings.length) {
      for (const warning of result.warnings) writeLine(io.stderr, `提醒：${warning}`)
    }
    return emitSuccess(io, values.json, { id: article.id, target: values.target, out: null, ...result }, result.markdown.replace(/\n$/, ''))
  }
  if (action === 'xhs') {
    return await handleDeriveXhs(rest, io, secrets)
  }
  if (action === 'thread') {
    const platform = 'thread'
    const { values, positionals } = parseSubcommandArgs(rest, {
      ...LLM_OPTIONS,
      variant: { type: 'string', default: 'jike' },
      force: { type: 'boolean', default: false },
      'prompt-only': { type: 'boolean', default: false },
    })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.derive }, SUB_HELP.derive)
    const usage = '用法：dsh-xiaoyue-write-flow derive thread <articleId> [--variant jike|x] [--force] [--prompt-only]'
    assertPositionals(positionals, 1, usage)
    const id = positionals[0]
    if (!id) throw new UsageError(usage)
    if (!THREAD_VARIANTS.includes(values.variant)) {
      throw new UsageError(`不支持的串推平台：${values.variant}（可选：${THREAD_VARIANTS.join(', ')}）`)
    }
    const dataDir = resolveDataDir(values, io.env)
    const store = new Store(dataDir)
    if (values['prompt-only']) {
      const state = await store.read()
      const article = state.articles.find(a => a.id === id)
      if (!article) throw Object.assign(new Error(`找不到稿件：${id}`), { status: 404 })
      const prepared = await prepareDerivePrompt(article, { platform, variant: values.variant, root: dataDir })
      const payload = {
        promptOnly: true,
        id: article.id,
        platform,
        variant: prepared.variant,
        system: prepared.system,
        user: prepared.user,
      }
      return emitSuccess(io, values.json, payload, `${prepared.system}\n\n---\n\n${prepared.user}`)
    }
    const ctx = resolveCtx(io, values, secrets)
    const record = await generateDerivative(ctx, store, {
      id,
      platform,
      variant: values.variant,
      confirmOverwrite: values.force,
      root: dataDir,
    })
    const warnText = record.warnings?.length ? `\n\n提醒：\n${record.warnings.map(w => `- ${w}`).join('\n')}` : ''
    const human = `${threadClipboardText(record.payload.posts)}${warnText}`
    return emitSuccess(io, values.json, { id, ...record }, human)
  }
  throw new UsageError(`未知的 derive 子命令：${action}（支持 markdown、thread、xhs）`)
}


export async function readReferenceImageDataUrl(filePath) {
  let buf
  try {
    buf = await readFile(filePath)
  } catch (err) {
    throw new UsageError(`无法读取参考图「${filePath}」：${err.message}`)
  }
  const lower = String(filePath).toLowerCase()
  let mime = 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) mime = 'image/jpeg'
  else if (lower.endsWith('.webp')) mime = 'image/webp'
  else if (lower.endsWith('.gif')) mime = 'image/gif'
  else if (!lower.endsWith('.png')) {
    throw new UsageError(`参考图仅支持 PNG/JPEG/WebP/GIF 格式：${filePath}`)
  }
  return `data:${mime};base64,${buf.toString('base64')}`
}


export function buildXhsOptionsCatalog() {
  const styles = XHS_DESIGN_STYLE_OPTIONS.map(({ id, label, tagline }) => ({ id, label, tagline }))
  const themes = XHS_STYLE_PRESETS.map(({ id, label, desc, accent, bg }) => ({ id, label, desc, accent, bg }))
  const decors = XHS_DECOR_PRESETS.map(({ id, label, desc }) => ({ id, label, desc }))
  const decorScopes = XHS_DECOR_SCOPES.map(({ id, label }) => ({ id, label }))
  const styleInlineList = styles.map(s => `${s.id}(${s.label})`).join(' / ')
  const themeInlineList = themes.map(t => `${t.id}(${t.label})`).join(' / ')
  const decorInlineList = decors.map(d => `${d.id}(${d.label})`).join(' / ')
  const requiredQuestions = [
    {
      step: 1,
      field: 'style',
      question: `第 1 步｜选视觉风格（全部 ${styles.length} 套：${styleInlineList}；也可输入自定义风格描述或本地参考图路径）`,
      flag: '--style <id> / --design-prompt "<自定义想法>" / --ref-image <path>',
      options: styles,
    },
    {
      step: 2,
      field: 'theme',
      question: `第 2 步｜选配色主题（全部 ${themes.length} 套：${themeInlineList}）`,
      flag: '--theme <preset>',
      options: themes,
    },
    {
      step: 3,
      field: 'decor',
      question: `第 3 步｜选背景氛围装饰（全部 ${decors.length} 套：${decorInlineList}；范围默认 smart 封面浓/内页轻，也可指定 cover/all/none）`,
      flag: '--decor <preset> --decor-scope <smart|cover|all|none>',
      options: decors,
      scopes: decorScopes,
    },
  ]
  return {
    styles,
    themes,
    decors,
    decorScopes,
    requiredQuestions,
    interactionFlow: [
      '【强制 3 步】生成前必须向用户逐一确认全部 3 个独立问题（style 视觉风格、theme 配色主题、decor 背景氛围装饰），CLI 门禁会校验这 3 项是否齐全，缺任何一项都会被拦截。',
      `【防选项截断】若客户端提问卡片每题最多只能放 4 个快捷按钮，请原样保留 requiredQuestions[i].question 中自带的全量选项速查表（让用户一眼看全全部 ${styles.length} 套风格/${themes.length} 套配色/${decors.length} 套装饰），再配 4 个最推荐快捷按钮供点选。`,
      '传入稿件 ID、本地 .md 文件或 - 读 stdin，并带上 --style、--theme、--decor、--out-dir <dir> 即可生成或导出 2× 高清 PNG/GIF。',
    ],
  }
}


export function formatXhsOptionsHuman(catalog) {
  const lines = [
    '小红书图文可选配置：',
    '',
    '1. 视觉风格（--style <id> 或 --design-prompt "<自定义想法>"）：',
    ...catalog.styles.map(s => `   - ${s.id.padEnd(10)} ${s.label}（${s.tagline}）`),
    '',
    '2. 配色主题（--theme <id>）：',
    ...catalog.themes.map(t => `   - ${t.id.padEnd(10)} ${t.label}（${t.desc}）`),
    '',
    '3. 背景氛围装饰（--decor <id>）：',
    ...catalog.decors.map(d => `   - ${d.id.padEnd(16)} ${d.label}（${d.desc}）`),
    '',
    '4. 装饰作用范围（--decor-scope <id>）：',
    ...catalog.decorScopes.map(s => `   - ${s.id.padEnd(10)} ${s.label}`),
  ]
  return lines.join('\n')
}


export function parseXhsTweaksFlags(values) {
  const raw = {}
  const presetInput = values.theme || values.preset
  if (presetInput) {
    const validPresets = XHS_STYLE_PRESETS.map(p => p.id)
    if (!validPresets.includes(presetInput)) {
      throw new UsageError(`不支持的小红书配色主题：${presetInput}（可选：${validPresets.join(', ')}）`)
    }
    raw.preset = presetInput
  }
  if (values.decor) {
    const validDecors = XHS_DECOR_PRESETS.map(d => d.id)
    if (!validDecors.includes(values.decor)) {
      throw new UsageError(`不支持的背景氛围装饰：${values.decor}（可选：${validDecors.join(', ')}）`)
    }
    raw.decor = values.decor
  }
  if (values['decor-scope']) {
    const validScopes = XHS_DECOR_SCOPES.map(s => s.id)
    if (!validScopes.includes(values['decor-scope'])) {
      throw new UsageError(`不支持的装饰作用范围：${values['decor-scope']}（可选：${validScopes.join(', ')}）`)
    }
    raw.decorScope = values['decor-scope']
  }
  return Object.keys(raw).length ? normalizeXhsTweaks(raw) : null
}


export async function resolveXhsTargetArticle(input, store, io, { persistImport = true } = {}) {
  const state = await store.read()
  if (input !== '-') {
    const existing = state.articles.find(a => a.id === input)
    if (existing) return { article: existing, imported: false }
  }
  const markdown = await readTextFile(input, 'Markdown 文件或稿件 ID', io)
  if (!markdown.trim()) throw new UsageError('Markdown 内容为空。')
  const candidate = createArticle({ markdown })
  const candidateHash = articleSourceHash(candidate)
  // 若工作区已有正文内容完全一致的未归档稿件，直接复用，避免同一本地 .md 反复跑 CLI 产生大量重复草稿
  const matched = state.articles.find(a => !a.archivedAt && articleSourceHash(a) === candidateHash)
  if (matched) return { article: matched, imported: false }
  if (persistImport) {
    await store.update(s => {
      if (s.lastLayoutPreferences) candidate.layoutPreferences = { ...s.lastLayoutPreferences }
      s.articles.push(candidate)
      // 不覆盖工作区已有 currentId，避免外部 Agent 跑 CLI 时切走插件中正在编辑/生成的当前稿件
      if (!s.currentId) s.currentId = candidate.id
    })
  }
  return { article: candidate, imported: persistImport }
}


export function buildXhsAgentGenerateBundle({
  article,
  prepared,
  targetInput,
  values,
}) {
  const styleKit = resolveXhsStyleKit(prepared.designPrompt, null)
  const articleImages = extractArticleImages(article).map(img => ({
    id: img.id,
    url: img.url,
    ...(img.alt ? { alt: img.alt } : {}),
  }))
  const flags = []
  if (values.style) flags.push(`--style ${values.style}`)
  if (values['design-prompt']) flags.push(`--design-prompt ${JSON.stringify(values['design-prompt'])}`)
  if (values.theme || values.preset) flags.push(`--theme ${values.theme || values.preset}`)
  if (values.decor) flags.push(`--decor ${values.decor}`)
  if (values['decor-scope']) flags.push(`--decor-scope ${values['decor-scope']}`)
  if (values['out-dir']) flags.push(`--out-dir ${values['out-dir']}`)
  if (values['no-png']) flags.push('--no-png')
  const applyCommand = `dsh-xiaoyue-write-flow derive xhs apply ${targetInput} deck.json${flags.length ? ` ${flags.join(' ')}` : ' --out-dir ./xhs-out'} --json`
  const nativeScroll = isStandardShanshui(prepared.designPrompt, prepared.referenceImages?.length)
  const htmlDesignContract = nativeScroll
    ? '请按策划要求生成 deck.json，包含 title、body、tags、cards。每页用 kind、heading、lines、accent、callout 填写原文内容，内页截图用 imageUrl。省略 html、pageCss、customCss，运行 applyCommand 时数字长卷模板自动绘制山水和排版。'
    : [
    '请直接用你自身的大模型生成完整 deck.json（含 title、body、tags、deckStyle、artDirection、customCss 与 5–8 张 cards，body 不少于 20 字）。',
    '每张 card 必须包含 kind、heading、subheading、lines，以及精绘的 html（和可选 pageCss），直接面向 1080×1440 画布排版：',
    '- 【饱满度与版面重心】禁止 8–10 行极简敷衍！每页内容需饱满有层次，自然占据 1080×1440 画布 70%–85% 的纵向高度，避免上半区挤满而下半区大面积空白；',
    '- 【主题变量】严格使用 CSS 变量（var(--xhs-accent)、var(--xhs-tint)、var(--xhs-bg)、var(--xhs-card)、var(--xhs-ink)、var(--xhs-ink2)、var(--xhs-line)），不要硬编码死色，方便后续一键换肤；',
    '- 【内置风格原语】若下方提供了 styleKit.guidance，请严格复用其内置排版原语类（特别是红笔手账 notebook 风格，必须在主内容容器套上 .nb-paper 以呈现横线纸面与左侧装订竖线，并搭配 .nb-tape-note / .nb-stamp / .nb-check-item）；',
    '- 【优先穿插原文配图】若下方 articleImages 提供了原文截图，请优先挑选 2–4 张最关键的实测图，用 <img src="真实URL" style="width:100%;border-radius:12px;object-fit:cover;" /> 穿插到封面或步骤/实测页并配图注，不要做成全纯文字 PPT；',
    '- 【严禁文字重叠】大号数字/指标（如 20→14s、01、37.67）与右侧说明并排时，严禁使用过窄固定列宽（如 100px 1fr），必须用 grid-template-columns: auto 1fr; gap: 24px（数字列加 white-space: nowrap）或改为上下堆叠；',
    '- 【背景氛围层】不要在 html 里手绘四角背景氛围装饰，渲染器会自动叠加用户选定的矢量氛围背景层，并在出图前自动运行纵向均衡引擎；',
    '- 生成完保存为 deck.json 后，运行 applyCommand 即可一步完成校验入库、同步插件工作区并导出 2× 高清 PNG。',
  ].join('\n')
  return {
    styleKit: styleKit ? { id: styleKit.id, name: styleKit.name, guidance: styleKit.guidance } : null,
    ...(styleKit?.id === 'alpine' ? { alpineReference: alpineReferenceFor(undefined, articleImages.length > 0) } : {}),
    articleImages,
    htmlDesignContract,
    applyCommand,
  }
}


export async function handleDeriveXhs(rest, io, secrets) {
  const { values, positionals } = parseSubcommandArgs(rest, {
    ...LLM_OPTIONS,
    options: { type: 'boolean', default: false },
    style: { type: 'string' },
    'design-prompt': { type: 'string' },
    'ref-image': { type: 'string', multiple: true },
    theme: { type: 'string' },
    preset: { type: 'string' },
    decor: { type: 'string' },
    'decor-scope': { type: 'string' },
    'out-dir': { type: 'string' },
    run: { type: 'string' },
    'app-id': { type: 'string' },
    'app-secret': { type: 'string' },
    account: { type: 'string' },
    author: { type: 'string' },
    new: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    'no-png': { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
    force: { type: 'boolean', default: false },
    'prompt-only': { type: 'boolean', default: false },
  })
  if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.derive }, SUB_HELP.derive)

  if (values.options || positionals[0] === 'options') {
    const catalog = buildXhsOptionsCatalog()
    return emitSuccess(io, values.json, catalog, formatXhsOptionsHuman(catalog))
  }

  const dataDir = resolveDataDir(values, io.env)
  const store = new Store(dataDir)
  const tweakOverrides = parseXhsTweaksFlags(values)

  // 子动作：免额外 API Key 闭环 — 接收外部 Agent 自生成的 deck.json，校验入库并导出 2× 高清 PNG
  if (positionals[0] === 'apply') {
    const usage = '用法：dsh-xiaoyue-write-flow derive xhs apply <articleId|file.md|-> <deck.json|-> [--style <id>] [--design-prompt <text>] [--theme <preset>] [--decor <preset>] [--decor-scope <scope>] [--out-dir <dir>] [--no-png]'
    const targetInput = positionals[1]
    const deckInput = positionals[2]
    if (!targetInput || !deckInput) throw new UsageError(usage)
    if (targetInput === '-' && deckInput === '-') {
      throw new UsageError('文章和 deck.json 不能同时从标准输入 - 读取。')
    }
    const styleRes = resolveXhsDesignPromptOption(values.style, values['design-prompt'])
    if (!styleRes.ok) throw new UsageError(styleRes.error)
    const { article, imported } = await resolveXhsTargetArticle(targetInput, store, io, { persistImport: true })
    const rawDeck = await readJsonFile(deckInput, '小红书 deck JSON', io)
    const record = await applyXhsDerivative(store, {
      id: article.id,
      payload: rawDeck,
      designPrompt: styleRes.designPrompt,
      tweaks: tweakOverrides,
      root: dataDir,
    })
    let exported = null
    if (values['out-dir']) {
      const settings = await readSettings(dataDir)
      exported = await exportXhsDeckToDir({
        payload: record.payload,
        author: settings.author || '',
        tweaks: record.payload.tweaks || {},
        outDir: values['out-dir'],
        renderPng: !values['no-png'],
        env: io.env,
      })
    }
    const warnText = record.warnings?.length ? `\n\n提醒：\n${record.warnings.map(w => `- ${w}`).join('\n')}` : ''
    const mediaSummary = (exported?.mediaFiles?.length)
      ? [exported.pngFiles.length ? `PNG ${exported.pngFiles.length} 张（2× 高清）` : '', exported.gifFiles?.length ? `GIF ${exported.gifFiles.length} 张（动图）` : ''].filter(Boolean).join(' + ')
      : exported?.pngSkippedReason
    const exportText = exported
      ? `\n\n已导出到：${exported.outDir}\n- 文案：${exported.postPath}\n- 预览：${exported.previewPath}\n- 图片：${mediaSummary}`
      : '\n\n提示：加 --out-dir <dir> 可直接导出 2× 高清 PNG 与离线预览，或在插件「一稿多发」页查看。'
    const human = `已应用并保存小红书图文（共 ${record.payload.cards.length} 页，稿件 ID：${article.id}）。${exportText}${warnText}`
    const { id: runId, ...recordRest } = record
    return emitSuccess(io, values.json, {
      id: article.id,
      runId,
      imported,
      applied: true,
      style: styleRes.style.id,
      ...recordRest,
      ...(exported ? { exported } : {}),
    }, human)
  }

  // 子动作：查看小红书多版本历史记录
  if (positionals[0] === 'history') {
    const usage = '用法：dsh-xiaoyue-write-flow derive xhs history <articleId>'
    const id = positionals[1]
    if (!id) throw new UsageError(usage)
    const state = await store.read()
    const article = state.articles.find(a => a.id === id)
    if (!article) throw Object.assign(new Error(`找不到稿件：${id}`), { status: 404 })
    const runs = xhsRunsView(article)
    const summaryRuns = runs.map((run, idx) => ({
      index: idx + 1,
      id: run.id,
      active: run.active,
      styleId: run.styleId,
      styleLabel: run.styleLabel,
      title: run.payload?.title || '',
      cardCount: run.cardCount,
      createdAt: run.createdAt,
      editedAt: run.editedAt,
      stale: run.stale,
      wechatNewspic: run.wechatNewspic || null,
    }))
    const human = summaryRuns.length
      ? summaryRuns
        .slice()
        .reverse()
        .map(r => `${r.active ? '* ' : '  '}#${r.index} ${r.id} · ${r.styleLabel} · 《${r.title || '未命名'}》(${r.cardCount} 页) · ${r.createdAt}${r.editedAt ? ' · 已手改' : ''}${r.wechatNewspic?.mediaId ? ' · 已推小绿书' : ''}`)
        .join('\n')
      : `稿件 ${id} 还没有小红书图文生成记录。`
    return emitSuccess(io, values.json, { id, count: summaryRuns.length, runs: summaryRuns }, human)
  }

  // 子动作：切换当前激活的小红书历史版本
  if (positionals[0] === 'use') {
    const usage = '用法：dsh-xiaoyue-write-flow derive xhs use <articleId> <runId>'
    const id = positionals[1]
    const runId = positionals[2]
    if (!id || !runId) throw new UsageError(usage)
    const selected = await selectXhsRun(store, { id, runId })
    const human = `已将稿件 ${id} 的当前小红书版本切换为 ${selected.id}（${selected.styleLabel} · 《${selected.payload?.title || '未命名'}》）。`
    return emitSuccess(io, values.json, {
      id,
      runId: selected.id,
      styleId: selected.styleId,
      styleLabel: selected.styleLabel,
      title: selected.payload?.title || '',
    }, human)
  }

  // 子动作：零模型成本重新渲染已有小红书卡片（支持 --run <runId> 与换配色/换背景氛围装饰）
  if (positionals[0] === 'render') {
    const usage = '用法：dsh-xiaoyue-write-flow derive xhs render <articleId> --out-dir <dir> [--run <runId>] [--theme <preset>] [--decor <preset>] [--decor-scope <scope>] [--no-png]'
    const id = positionals[1]
    if (!id || !values['out-dir']) throw new UsageError(usage)
    const state = await store.read()
    const article = state.articles.find(a => a.id === id)
    if (!article) throw Object.assign(new Error(`找不到稿件：${id}`), { status: 404 })
    const requestedRunId = typeof values.run === 'string' ? values.run.trim() : ''
    const runs = xhsRunsView(article)
    const existing = requestedRunId
      ? runs.find(run => run.id === requestedRunId)
      : article.derivatives?.xhs
    if (!existing?.payload?.cards?.length) {
      throw Object.assign(
        new Error(requestedRunId
          ? `稿件 ${id} 中找不到小红书版本 ${requestedRunId}。`
          : `稿件 ${id} 还没有已生成的小红书图文，请先运行 derive xhs 生成。`),
        { status: 404 },
      )
    }
    let nextPayload = existing.payload
    if (tweakOverrides) {
      const mergedTweaks = normalizeXhsTweaks({ ...(existing.payload.tweaks || {}), ...tweakOverrides })
      nextPayload = { ...existing.payload, tweaks: mergedTweaks }
      await store.update(s => {
        const target = s.articles.find(a => a.id === id)
        if (!target) return
        if (requestedRunId && Array.isArray(target.xhsRuns)) {
          const runItem = target.xhsRuns.find(r => r.id === requestedRunId)
          if (runItem?.payload) runItem.payload.tweaks = mergedTweaks
          if (target.derivatives?.xhs?.id === requestedRunId && target.derivatives.xhs.payload) {
            target.derivatives.xhs.payload.tweaks = mergedTweaks
          }
        } else if (target.derivatives?.xhs?.payload) {
          target.derivatives.xhs.payload.tweaks = mergedTweaks
          syncActiveXhsRun(target)
        }
      })
    }
    const settings = await readSettings(dataDir)
    const exported = await exportXhsDeckToDir({
      payload: nextPayload,
      author: settings.author || '',
      tweaks: nextPayload.tweaks || {},
      outDir: values['out-dir'],
      renderPng: !values['no-png'],
      env: io.env,
    })
    const renderMediaSummary = exported.mediaFiles?.length
      ? [exported.pngFiles.length ? `PNG ${exported.pngFiles.length} 张（2× 高清）` : '', exported.gifFiles?.length ? `GIF ${exported.gifFiles.length} 张（动图）` : ''].filter(Boolean).join(' + ')
      : exported.pngSkippedReason
    const summary = [
      `已重新渲染小红书卡片（共 ${nextPayload.cards.length} 页${requestedRunId ? `，版本：${requestedRunId}` : ''}）到：${exported.outDir}`,
      `文案：${exported.postPath}`,
      `预览：${exported.previewPath}`,
      exported.mediaFiles?.length
        ? `图片：${renderMediaSummary}（${exported.mediaFiles[0]} 等）`
        : `图片未生成：${exported.pngSkippedReason}`,
    ].join('\n')
    return emitSuccess(io, values.json, { id, ...(requestedRunId ? { runId: requestedRunId } : {}), exported, tweaks: nextPayload.tweaks || null }, summary)
  }

  // 子动作：一键直推已有小红书卡片组到微信公众号「小绿书（newspic）」草稿箱
  if (positionals[0] === 'push') {
    const usage = '用法：dsh-xiaoyue-write-flow derive xhs push <articleId> [--account <账号id|AppID>] [--run <runId>] [--theme <preset>] [--decor <preset>] [--decor-scope <scope>] [--out-dir <dir>] [--app-id <id>] [--app-secret <secret>] [--author <name>] [--new] [--dry-run] [--json]'
    const id = positionals[1]
    if (!id) throw new UsageError(usage)
    const state = await store.read()
    const article = state.articles.find(a => a.id === id)
    if (!article) throw Object.assign(new Error(`找不到稿件：${id}`), { status: 404 })
    const requestedRunId = typeof values.run === 'string' ? values.run.trim() : ''
    const runs = xhsRunsView(article)
    const existing = requestedRunId
      ? runs.find(run => run.id === requestedRunId)
      : (runs.find(run => run.active) ?? article.derivatives?.xhs)
    if (!existing?.payload?.cards?.length) {
      throw Object.assign(
        new Error(requestedRunId
          ? `稿件 ${id} 中找不到小红书版本 ${requestedRunId}。`
          : `稿件 ${id} 还没有已生成的小红书图文，请先运行 derive xhs 生成。`),
        { status: 404 },
      )
    }
    if (existing.payload.cards.length > 20) {
      throw new UsageError(`微信小绿书最多支持 20 张图片，当前有 ${existing.payload.cards.length} 张。`)
    }

    let nextPayload = existing.payload
    if (tweakOverrides) {
      const mergedTweaks = normalizeXhsTweaks({ ...(existing.payload.tweaks || {}), ...tweakOverrides })
      nextPayload = { ...existing.payload, tweaks: mergedTweaks }
      await store.update(s => {
        const target = s.articles.find(a => a.id === id)
        if (!target) return
        if (requestedRunId && Array.isArray(target.xhsRuns)) {
          const runItem = target.xhsRuns.find(r => r.id === requestedRunId)
          if (runItem?.payload) runItem.payload.tweaks = mergedTweaks
          if (target.derivatives?.xhs?.id === requestedRunId && target.derivatives.xhs.payload) {
            target.derivatives.xhs.payload.tweaks = mergedTweaks
          }
        } else if (target.derivatives?.xhs?.payload) {
          target.derivatives.xhs.payload.tweaks = mergedTweaks
          syncActiveXhsRun(target)
        }
      })
    }

    const baseSettings = await readSettings(dataDir)
    const pickedMp = resolveMpAccount(baseSettings, values.account)
    const settings = pickedMp.settings
    const author = String(values.author ?? settings.mp?.author ?? '').trim()
    const resolvedTitle = String(nextPayload.title || article.title || '未命名').trim()
    const resolvedContent = xhsNewspicContent({
      body: nextPayload.body ?? '',
      tags: nextPayload.tags ?? [],
      fallbackTitle: resolvedTitle,
    })

    let appId = ''
    let appSecret = ''
    if (!values['dry-run']) {
      appId = String(values['app-id'] ?? io.env[ENV_WECHAT_APP_ID] ?? settings.mp?.appId ?? '').trim()
      appSecret = String(values['app-secret'] ?? io.env[ENV_WECHAT_APP_SECRET] ?? settings.mp?.appSecret ?? '').trim()
      if (appSecret) secrets.push(appSecret)
      if (!appId || !appSecret) {
        throw new UsageError(`缺少公众号 AppID 或 AppSecret，请通过 --app-id/--app-secret、环境变量 ${ENV_WECHAT_APP_ID}/${ENV_WECHAT_APP_SECRET} 或 dsh-xiaoyue-write-flow settings set 配置。`)
      }
    }

    const exportFn = typeof io.exportXhsDeckImpl === 'function' ? io.exportXhsDeckImpl : exportXhsDeckToDir
    const customOutDir = typeof values['out-dir'] === 'string' && values['out-dir'].trim() ? values['out-dir'].trim() : ''
    const tempOutDir = customOutDir ? '' : await mkdtemp(join(tmpdir(), 'dsh-xiaoyue-write-flow-newspic-'))
    const targetOutDir = customOutDir || tempOutDir

    const deckAuthor = settings.brand?.author || settings.author || ''
    const deckStyle = nextPayload.deckStyle || 'tech'
    const mergedTweaks = { ...DEFAULT_XHS_TWEAKS, ...(nextPayload.tweaks || {}) }
    const cardKeys = nextPayload.cards.map((card, idx) => computeNewspicCardKey({
      card,
      index: idx,
      total: nextPayload.cards.length,
      palette: null,
      author: deckAuthor,
      deckStyle,
      tweaks: mergedTweaks,
      customCss: nextPayload.customCss || '',
      designPrompt: nextPayload.designPrompt || '',
      artDirection: nextPayload.artDirection || null,
    }))

    const savedNewspic = existing.wechatNewspic ?? null
    const sameAccount = Boolean(!savedNewspic?.appId || !appId || savedNewspic.appId === appId)
    const savedCardsByKey = new Map()
    if (!values['dry-run'] && sameAccount && Array.isArray(savedNewspic?.cards)) {
      for (const entry of savedNewspic.cards) {
        if (entry?.cardKey && entry?.mediaId && !savedCardsByKey.has(entry.cardKey)) {
          savedCardsByKey.set(entry.cardKey, entry)
        }
      }
    }

    const renderImagesFromExport = async () => {
      const exported = await exportFn({
        payload: nextPayload,
        author: deckAuthor,
        tweaks: nextPayload.tweaks || {},
        outDir: targetOutDir,
        renderPng: true,
        env: io.env,
      })
      if (!exported?.mediaFiles?.length) {
        throw new UsageError(`未能无头渲染小红书卡片图片：${exported?.pngSkippedReason || '请确认本机已安装 Chrome/Chromium/Edge，或通过 XIAOYUE_WRITE_FLOW_CHROME 指定浏览器可执行文件路径。'}`)
      }
      const rendered = await Promise.all(
        exported.mediaFiles.map(async (filePath, idx) => ({
          buffer: await readFile(filePath),
          label: `${String(idx + 1).padStart(2, '0')} · ${nextPayload.cards[idx]?.kind || 'card'}`,
          file: basename(filePath),
          cardKey: cardKeys[idx] || '',
        })),
      )
      return { exported, rendered }
    }

    try {
      const canSkipRender = !values['dry-run']
        && !customOutDir
        && cardKeys.length > 0
        && cardKeys.every(key => savedCardsByKey.has(key))

      let exported = null
      let images = []
      if (canSkipRender) {
        images = nextPayload.cards.map((card, idx) => {
          const saved = savedCardsByKey.get(cardKeys[idx])
          return {
            reused: true,
            mediaId: saved.mediaId,
            cardKey: cardKeys[idx],
            label: `${String(idx + 1).padStart(2, '0')} · ${card?.kind || 'card'}`,
            format: saved.format ?? null,
            finalBytes: saved.finalBytes ?? null,
            compressed: Boolean(saved.compressed),
          }
        })
      } else {
        const renderedPack = await renderImagesFromExport()
        exported = renderedPack.exported
        images = renderedPack.rendered
      }

      if (values['dry-run']) {
        const totalBytes = images.reduce((sum, item) => sum + (item.buffer?.length || 0), 0)
        const payload = {
          dryRun: true,
          id,
          runId: existing.id ?? null,
          title: resolvedTitle,
          author,
          content: resolvedContent,
          cardCount: images.length,
          totalBytes,
          files: images.map(item => ({ file: item.file, bytes: item.buffer.length })),
          ...(customOutDir && exported?.outDir ? { outDir: exported.outDir } : {}),
        }
        const humanPreview = resolvedContent.replace(/<a\b[^>]*class="wx_topic_link"[^>]*>([\s\S]*?)<\/a>/g, '$1')
        const human = [
          `小绿书本地预检完成（未推送）：《${resolvedTitle}》（${images.length} 张 3:4 卡片，共 ${(totalBytes / 1024).toFixed(1)} KB）`,
          `正文预览：\n${humanPreview}`,
        ].join('\n\n')
        return emitSuccess(io, values.json, payload, human)
      }

      const cacheStore = new JsonStore(dataDir, { file: 'wechat-media-cache.json', empty: { entries: {} } })
      const cachePrefix = `${appId}\u0000`
      const localCacheMap = new Map()
      try {
        const persisted = await cacheStore.read()
        const entries = persisted?.entries && typeof persisted.entries === 'object' ? persisted.entries : {}
        for (const [key, value] of Object.entries(entries)) {
          if (key.startsWith(cachePrefix) && value?.mediaId) {
            localCacheMap.set(key.slice(cachePrefix.length), value)
          }
        }
      } catch {}
      const pendingWrites = new Map()
      const pendingDeletes = new Set()
      const uploadedMaterialCache = {
        get: key => localCacheMap.get(key) ?? null,
        set: (key, entry) => {
          const record = { ...entry, updatedAt: Date.now() }
          localCacheMap.set(key, record)
          pendingDeletes.delete(key)
          pendingWrites.set(key, record)
        },
        delete: key => {
          localCacheMap.delete(key)
          pendingWrites.delete(key)
          pendingDeletes.add(key)
        },
      }
      const flushCache = async () => {
        if (!pendingWrites.size && !pendingDeletes.size) return
        const writeSnap = new Map(pendingWrites)
        const deleteSnap = new Set(pendingDeletes)
        pendingWrites.clear()
        pendingDeletes.clear()
        await cacheStore.update(s => {
          const entries = s.entries && typeof s.entries === 'object' ? { ...s.entries } : {}
          for (const key of deleteSnap) delete entries[`${cachePrefix}${key}`]
          for (const [key, rec] of writeSnap) entries[`${cachePrefix}${key}`] = rec
          const pairs = Object.entries(entries)
          if (pairs.length > 600) {
            pairs.sort((a, b) => Number(b[1]?.updatedAt || 0) - Number(a[1]?.updatedAt || 0))
            s.entries = Object.fromEntries(pairs.slice(0, 600))
          } else {
            s.entries = entries
          }
        }).catch(() => {})
      }

      const existingMediaId = !values.new
        && savedNewspic?.mediaId
        && sameAccount
        ? savedNewspic.mediaId
        : null

      const pushOpts = targetImages => ({
        article,
        title: resolvedTitle,
        content: resolvedContent,
        images: targetImages,
        settings: {
          ...settings,
          mp: { ...settings.mp, author, appId, appSecret },
        },
        uploadedMaterialCache,
        existingMediaId,
        fetchImpl: io.fetchImpl,
      })

      let result
      try {
        try {
          result = await pushWechatNewspicDraft(pushOpts(images))
        } catch (err) {
          if (err?.code === 'NEWSPIC_REUSED_MEDIA_EXPIRED' && canSkipRender) {
            const renderedPack = await renderImagesFromExport()
            exported = renderedPack.exported
            images = renderedPack.rendered
            result = await pushWechatNewspicDraft(pushOpts(images))
          } else {
            throw err
          }
        }
      } finally {
        await flushCache()
      }

      if (existing.id) {
        await recordXhsNewspicPush(store, {
          id,
          runId: existing.id,
          mediaId: result.mediaId,
          appId,
          pushedAt: new Date().toISOString(),
          cards: result.cardReceipts,
        })
      }

      const payload = {
        mediaId: result.mediaId,
        updated: result.updated,
        textOnly: Boolean(result.textOnly),
        id,
        runId: existing.id ?? null,
        accountId: pickedMp.account?.id ?? null,
        title: resolvedTitle,
        author,
        cardCount: images.length,
        cachedCount: result.cachedCount,
        reusedCount: result.reusedCount,
        compressedCount: result.compressedCount,
        warnings: result.warnings,
        ...(customOutDir && exported?.outDir ? { outDir: exported.outDir } : {}),
      }
      const actionVerb = result.updated ? '已更新公众号小绿书草稿' : '已推送到公众号小绿书草稿箱'
      const cacheNote = result.cachedCount > 0 ? `，复用永久素材 ${result.cachedCount} 张` : ''
      const human = `${actionVerb}：${result.mediaId}（《${resolvedTitle}》，共 ${images.length} 张 3:4 卡片${cacheNote}）`
      return emitSuccess(io, values.json, payload, human)
    } finally {
      if (tempOutDir) {
        await rm(tempOutDir, { recursive: true, force: true }).catch(() => {})
      }
    }
  }

  const usage = '用法：dsh-xiaoyue-write-flow derive xhs <articleId|file.md|-> [--style <id>] [--design-prompt <text>] [--ref-image <path>] [--theme <preset>] [--decor <preset>] [--decor-scope <scope>] [--out-dir <dir>] [--no-png] [--force] [--prompt-only]'
  assertPositionals(positionals, 1, usage)
  const targetInput = positionals[0]
  if (!targetInput) throw new UsageError(usage)

  const styleRes = resolveXhsDesignPromptOption(values.style, values['design-prompt'])
  if (!styleRes.ok) throw new UsageError(styleRes.error)

  const refPaths = Array.isArray(values['ref-image']) ? values['ref-image'] : []
  if (refPaths.length > DERIVE_LIMITS.xhs.referenceImages) {
    throw new UsageError(`参考图最多支持 ${DERIVE_LIMITS.xhs.referenceImages} 张，当前传入 ${refPaths.length} 张。`)
  }
  const referenceImages = await Promise.all(refPaths.map(readReferenceImageDataUrl))

  if (values['prompt-only']) {
    const { article } = await resolveXhsTargetArticle(targetInput, store, io, { persistImport: false })
    const prepared = await prepareDerivePrompt(article, {
      platform: 'xhs',
      designPrompt: styleRes.designPrompt,
      referenceImages,
      root: dataDir,
    })
    const agentBundle = buildXhsAgentGenerateBundle({
      article,
      prepared,
      styleRes,
      tweakOverrides,
      targetInput,
      values,
    })
    const payload = {
      promptOnly: true,
      id: article.id,
      platform: 'xhs',
      style: styleRes.style.id,
      designPrompt: prepared.designPrompt,
      referenceImageCount: prepared.referenceImages.length,
      ...(tweakOverrides ? { tweaks: tweakOverrides } : {}),
      system: prepared.system,
      user: prepared.user,
      ...agentBundle,
    }
    return emitSuccess(io, values.json, payload, `${prepared.system}\n\n---\n\n${prepared.user}`)
  }

  const hasExplicitStyle = Boolean(values.style || values['design-prompt'] || refPaths.length > 0)
  const hasExplicitTheme = Boolean(values.theme || values.preset)
  const hasExplicitDecor = Boolean(values.decor)
  const missingFields = []
  if (!hasExplicitStyle) missingFields.push('style')
  if (!hasExplicitTheme) missingFields.push('theme')
  if (!hasExplicitDecor) missingFields.push('decor')

  if (!values.yes && missingFields.length > 0) {
    const catalog = buildXhsOptionsCatalog()
    const pendingQuestions = catalog.requiredQuestions.filter(q => missingFields.includes(q.field))
    const message = `还缺少 ${missingFields.length} 项必选偏好（${missingFields.join('、')}）。请严格按 requiredQuestions 向用户逐一问全剩余 ${pendingQuestions.length} 步，不要合并或省略；若提问卡片最多只能放 4 个按钮，请直接把每题 question 中自带的全量选项速查表展示给用户，并允许自由输入其他 ID 或自定义风格描述。全部确认后，请同时带上 --style（或 --design-prompt）、--theme、--decor（及可选 --decor-scope）重新执行本命令。`
    const nextCommandExample = `dsh-xiaoyue-write-flow derive xhs ${targetInput} --style monocle --theme editorial --decor silk-dots --decor-scope smart${values['out-dir'] ? ` --out-dir ${values['out-dir']}` : ' --out-dir ./xhs-out'}`
    const human = `${message}\n\n${formatXhsOptionsHuman(catalog)}\n\n示例：\n  ${nextCommandExample}`
    return emitSuccess(io, values.json, {
      needsConfirmation: true,
      code: 'NEEDS_STYLE_CONFIRMATION',
      actionRequired: 'ask_user_3_steps',
      missingFields,
      message,
      target: targetInput,
      requiredQuestions: pendingQuestions,
      options: catalog,
      nextCommandExample,
    }, human)
  }

  // 免额外 API Key 闭环：当外部 Agent 环境未配置 XIAOYUE_WRITE_FLOW_API_KEY 时，自动返回精绘提示词 + 内置原语包 + 原文配图 + apply 命令
  const hasStandaloneLlm = Boolean(io.ctx || resolveStandaloneLlmConfig(io.env, {
    model: values.model,
    baseUrl: values['base-url'],
  }).apiKey)
  if (!hasStandaloneLlm) {
    const { article } = await resolveXhsTargetArticle(targetInput, store, io, { persistImport: false })
    const prepared = await prepareDerivePrompt(article, {
      platform: 'xhs',
      designPrompt: styleRes.designPrompt,
      referenceImages,
      root: dataDir,
    })
    const agentBundle = buildXhsAgentGenerateBundle({
      article,
      prepared,
      styleRes,
      tweakOverrides,
      targetInput,
      values,
    })
    const message = '当前环境未配置独立 CLI 模型 Key，请直接使用你自身的大模型按下方提示词、内置排版原语包与原文配图生成精绘 deck.json，再执行 applyCommand 一步入库并导出 2× 高清 PNG。'
    const payload = {
      mode: 'agent_generate',
      code: 'AGENT_GENERATE_REQUIRED',
      actionRequired: 'generate_deck_and_apply',
      message,
      id: article.id,
      platform: 'xhs',
      style: styleRes.style.id,
      designPrompt: prepared.designPrompt,
      referenceImageCount: prepared.referenceImages.length,
      ...(tweakOverrides ? { tweaks: tweakOverrides } : {}),
      system: prepared.system,
      user: prepared.user,
      ...agentBundle,
    }
    const human = `${message}\n\n${agentBundle.htmlDesignContract}${agentBundle.styleKit ? `\n\n${agentBundle.styleKit.guidance}` : ''}\n\n${agentBundle.alpineReference ? JSON.stringify(agentBundle.alpineReference) : ''}\n下一步命令：\n  ${agentBundle.applyCommand}`
    return emitSuccess(io, values.json, payload, human)
  }

  const { article, imported } = await resolveXhsTargetArticle(targetInput, store, io, { persistImport: true })
  const ctx = resolveCtx(io, values, secrets)
  const record = await generateDerivative(ctx, store, {
    id: article.id,
    platform: 'xhs',
    designPrompt: styleRes.designPrompt,
    referenceImages,
    confirmOverwrite: values.force,
    root: dataDir,
  })

  let finalPayload = record.payload
  if (tweakOverrides) {
    const mergedTweaks = normalizeXhsTweaks({ ...(record.payload.tweaks || {}), ...tweakOverrides })
    finalPayload = { ...record.payload, tweaks: mergedTweaks }
    record.payload = finalPayload
    await store.update(s => {
      const target = s.articles.find(a => a.id === article.id)
      if (target?.derivatives?.xhs?.payload) {
        target.derivatives.xhs.payload.tweaks = mergedTweaks
        syncActiveXhsRun(target)
      }
    })
  }

  let exported = null
  if (values['out-dir']) {
    const settings = await readSettings(dataDir)
    exported = await exportXhsDeckToDir({
      payload: finalPayload,
      author: settings.author || '',
      tweaks: finalPayload.tweaks || {},
      outDir: values['out-dir'],
      renderPng: !values['no-png'],
      env: io.env,
    })
  }

  const warnText = record.warnings?.length ? `\n\n提醒：\n${record.warnings.map(w => `- ${w}`).join('\n')}` : ''
  const outline = finalPayload.cards.map((card, i) => `[${i + 1}/${finalPayload.cards.length} ${card.kind}] ${card.heading}${card.lines.length ? ` — ${card.lines.join(' / ')}` : ''}`).join('\n')
  const genMediaSummary = (exported?.mediaFiles?.length)
    ? [exported.pngFiles.length ? `PNG ${exported.pngFiles.length} 张（2× 高清）` : '', exported.gifFiles?.length ? `GIF ${exported.gifFiles.length} 张（动图）` : ''].filter(Boolean).join(' + ')
    : exported?.pngSkippedReason
  const exportText = exported
    ? `\n\n已导出到：${exported.outDir}\n- 文案：${exported.postPath}\n- 预览：${exported.previewPath}\n- 图片：${genMediaSummary}`
    : '\n\n提示：加 --out-dir <dir> 可直接导出 PNG 与离线预览，或在插件「一稿多发」页微调导出。'
  const human = `${xhsClipboardText(finalPayload)}\n\n---\n卡片大纲：\n${outline}${exportText}${warnText}`
  const { id: runId, ...recordRest } = record
  return emitSuccess(io, values.json, {
    id: article.id,
    runId,
    imported,
    style: styleRes.style.id,
    ...recordRest,
    ...(exported ? { exported } : {}),
  }, human)
}

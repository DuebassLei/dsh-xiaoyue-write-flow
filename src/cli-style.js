// CLI 写作风格命令：style 各子命令的处理逻辑。


import { readStyleState, readStyleLibrary, switchWritingStyle, buildAnalyzePrompt, analyzeWritingStyle, buildPreviewPrompt, previewWritingStyle, applyWritingStyle, restoreDefaultStyle } from './writing-style.js'
import { listWritingStylePresets } from './writing-style-presets.js'
import { readSettings } from './settings.js'
import { basename } from 'node:path'
import { splitSubAction, parseSubcommandArgs, emitSuccess, assertPositionals, resolveDataDir, UsageError, LLM_OPTIONS, readTextFile, resolveCtx, writeOutFile, readJsonFile } from './cli-shared.js'
import { SUB_HELP } from './cli-help.js'



export async function handleStyle(argv, io, secrets) {
  const { action, rest } = splitSubAction(argv)
  if (!action) {
    const { values } = parseSubcommandArgs(rest)
    return emitSuccess(io, values.json, { help: SUB_HELP.style }, SUB_HELP.style)
  }
  if (action === 'status') {
    const { values, positionals } = parseSubcommandArgs(rest)
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.style }, SUB_HELP.style)
    assertPositionals(positionals, 0, '用法：dsh-xiaoyue-write-flow style status')
    const state = await readStyleState(resolveDataDir(values, io.env))
    const text = state.active
      ? `个人写作风格已启用（正文：${state.scopes.writer ? '是' : '否'}，标题：${state.scopes.headline ? '是' : '否'}）`
      : '当前使用内置默认风格。'
    return emitSuccess(io, values.json, state, text)
  }
  if (action === 'presets') {
    const { values, positionals } = parseSubcommandArgs(rest)
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.style }, SUB_HELP.style)
    assertPositionals(positionals, 0, '用法：dsh-xiaoyue-write-flow style presets')
    const presets = listWritingStylePresets()
    const text = [`内置 ${presets.length} 套预设写作风格：`, ...presets.map(p => `  ${p.id.padEnd(16)} ${p.name}（${p.tagline}）`)].join('\n')
    return emitSuccess(io, values.json, { presets }, text)
  }
  if (action === 'list') {
    const { values, positionals } = parseSubcommandArgs(rest)
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.style }, SUB_HELP.style)
    assertPositionals(positionals, 0, '用法：dsh-xiaoyue-write-flow style list')
    const library = await readStyleLibrary(resolveDataDir(values, io.env))
    const all = [...library.presets, ...library.saved]
    const lines = all.map(item => {
      const mark = item.active ? '→ ' : '  '
      const sourceLabel = item.source === 'preset' ? '预设' : item.source === 'personal' ? '个人' : '本机'
      return `${mark}${item.id.padEnd(16)} [${sourceLabel}] ${item.name}（${item.tagline}）`
    })
    const head = library.activeId
      ? `当前激活：${library.activeId}（${library.activeName}）`
      : '当前使用内置默认风格。'
    return emitSuccess(io, values.json, library, [head, ...lines].join('\n'))
  }
  if (action === 'switch') {
    const { values, positionals } = parseSubcommandArgs(rest, {
      'no-writer': { type: 'boolean', default: false },
      'no-headline': { type: 'boolean', default: false },
    })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.style }, SUB_HELP.style)
    const usage = '用法：dsh-xiaoyue-write-flow style switch <id> [--no-writer] [--no-headline]'
    assertPositionals(positionals, 1, usage)
    const id = positionals[0]
    if (!id) throw new UsageError(usage)
    const dataDir = resolveDataDir(values, io.env)
    const result = await switchWritingStyle(dataDir, id, {
      scopes: { writer: !values['no-writer'], headline: !values['no-headline'] },
    })
    return emitSuccess(io, values.json, result, `已切换到风格「${result.switchedTo.name}」（写入：${result.written.join('、') || '无'}）。`)
  }
  if (action === 'analyze') {
    const { values, positionals } = parseSubcommandArgs(rest, {
      ...LLM_OPTIONS,
      note: { type: 'string', default: '' },
      out: { type: 'string' },
      'prompt-only': { type: 'boolean', default: false },
    })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.style }, SUB_HELP.style)
    if (!positionals.length) throw new UsageError('用法：dsh-xiaoyue-write-flow style analyze <file1.md|-> [file2.md ...] [--note <说明>] [--out <profile.json>] [--prompt-only]')
    const dataDir = resolveDataDir(values, io.env)
    const settings = await readSettings(dataDir)
    const samples = await Promise.all(positionals.map(async (file, i) => ({
      title: file === '-' ? `stdin-${i + 1}` : basename(file, '.md'),
      text: await readTextFile(file, '参考文章', io),
    })))
    if (values['prompt-only']) {
      const { system, user, meta } = buildAnalyzePrompt(samples, { userNote: values.note, fixedLines: settings.fixedLines })
      return emitSuccess(io, values.json, { promptOnly: true, system, user, meta }, `${system}\n\n---\n\n${user}`)
    }
    const ctx = resolveCtx(io, values, secrets)
    const result = await analyzeWritingStyle(ctx, samples, { userNote: values.note, fixedLines: settings.fixedLines })
    if (values.out) await writeOutFile(values.out, JSON.stringify(result.profile, null, 2))
    return emitSuccess(io, values.json, { ...result, out: values.out ?? null }, values.out ? `已生成风格档案：${values.out}` : JSON.stringify(result.profile, null, 2))
  }
  if (action === 'preview') {
    const { values, positionals } = parseSubcommandArgs(rest, {
      ...LLM_OPTIONS,
      topic: { type: 'string', default: '' },
      'prompt-only': { type: 'boolean', default: false },
    })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.style }, SUB_HELP.style)
    const usage = '用法：dsh-xiaoyue-write-flow style preview <profile.json|-> [--topic <选题>] [--prompt-only]'
    assertPositionals(positionals, 1, usage)
    const file = positionals[0]
    if (!file) throw new UsageError(usage)
    const rawProfile = await readJsonFile(file, '风格档案', io)
    if (values['prompt-only']) {
      const { topic, system, user } = buildPreviewPrompt(rawProfile, values.topic)
      return emitSuccess(io, values.json, { promptOnly: true, topic, system, user }, `${system}\n\n---\n\n${user}`)
    }
    const ctx = resolveCtx(io, values, secrets)
    const result = await previewWritingStyle(ctx, rawProfile, values.topic)
    const human = `选题：${result.topic}\n\n${result.opening}\n\n标题候选：\n${result.titles.map((t, i) => `${i + 1}. ${t}`).join('\n')}`
    return emitSuccess(io, values.json, result, human)
  }
  if (action === 'apply') {
    const { values, positionals } = parseSubcommandArgs(rest, {
      'no-writer': { type: 'boolean', default: false },
      'no-headline': { type: 'boolean', default: false },
      id: { type: 'string' },
    })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.style }, SUB_HELP.style)
    const usage = '用法：dsh-xiaoyue-write-flow style apply <profile.json|-> [--id <档案id>] [--no-writer] [--no-headline]'
    assertPositionals(positionals, 1, usage)
    const file = positionals[0]
    if (!file) throw new UsageError(usage)
    const rawProfile = await readJsonFile(file, '风格档案', io)
    const dataDir = resolveDataDir(values, io.env)
    const result = await applyWritingStyle(dataDir, rawProfile, {
      scopes: { writer: !values['no-writer'], headline: !values['no-headline'] },
      profileId: values.id,
    })
    return emitSuccess(io, values.json, result, `已启用个人写作风格（写入：${result.written.join('、') || '无'}）。`)
  }
  if (action === 'restore') {
    const { values, positionals } = parseSubcommandArgs(rest, {
      backup: { type: 'boolean', default: false },
    })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.style }, SUB_HELP.style)
    assertPositionals(positionals, 0, '用法：dsh-xiaoyue-write-flow style restore [--backup]')
    const dataDir = resolveDataDir(values, io.env)
    const result = await restoreDefaultStyle(dataDir, { restoreBackup: values.backup })
    return emitSuccess(io, values.json, result, values.backup ? '已从备份恢复风格文件。' : '已恢复内置默认风格。')
  }
  throw new UsageError(`未知的 style 子命令：${action}（支持 status、presets、list、switch、analyze、preview、apply、restore）`)
}

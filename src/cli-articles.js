// CLI 稿件与数据命令：skills、articles、insights 的处理逻辑。


import { join, basename } from 'node:path'
import { skillSources } from './ai.js'
import { Store, JsonStore } from './store.js'
import { listMeta, toMarkdown, createArticle } from './article.js'
import { INSIGHTS_EMPTY, buildInsights, importData } from './insights.js'
import { readFile } from 'node:fs/promises'
import { parseSubcommandArgs, emitSuccess, assertPositionals, resolveDataDir, splitSubAction, UsageError, readTextFile } from './cli-shared.js'
import { SUB_HELP } from './cli-help.js'



export async function handleSkills(argv, io) {
  const { values, positionals } = parseSubcommandArgs(argv)
  if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.skills }, SUB_HELP.skills)
  assertPositionals(positionals, 0, '用法：dsh-xiaoyue-write-flow skills [--data-dir <path>] [--json]')
  const dir = join(resolveDataDir(values, io.env), 'skills')
  const skills = await skillSources(dir)
  const text = skills.map(s => `${s.name}\t${s.source}\t${s.path || '(缺失)'}`).join('\n')
  return emitSuccess(io, values.json, { dir, skills }, text)
}


export async function handleArticles(argv, io) {
  const { action, rest } = splitSubAction(argv)
  if (!action) {
    const { values } = parseSubcommandArgs(rest)
    return emitSuccess(io, values.json, { help: SUB_HELP.articles }, SUB_HELP.articles)
  }
  if (action === 'list') {
    const { values, positionals } = parseSubcommandArgs(rest, { archived: { type: 'boolean', default: false } })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.articles }, SUB_HELP.articles)
    assertPositionals(positionals, 0, '用法：dsh-xiaoyue-write-flow articles list [--archived]')
    const store = new Store(resolveDataDir(values, io.env))
    const state = await store.read()
    const items = state.articles
      .filter(a => (values.archived ? Boolean(a.archivedAt) : !a.archivedAt))
      .map(a => listMeta(a))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const text = items.length
      ? items.map(a => `${a.id}\t${a.chars}字\t${a.title}`).join('\n')
      : '工作区里还没有稿件。'
    return emitSuccess(io, values.json, { count: items.length, currentId: state.currentId, articles: items }, text)
  }
  if (action === 'get') {
    const { values, positionals } = parseSubcommandArgs(rest)
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.articles }, SUB_HELP.articles)
    const usage = '用法：dsh-xiaoyue-write-flow articles get <id>'
    assertPositionals(positionals, 1, usage)
    const id = positionals[0]
    if (!id) throw new UsageError(usage)
    const store = new Store(resolveDataDir(values, io.env))
    const state = await store.read()
    const article = state.articles.find(a => a.id === id)
    if (!article) throw Object.assign(new Error(`找不到稿件：${id}`), { status: 404 })
    const markdown = toMarkdown(article)
    return emitSuccess(io, values.json, {
      id: article.id,
      title: article.title,
      summary: article.summary,
      updatedAt: article.updatedAt,
      archivedAt: article.archivedAt ?? null,
      blockCount: article.blocks.length,
      markdown,
    }, markdown)
  }
  if (action === 'import') {
    const { values, positionals } = parseSubcommandArgs(rest)
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.articles }, SUB_HELP.articles)
    const usage = '用法：dsh-xiaoyue-write-flow articles import <file.md|->'
    assertPositionals(positionals, 1, usage)
    const file = positionals[0]
    if (!file) throw new UsageError(usage)
    const markdown = await readTextFile(file, 'Markdown 文件', io)
    if (!markdown.trim()) throw new UsageError('Markdown 文件为空。')
    const store = new Store(resolveDataDir(values, io.env))
    const article = createArticle({ markdown })
    await store.update(state => {
      if (state.lastLayoutPreferences) article.layoutPreferences = { ...state.lastLayoutPreferences }
      state.articles.push(article)
      state.currentId = article.id
    })
    return emitSuccess(io, values.json, {
      id: article.id,
      title: article.title,
      blockCount: article.blocks.length,
    }, `已导入稿件：${article.id}（${article.title}，${article.blocks.length} 段）`)
  }
  throw new UsageError(`未知的 articles 子命令：${action}（支持 list、get、import）`)
}


export async function handleInsights(argv, io) {
  const { action, rest } = splitSubAction(argv)
  if (!action) {
    const { values } = parseSubcommandArgs(rest)
    return emitSuccess(io, values.json, { help: SUB_HELP.insights }, SUB_HELP.insights)
  }
  const validateRange = range => {
    if (!['7', '30', 'all'].includes(range)) throw new UsageError(`无效的时间范围：${range}（可选：7、30、all）`)
    return range
  }
  if (action === 'summary') {
    const { values, positionals } = parseSubcommandArgs(rest, { range: { type: 'string', default: 'all' } })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.insights }, SUB_HELP.insights)
    assertPositionals(positionals, 0, '用法：dsh-xiaoyue-write-flow insights summary [--range 7|30|all]')
    const range = validateRange(values.range)
    const dataDir = resolveDataDir(values, io.env)
    const store = new Store(dataDir)
    const insightsStore = new JsonStore(dataDir, { file: 'insights.json', empty: INSIGHTS_EMPTY })
    const [insights, state] = await Promise.all([insightsStore.read(), store.read()])
    const summary = buildInsights(insights, state.articles, range)
    const hasData = Boolean(summary.hasData)
    return emitSuccess(io, values.json, { range, hasData, summary }, hasData ? JSON.stringify(summary, null, 2) : '还没有导入公众号后台数据。')
  }
  if (action === 'import') {
    const { values, positionals } = parseSubcommandArgs(rest, { range: { type: 'string', default: 'all' } })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.insights }, SUB_HELP.insights)
    const usage = '用法：dsh-xiaoyue-write-flow insights import <file.xls> [--range 7|30|all]'
    assertPositionals(positionals, 1, usage)
    const range = validateRange(values.range)
    const file = positionals[0]
    if (!file) throw new UsageError(usage)
    let buffer
    try {
      buffer = await readFile(file)
    } catch (err) {
      if (err.code === 'ENOENT') throw new UsageError(`找不到数据文件：${file}`)
      throw err
    }
    const parsed = importData(buffer, basename(file))
    const dataDir = resolveDataDir(values, io.env)
    const store = new Store(dataDir)
    const insightsStore = new JsonStore(dataDir, { file: 'insights.json', empty: INSIGHTS_EMPTY })
    await insightsStore.update(state => {
      if (parsed.kind !== 'detail') {
        state[parsed.kind] = parsed
        return
      }
      const existing = (state.details ?? []).find(detail => detail.key === parsed.key)
      if (existing?.articleKey !== undefined) parsed.articleKey = existing.articleKey
      if (existing?.topic) parsed.topic = existing.topic
      state.details = [...(state.details ?? []).filter(detail => detail.key !== parsed.key), parsed]
    })
    const [insights, state] = await Promise.all([insightsStore.read(), store.read()])
    const summary = buildInsights(insights, state.articles, range)
    return emitSuccess(io, values.json, { importedKind: parsed.kind, range, summary }, `已导入复盘数据（类型：${parsed.kind}）。`)
  }
  throw new UsageError(`未知的 insights 子命令：${action}（支持 import、summary）`)
}

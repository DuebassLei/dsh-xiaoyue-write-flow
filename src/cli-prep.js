// CLI 备稿与体检命令：prep、check 的处理逻辑及备稿存储辅助函数。


import { JsonStore, Store } from './store.js'
import { PREP_EMPTY, resolveSponsoredBrief, reconcilePrep, savePrepAsset, addNote, addBag, formatBriefMarkdown, promoteBag, transferPromotedArticleImages } from './prep.js'
import { readSettings } from './settings.js'
import { splitMarkdown } from './article.js'
import { runPreflight } from './preflight.js'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { UsageError, parseSubcommandArgs, emitSuccess, assertPositionals, resolveDataDir, readTextFile, formatPreflightText, writeLine, splitSubAction, readStdin, writeOutFile } from './cli-shared.js'
import { SUB_HELP } from './cli-help.js'



export function openPrepStore(dataDir) {
  return new JsonStore(dataDir, { file: 'prep.json', empty: PREP_EMPTY })
}


export async function resolveSponsoredBriefOption(dataDir, values) {
  if (values.bag !== undefined && values.article !== undefined) {
    throw new UsageError('--bag 和 --article 不能同时使用，请只指定其中一项。')
  }
  if (values.bag !== undefined) {
    const bagId = values.bag.trim()
    if (!bagId) throw new UsageError('--bag 不能为空。')
    const prepState = await openPrepStore(dataDir).read()
    const bag = (prepState.bags ?? []).find(b => b.id === bagId)
    if (!bag) throw Object.assign(new Error(`找不到选题袋：${bagId}`), { status: 404 })
    return resolveSponsoredBrief({ sourceBagId: bag.id }, prepState)
  }
  if (values.article !== undefined) {
    const articleId = values.article.trim()
    if (!articleId) throw new UsageError('--article 不能为空。')
    const [articleState, prepState] = await Promise.all([
      new Store(dataDir).read(),
      openPrepStore(dataDir).read(),
    ])
    const article = (articleState.articles ?? []).find(a => a.id === articleId)
    if (!article) throw Object.assign(new Error(`找不到稿件：${articleId}`), { status: 404 })
    return resolveSponsoredBrief(article, prepState)
  }
  return null
}


export function sortActiveBags(bags) {
  return bags.slice().sort((a, b) => {
    const typeDiff = Number(b.type === 'sponsored') - Number(a.type === 'sponsored')
    if (typeDiff !== 0) return typeDiff
    if (a.type === 'sponsored' && b.type === 'sponsored') {
      if (a.targetDate && b.targetDate && a.targetDate !== b.targetDate) {
        return a.targetDate.localeCompare(b.targetDate)
      }
      if (a.targetDate && !b.targetDate) return -1
      if (!a.targetDate && b.targetDate) return 1
    }
    return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))
  })
}


export async function handleCheck(argv, io) {
  const { values, positionals } = parseSubcommandArgs(argv, {
    title: { type: 'string' },
    bag: { type: 'string' },
    article: { type: 'string' },
    'fail-on-blocking': { type: 'boolean', default: false },
  })
  if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.check }, SUB_HELP.check)
  const usage = '用法：dsh-xiaoyue-write-flow check <file.md|-> [--title <标题>] [--bag <bagId> | --article <articleId>] [--fail-on-blocking] [--data-dir <path>] [--json]'
  assertPositionals(positionals, 1, usage)
  const file = positionals[0]
  if (!file) throw new UsageError(usage)
  if (values.bag !== undefined && values.article !== undefined) {
    throw new UsageError('--bag 和 --article 不能同时使用，请只指定其中一项。')
  }
  const dataDir = resolveDataDir(values, io.env)
  const [markdown, settings, sponsoredBrief] = await Promise.all([
    readTextFile(file, 'Markdown 文件', io),
    readSettings(dataDir),
    resolveSponsoredBriefOption(dataDir, values),
  ])
  if (!markdown.trim()) throw new UsageError('Markdown 文件为空。')
  const parsed = splitMarkdown(markdown)
  const title = values.title !== undefined ? values.title.trim() : parsed.title
  const preflight = runPreflight(
    { title, markdown },
    { fixedLines: settings.fixedLines, customWords: settings.preflightWords, sponsoredBrief },
  )
  const human = formatPreflightText(preflight)
  if (values['fail-on-blocking'] && !preflight.ok) {
    if (values.json) {
      writeLine(io.stdout, JSON.stringify({
        ok: false,
        code: 'PREFLIGHT_BLOCKED',
        passed: false,
        counts: preflight.counts,
        stats: preflight.stats,
        items: preflight.items,
      }))
    } else {
      writeLine(io.stderr, human)
    }
    return 1
  }
  return emitSuccess(io, values.json, {
    passed: preflight.ok,
    counts: preflight.counts,
    stats: preflight.stats,
    items: preflight.items,
  }, human)
}


export async function handlePrep(argv, io, secrets) {
  const { action, rest } = splitSubAction(argv)
  if (!action) {
    const { values } = parseSubcommandArgs(rest)
    return emitSuccess(io, values.json, { help: SUB_HELP.prep }, SUB_HELP.prep)
  }

  if (action === 'list') {
    const { values, positionals } = parseSubcommandArgs(rest, {
      bags: { type: 'boolean', default: false },
      notes: { type: 'boolean', default: false },
      sponsored: { type: 'boolean', default: false },
    })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.prep }, SUB_HELP.prep)
    assertPositionals(positionals, 0, '用法：dsh-xiaoyue-write-flow prep list [--bags] [--notes] [--sponsored]')
    const dataDir = resolveDataDir(values, io.env)
    const prepStore = openPrepStore(dataDir)
    const store = new Store(dataDir)
    await reconcilePrep(prepStore, store)
    const state = await prepStore.read()
    const allNotes = state.notes ?? []
    const noteCountByBag = new Map()
    for (const note of allNotes) {
      if (note.bagId) noteCountByBag.set(note.bagId, (noteCountByBag.get(note.bagId) ?? 0) + 1)
    }

    const showBags = values.bags || values.sponsored || !values.notes
    const showNotes = values.notes || (!values.bags && !values.sponsored)

    const bags = showBags
      ? sortActiveBags((state.bags ?? []).filter(b => !b.archivedAt && !b.articleId && (!values.sponsored || b.type === 'sponsored')))
        .map(b => ({ ...b, noteCount: noteCountByBag.get(b.id) ?? 0 }))
      : []
    const notes = showNotes
      ? allNotes.filter(n => n.bagId == null).slice().sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
      : []

    const lines = []
    if (bags.length) {
      lines.push('选题袋：')
      for (const b of bags) {
        const tag = b.type === 'sponsored' ? `[商单${b.brief?.partner ? `·${b.brief.partner}` : ''}]` : '[选题]'
        const datePart = b.targetDate ? `\t${b.targetDate}` : ''
        lines.push(`${b.id}\t${tag}${datePart}\t${b.title}（${b.noteCount} 条）`)
      }
    }
    if (notes.length) {
      if (lines.length) lines.push('')
      lines.push('自由纸条：')
      for (const n of notes) {
        const preview = (n.text || n.image?.name || '[截图]').replace(/\s+/g, ' ').slice(0, 60)
        lines.push(`${n.id}\t[${n.kind}]\t${preview}`)
      }
    }
    const human = lines.length ? lines.join('\n') : '当前没有活跃选题袋或自由纸条。'
    return emitSuccess(io, values.json, { bags, notes }, human)
  }

  if (action === 'note') {
    const { values, positionals } = parseSubcommandArgs(rest, {
      bag: { type: 'string' },
      image: { type: 'string' },
    })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.prep }, SUB_HELP.prep)
    const usage = '用法：dsh-xiaoyue-write-flow prep note <text|-> [--bag <bagId>] [--image <path>]'
    assertPositionals(positionals, 1, usage)
    const rawArg = positionals[0]
    let text = ''
    if (rawArg === '-') {
      text = await readStdin(io)
    } else if (rawArg !== undefined) {
      text = rawArg
    }
    if (!text.trim() && !values.image) throw new UsageError(usage)

    const dataDir = resolveDataDir(values, io.env)
    let image = null
    if (values.image) {
      let buffer
      try {
        buffer = await readFile(values.image)
      } catch (err) {
        if (err.code === 'ENOENT') throw new UsageError(`找不到图片文件：${values.image}`)
        throw err
      }
      try {
        image = await savePrepAsset(dataDir, buffer, basename(values.image))
      } catch (err) {
        if (err?.status === 400) throw new UsageError(err.message)
        throw err
      }
    }

    const prepStore = openPrepStore(dataDir)
    const store = new Store(dataDir)
    await reconcilePrep(prepStore, store)
    let note
    try {
      note = await prepStore.update(state => addNote(state, {
        text,
        bagId: values.bag ?? null,
        image,
      }))
    } catch (err) {
      if (err?.status === 400) throw new UsageError(err.message)
      throw err
    }
    const targetLabel = note.bagId ? `（已归入 ${note.bagId}）` : '（自由纸条）'
    return emitSuccess(io, values.json, { note }, `已记下纸条：${note.id}${targetLabel}`)
  }

  if (action === 'bag') {
    const { action: bagAction, rest: bagRest } = splitSubAction(rest)
    if (!bagAction) {
      const { values } = parseSubcommandArgs(bagRest)
      return emitSuccess(io, values.json, { help: SUB_HELP.prep }, SUB_HELP.prep)
    }

    if (bagAction === 'create') {
      const { values, positionals } = parseSubcommandArgs(bagRest, {
        sponsored: { type: 'boolean', default: false },
        partner: { type: 'string' },
        date: { type: 'string' },
        'selling-points': { type: 'string' },
        'must-include': { type: 'string' },
        taboo: { type: 'string' },
      })
      if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.prep }, SUB_HELP.prep)
      const usage = '用法：dsh-xiaoyue-write-flow prep bag create <title> [--sponsored] [--partner <name>] [--date YYYY-MM-DD] [--selling-points <text>] [--must-include <csv>] [--taboo <csv>]'
      assertPositionals(positionals, 1, usage)
      const title = positionals[0]
      if (!title || !title.trim()) throw new UsageError(usage)

      const dataDir = resolveDataDir(values, io.env)
      const prepStore = openPrepStore(dataDir)
      const store = new Store(dataDir)
      await reconcilePrep(prepStore, store)
      let bag
      try {
        bag = await prepStore.update(state => addBag(state, {
          title,
          type: values.sponsored ? 'sponsored' : 'topic',
          targetDate: values.date ?? null,
          brief: {
            partner: values.partner ?? '',
            sellingPoints: values['selling-points'] ?? '',
            mustInclude: values['must-include'] ?? '',
            taboo: values.taboo ?? '',
          },
        }))
      } catch (err) {
        if (err?.status === 400) throw new UsageError(err.message)
        throw err
      }
      const typeLabel = bag.type === 'sponsored' ? '商单袋' : '选题袋'
      const dateLabel = bag.targetDate ? `，目标日期 ${bag.targetDate}` : ''
      return emitSuccess(io, values.json, { bag }, `已创建${typeLabel}：${bag.id}（${bag.title}${dateLabel}）`)
    }

    if (bagAction === 'export') {
      const { values, positionals } = parseSubcommandArgs(bagRest, {
        out: { type: 'string' },
      })
      if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.prep }, SUB_HELP.prep)
      const usage = '用法：dsh-xiaoyue-write-flow prep bag export <bagId> [--out <file>]'
      assertPositionals(positionals, 1, usage)
      const bagId = positionals[0]
      if (!bagId) throw new UsageError(usage)

      const dataDir = resolveDataDir(values, io.env)
      const prepState = await openPrepStore(dataDir).read()
      const bag = (prepState.bags ?? []).find(b => b.id === bagId)
      if (!bag) throw Object.assign(new Error(`找不到选题袋：${bagId}`), { status: 404 })
      const bagNotes = (prepState.notes ?? []).filter(n => n.bagId === bagId)
      const markdown = formatBriefMarkdown(bag, bagNotes, { root: dataDir })
      if (values.out) await writeOutFile(values.out, markdown)
      return emitSuccess(
        io,
        values.json,
        { bagId: bag.id, title: bag.title, out: values.out ?? null, markdown },
        values.out ? `已导出备料单：${values.out}` : markdown.replace(/\n$/, ''),
      )
    }

    if (bagAction === 'promote') {
      const { values, positionals } = parseSubcommandArgs(bagRest, {
        markdown: { type: 'string' },
        'operation-id': { type: 'string' },
      })
      if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.prep }, SUB_HELP.prep)
      const usage = '用法：dsh-xiaoyue-write-flow prep bag promote <bagId> --markdown <file|-> [--operation-id <id>]'
      assertPositionals(positionals, 1, usage)
      const bagId = positionals[0]
      if (!bagId || !values.markdown) throw new UsageError(usage)

      const markdown = await readTextFile(values.markdown, 'Markdown 文件', io)
      if (!markdown.trim()) throw new UsageError('Markdown 文件为空。')

      const dataDir = resolveDataDir(values, io.env)
      const prepStore = openPrepStore(dataDir)
      const store = new Store(dataDir)
      await reconcilePrep(prepStore, store)

      let promoted
      try {
        promoted = await promoteBag({
          prepStore,
          store,
          bagId,
          mode: 'import',
          markdown,
          operationId: values['operation-id'],
        })
      } catch (err) {
        if (err?.status === 400) throw new UsageError(err.message)
        throw err
      }

      const settings = await readSettings(dataDir)
      if (settings.cloudinary?.apiSecret) secrets.push(settings.cloudinary.apiSecret)
      if (settings.r2?.secretAccessKey) secrets.push(settings.r2.secretAccessKey)
      const imageTransfer = await transferPromotedArticleImages({
        store,
        prepStore,
        articleId: promoted.articleId,
        feishuUrls: promoted.feishuUrls,
        prepAssetRefs: promoted.prepAssetRefs,
        settings,
        fetchImpl: io.fetchImpl,
      })
      const warnings = [...imageTransfer.warnings]
      const payload = {
        articleId: promoted.articleId,
        bagId: promoted.bagId,
        scheduledFor: promoted.scheduledFor,
        imageTransfer,
        warnings,
      }
      const scheduleSuffix = promoted.scheduledFor ? `，已继承排期 ${promoted.scheduledFor}` : ''
      const warnText = warnings.length ? `\n提醒：\n${warnings.map(w => `- ${w}`).join('\n')}` : ''
      const human = `已将选题袋 ${promoted.bagId} 升格为稿件 ${promoted.articleId}${scheduleSuffix}${warnText}`
      return emitSuccess(io, values.json, payload, human)
    }

    throw new UsageError(`未知的 prep bag 子命令：${bagAction}（支持 create、export、promote）`)
  }

  throw new UsageError(`未知的 prep 子命令：${action}（支持 list、note、bag）`)
}

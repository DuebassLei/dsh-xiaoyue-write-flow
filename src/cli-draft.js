// CLI 草稿箱命令：draft verify/push 的处理逻辑。


import { readSettings } from './settings.js'
import { verifyCredentials, pushWechatDraft } from './wechat.js'
import { STYLES, THEMES, checkBanner, resolveLayoutPreferences, renderWechatHtml } from './layout.js'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { runPreflight, MAX_WECHAT_TITLE } from './preflight.js'
import { splitSubAction, parseSubcommandArgs, emitSuccess, assertPositionals, resolveDataDir, ENV_WECHAT_APP_ID, ENV_WECHAT_APP_SECRET, UsageError, readTextFile, readJsonFile, formatPreflightText } from './cli-shared.js'
import { SUB_HELP } from './cli-help.js'
import { resolveMpAccount } from './cli-settings.js'
import { resolveSponsoredBriefOption } from './cli-prep.js'



export function detectImageFormat(buffer) {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png'
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg'
  return null
}


export async function handleDraft(argv, io, secrets) {
  const { action, rest } = splitSubAction(argv)
  if (!action) {
    const { values } = parseSubcommandArgs(rest)
    return emitSuccess(io, values.json, { help: SUB_HELP.draft }, SUB_HELP.draft)
  }
  if (action === 'verify') {
    const { values, positionals } = parseSubcommandArgs(rest, {
      'app-id': { type: 'string' },
      'app-secret': { type: 'string' },
      account: { type: 'string' },
    })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.draft }, SUB_HELP.draft)
    assertPositionals(positionals, 0, '用法：dsh-xiaoyue-write-flow draft verify [--account <账号id|AppID>] [--app-id <id>] [--app-secret <secret>]')
    const baseSettings = await readSettings(resolveDataDir(values, io.env))
    const picked = resolveMpAccount(baseSettings, values.account)
    const settings = picked.settings
    const appId = String(values['app-id'] ?? io.env[ENV_WECHAT_APP_ID] ?? settings.mp.appId ?? '').trim()
    const appSecret = String(values['app-secret'] ?? io.env[ENV_WECHAT_APP_SECRET] ?? settings.mp.appSecret ?? '').trim()
    if (appSecret) secrets.push(appSecret)
    if (!appId || !appSecret) {
      throw new UsageError(`缺少公众号 AppID 或 AppSecret，请通过 --app-id/--app-secret、环境变量 ${ENV_WECHAT_APP_ID}/${ENV_WECHAT_APP_SECRET} 或 dsh-xiaoyue-write-flow settings set 配置。`)
    }
    const result = await verifyCredentials(appId, appSecret, io.fetchImpl)
    const label = result.nickname ? `公众号凭证验证通过：${result.nickname}` : '公众号凭证验证通过。'
    return emitSuccess(io, values.json, result, label)
  }
  if (action === 'push') {
    const { values, positionals } = parseSubcommandArgs(rest, {
      title: { type: 'string' },
      author: { type: 'string' },
      style: { type: 'string' },
      theme: { type: 'string' },
      banner: { type: 'string' },
      'follow-card': { type: 'boolean', default: false },
      avatar: { type: 'string' },
      cover: { type: 'string' },
      bag: { type: 'string' },
      article: { type: 'string' },
      'app-id': { type: 'string' },
      'app-secret': { type: 'string' },
      account: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
    })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.draft }, SUB_HELP.draft)
    const usage = '用法：dsh-xiaoyue-write-flow draft push <file.md|-> [--account <账号id|AppID>] [--title <标题>] [--style <id>] [--theme <id>] [--banner <spec.json>] [--follow-card] [--cover <file>] [--bag <bagId> | --article <articleId>] [--dry-run] [--force]'
    assertPositionals(positionals, 1, usage)
    const file = positionals[0]
    if (!file) throw new UsageError(usage)
    if (values.bag !== undefined && values.article !== undefined) {
      throw new UsageError('--bag 和 --article 不能同时使用，请只指定其中一项。')
    }
    if (values.style && !STYLES.includes(values.style)) {
      throw new UsageError(`不支持的排版风格：${values.style}（可选：${STYLES.join(', ')}）`)
    }
    if (values.theme && !THEMES.includes(values.theme)) {
      throw new UsageError(`不支持的配色主题：${values.theme}（可选：${THEMES.join(', ')}）`)
    }
    if (file === '-' && values.banner === '-') {
      throw new UsageError('正文和 --banner 不能同时从标准输入 - 读取。')
    }
    if (values.avatar && !/^https:\/\//.test(values.avatar.trim())) {
      throw new UsageError('--avatar 必须是 https:// 图片地址。')
    }
    const dataDir = resolveDataDir(values, io.env)
    const [markdown, baseSettings, bannerSpec, sponsoredBrief] = await Promise.all([
      readTextFile(file, 'Markdown 文件', io),
      readSettings(dataDir),
      values.banner ? readJsonFile(values.banner, '横幅规格 JSON', io) : Promise.resolve(null),
      resolveSponsoredBriefOption(dataDir, values),
    ])
    const pickedMp = resolveMpAccount(baseSettings, values.account)
    const settings = pickedMp.settings
    if (!markdown.trim()) throw new UsageError('Markdown 文件为空。')
    if (bannerSpec !== null) {
      if (!bannerSpec || typeof bannerSpec !== 'object' || Array.isArray(bannerSpec)) {
        throw new UsageError('横幅规格必须是 JSON 对象（请参考 skills/banner.md）。')
      }
      const bannerWarnings = await checkBanner(bannerSpec)
      const fatal = bannerWarnings.find(w => w.startsWith('规格画不出来'))
      if (fatal) throw new UsageError(`横幅规格无效：${fatal}`)
    }
    let coverImage = null
    if (values.cover) {
      let buffer
      try {
        buffer = await readFile(values.cover)
      } catch (err) {
        if (err.code === 'ENOENT') throw new UsageError(`找不到封面文件：${values.cover}`)
        throw err
      }
      const format = detectImageFormat(buffer)
      if (!format) throw new UsageError('封面图片仅支持 PNG 或 JPEG 格式。')
      coverImage = { buffer, format }
    }
    const prefs = resolveLayoutPreferences(settings)
    const style = values.style ?? prefs.style
    const theme = values.theme ?? prefs.theme
    const author = values.author !== undefined ? values.author.trim() : settings.mp.author
    const rendered = await renderWechatHtml(markdown, {
      style,
      theme,
      banner: bannerSpec ?? undefined,
      followCard: values['follow-card'],
      brand: settings.brand,
      avatarUrl: values.avatar?.trim() ?? '',
      name: file === '-' ? '' : basename(file),
    })
    const title = values.title !== undefined
      ? values.title.trim()
      : (rendered.title || '未命名')
    const preflight = runPreflight(
      { title, markdown },
      { fixedLines: settings.fixedLines, customWords: settings.preflightWords, sponsoredBrief, layoutIssues: rendered.issues, titleTarget: 'draft' },
    )
    const blockingItems = preflight.items.filter(item => item.severity === 'blocking')
    const blockingMessages = blockingItems.map(item => item.title)
    const allIssues = preflight.items.map(item => item.title)
    if (values['dry-run']) {
      const payload = {
        dryRun: true,
        title,
        author,
        style,
        theme,
        chars: rendered.html.length,
        hasCover: Boolean(coverImage),
        preflight,
        issues: allIssues,
        blocking: blockingMessages,
      }
      const header = `本地预检完成（未推送）：《${title || '未命名'}》（${style} · ${theme}，${rendered.html.length} 字符）`
      return emitSuccess(io, values.json, payload, `${header}\n${formatPreflightText(preflight)}`)
    }
    if (blockingItems.length && !values.force) {
      throw new UsageError(`发布前预检发现阻断项，已阻止推送（确认继续请加 --force）：${blockingMessages.join('；')}`)
    }
    const appId = String(values['app-id'] ?? io.env[ENV_WECHAT_APP_ID] ?? settings.mp.appId ?? '').trim()
    const appSecret = String(values['app-secret'] ?? io.env[ENV_WECHAT_APP_SECRET] ?? settings.mp.appSecret ?? '').trim()
    if (appSecret) secrets.push(appSecret)
    if (!appId || !appSecret) {
      throw new UsageError(`缺少公众号 AppID 或 AppSecret，请通过 --app-id/--app-secret、环境变量 ${ENV_WECHAT_APP_ID}/${ENV_WECHAT_APP_SECRET} 或 dsh-xiaoyue-write-flow settings set 配置。`)
    }
    const result = await pushWechatDraft({
      article: { title: title || '未命名' },
      html: rendered.html,
      settings: {
        ...settings,
        mp: { ...settings.mp, author, appId, appSecret },
      },
      cover: coverImage,
      fetchImpl: io.fetchImpl,
    })
    const warnings = [...result.warnings]
    if (values.force && title.length > MAX_WECHAT_TITLE) {
      warnings.push(`标题共 ${title.length} 字，超过 ${MAX_WECHAT_TITLE} 字上限，公众号草稿箱已截断为前 ${MAX_WECHAT_TITLE} 字。`)
    }
    const payload = {
      mediaId: result.mediaId,
      title,
      author,
      style,
      theme,
      chars: rendered.html.length,
      preflight,
      issues: allIssues,
      warnings,
    }
    const allNotices = [...allIssues, ...warnings]
    const warnText = allNotices.length ? `\n提醒：\n- ${allNotices.join('\n- ')}` : ''
    return emitSuccess(io, values.json, payload, `已推送到公众号草稿箱：${result.mediaId}（《${title || '未命名'}》）${warnText}`)
  }
  throw new UsageError(`未知的 draft 子命令：${action}（支持 push、verify）`)
}

// CLI 设置命令：settings get/set 的处理逻辑与公众号账号辅助函数。


import { findMpAccount, settingsWithMpAccount, readPublicSettings, updateSettings } from './settings.js'
import { STYLES, THEMES } from './layout.js'
import { UsageError, splitSubAction, parseSubcommandArgs, emitSuccess, assertPositionals, resolveDataDir, readJsonFile } from './cli-shared.js'
import { SUB_HELP } from './cli-help.js'



export function collectPatchSecrets(patch, secrets) {
  for (const v of [patch.zhuqueKey, patch.arkKey, patch.bailianKey, patch.minimaxKey, patch.geminiKey, patch.openaiKey, patch.compatKey, patch.cloudinary?.apiSecret, patch.r2?.secretAccessKey, patch.mp?.appSecret]) {
    if (typeof v === 'string' && v.trim()) secrets.push(v.trim())
  }
  if (Array.isArray(patch.mpAccounts)) {
    for (const account of patch.mpAccounts) {
      if (typeof account?.appSecret === 'string' && account.appSecret.trim()) secrets.push(account.appSecret.trim())
    }
  }
}


/**
 * 按 --account 选公众号账号：可填账号 id 或 AppID，留空用默认账号。
 * 返回「settings.mp 已指向该账号」的设置副本。
 */
export function resolveMpAccount(settings, raw) {
  const key = typeof raw === 'string' ? raw.trim() : ''
  const account = findMpAccount(settings, key)
  if (key && !account) {
    throw new UsageError(`找不到公众号账号：${key}。可运行 dsh-xiaoyue-write-flow settings get --json 查看已配置的账号 id。`)
  }
  return { settings: account ? settingsWithMpAccount(settings, account.id) : settings, account: account ?? null }
}


export function formatSettingsSummary(pub) {
  const mpAccounts = Array.isArray(pub.mpAccounts) ? pub.mpAccounts : []
  const mpLine = mpAccounts.length
    ? `公众号账号：${mpAccounts.map(account => {
      const mark = account.id === pub.mpDefaultId ? '（默认）' : ''
      return `${account.name || account.appId || '未命名'}${mark} · AppID ${account.appId || '未填'} · AppSecret ${account.appSecretSet ? '已配置' : '未配置'}`
    }).join(' / ')}`
    : '公众号草稿箱：未配置'
  return [
    `品牌账号：${pub.brand.author}`,
    `标语：${pub.brand.slogan}`,
    `草稿作者：${pub.mp.author || '(留空)'}`,
    `默认排版：${pub.style ?? 'std（默认）'} · ${pub.theme ?? 'orange（默认）'}`,
    `封面提供方：${pub.coverProvider}（ark=${pub.arkModel}，bailian=${pub.bailianModel}，minimax=${pub.minimaxModel}，gemini=${pub.geminiModel}，openai=${pub.openaiModel}，chatgpt-sub=${pub.chatgptSubModel}，openai-compat=${pub.compatModel || '(未填写)'}）`,
    `参考图：${pub.portraitUrl || '(未设置)'}`,
    `朱雀质检：${pub.zhuqueKeySet ? `已配置（****${pub.zhuqueKeyTail}）` : '未配置'}`,
    `体检自定义词：${pub.preflightWords?.length ? `${pub.preflightWords.length} 个（${pub.preflightWords.slice(0, 5).join('、')}）` : '未配置'}`,
    `生图密钥：火山方舟 ${pub.arkKeySet ? '已配置' : '未配置'} / 百炼 ${pub.bailianKeySet ? '已配置' : '未配置'} / MiniMax ${pub.minimaxKeySet ? '已配置' : '未配置'} / Gemini ${pub.geminiKeySet ? '已配置' : '未配置'} / OpenAI ${pub.openaiKeySet ? '已配置' : '未配置'} / ChatGPT 订阅 ${pub.chatgptSubLoggedIn ? `已登录（${pub.chatgptSubEmail || '已授权'}）` : '未登录'} / 自定义接口 ${pub.compatReady ? '已配置' : pub.compatKeySet ? '缺少地址或模型' : '未配置'}`,
    ...(pub.compatBaseUrl ? [`自定义接口：${pub.compatBaseUrl} · 封面 ${pub.compatCoverSize || '不传尺寸'} · 插图 ${pub.compatInlineSize || '不传尺寸'} · 图生图 ${pub.compatEdits ? '开' : '关'}`] : []),
    mpLine,
  ].join('\n')
}


export async function handleSettings(argv, io, secrets) {
  const { action, rest } = splitSubAction(argv)
  if (!action) {
    const { values } = parseSubcommandArgs(rest)
    return emitSuccess(io, values.json, { help: SUB_HELP.settings }, SUB_HELP.settings)
  }
  if (action === 'get') {
    const { values, positionals } = parseSubcommandArgs(rest)
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.settings }, SUB_HELP.settings)
    assertPositionals(positionals, 0, '用法：dsh-xiaoyue-write-flow settings get [--data-dir <path>] [--json]')
    const dataDir = resolveDataDir(values, io.env)
    const pub = await readPublicSettings(dataDir)
    return emitSuccess(io, values.json, { settings: pub }, formatSettingsSummary(pub))
  }
  if (action === 'set') {
    const { values, positionals } = parseSubcommandArgs(rest, {
      author: { type: 'string' },
      slogan: { type: 'string' },
      style: { type: 'string' },
      theme: { type: 'string' },
      'cover-provider': { type: 'string' },
      'ark-model': { type: 'string' },
      'bailian-model': { type: 'string' },
      'minimax-model': { type: 'string' },
      'gemini-model': { type: 'string' },
      'openai-model': { type: 'string' },
      'portrait-url': { type: 'string' },
      'zhuque-key': { type: 'string' },
      'zhuque-endpoint': { type: 'string' },
      'ark-key': { type: 'string' },
      'bailian-key': { type: 'string' },
      'minimax-key': { type: 'string' },
      'gemini-key': { type: 'string' },
      'gemini-base-url': { type: 'string' },
      'openai-key': { type: 'string' },
      'openai-base-url': { type: 'string' },
      'compat-base-url': { type: 'string' },
      'compat-key': { type: 'string' },
      'compat-model': { type: 'string' },
      'compat-cover-size': { type: 'string' },
      'compat-inline-size': { type: 'string' },
      'compat-edits': { type: 'string' },
      'compat-extra-body': { type: 'string' },
      'mp-name': { type: 'string' },
      'mp-author': { type: 'string' },
      'mp-app-id': { type: 'string' },
      'mp-app-secret': { type: 'string' },
      'preflight-words': { type: 'string' },
      'from-json': { type: 'string' },
    })
    if (values.help) return emitSuccess(io, values.json, { help: SUB_HELP.settings }, SUB_HELP.settings)
    assertPositionals(positionals, 0, '用法：dsh-xiaoyue-write-flow settings set [options]（运行 dsh-xiaoyue-write-flow settings --help 查看选项）')
    const patch = {}
    if (values['from-json']) {
      const parsed = await readJsonFile(values['from-json'], '配置 JSON', io)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new UsageError('配置 JSON 必须是对象。')
      }
      Object.assign(patch, parsed)
    }
    if (values.style !== undefined) {
      if (!STYLES.includes(values.style)) throw new UsageError(`不支持的排版风格：${values.style}（可选：${STYLES.join(', ')}）`)
      patch.style = values.style
    }
    if (values.theme !== undefined) {
      if (!THEMES.includes(values.theme)) throw new UsageError(`不支持的配色主题：${values.theme}（可选：${THEMES.join(', ')}）`)
      patch.theme = values.theme
    }
    if (values.author !== undefined || values.slogan !== undefined) {
      patch.brand = { ...(patch.brand ?? {}) }
      if (values.author !== undefined) patch.brand.author = values.author
      if (values.slogan !== undefined) patch.brand.slogan = values.slogan
    }
    if (values['cover-provider'] !== undefined) patch.coverProvider = values['cover-provider']
    if (values['ark-model'] !== undefined) patch.arkModel = values['ark-model']
    if (values['bailian-model'] !== undefined) patch.bailianModel = values['bailian-model']
    if (values['minimax-model'] !== undefined) patch.minimaxModel = values['minimax-model']
    if (values['gemini-model'] !== undefined) patch.geminiModel = values['gemini-model']
    if (values['openai-model'] !== undefined) patch.openaiModel = values['openai-model']
    if (values['portrait-url'] !== undefined) patch.portraitUrl = values['portrait-url']
    if (values['zhuque-key'] !== undefined) patch.zhuqueKey = values['zhuque-key']
    if (values['zhuque-endpoint'] !== undefined) patch.zhuqueEndpoint = values['zhuque-endpoint']
    if (values['ark-key'] !== undefined) patch.arkKey = values['ark-key']
    if (values['bailian-key'] !== undefined) patch.bailianKey = values['bailian-key']
    if (values['minimax-key'] !== undefined) patch.minimaxKey = values['minimax-key']
    if (values['gemini-key'] !== undefined) patch.geminiKey = values['gemini-key']
    if (values['gemini-base-url'] !== undefined) patch.geminiBaseUrl = values['gemini-base-url']
    if (values['openai-key'] !== undefined) patch.openaiKey = values['openai-key']
    if (values['openai-base-url'] !== undefined) patch.openaiBaseUrl = values['openai-base-url']
    if (values['compat-base-url'] !== undefined) patch.compatBaseUrl = values['compat-base-url']
    if (values['compat-key'] !== undefined) patch.compatKey = values['compat-key']
    if (values['compat-model'] !== undefined) patch.compatModel = values['compat-model']
    if (values['compat-cover-size'] !== undefined) patch.compatCoverSize = values['compat-cover-size']
    if (values['compat-inline-size'] !== undefined) patch.compatInlineSize = values['compat-inline-size']
    if (values['compat-extra-body'] !== undefined) patch.compatExtraBody = values['compat-extra-body']
    if (values['compat-edits'] !== undefined) {
      const flag = values['compat-edits'].trim().toLowerCase()
      if (!['on', 'off'].includes(flag)) throw new UsageError('--compat-edits 只能是 on 或 off。')
      patch.compatEdits = flag === 'on'
    }
    if (values['preflight-words'] !== undefined) {
      patch.preflightWords = values['preflight-words'].trim()
        ? values['preflight-words'].split(/[,，\n]/).map(s => s.trim()).filter(Boolean)
        : []
    }
    if (values['mp-name'] !== undefined || values['mp-author'] !== undefined || values['mp-app-id'] !== undefined || values['mp-app-secret'] !== undefined) {
      patch.mp = { ...(patch.mp ?? {}) }
      if (values['mp-name'] !== undefined) patch.mp.name = values['mp-name']
      if (values['mp-author'] !== undefined) patch.mp.author = values['mp-author']
      if (values['mp-app-id'] !== undefined) patch.mp.appId = values['mp-app-id']
      if (values['mp-app-secret'] !== undefined) patch.mp.appSecret = values['mp-app-secret']
    }
    collectPatchSecrets(patch, secrets)
    if (!Object.keys(patch).length) {
      throw new UsageError('请至少提供一个要更新的配置项（运行 dsh-xiaoyue-write-flow settings --help 查看选项）。')
    }
    const dataDir = resolveDataDir(values, io.env)
    let next
    try {
      next = await updateSettings(dataDir, patch)
    } catch (err) {
      if (err?.status === 400) throw new UsageError(err.message)
      throw err
    }
    const pub = await readPublicSettings(dataDir, next)
    return emitSuccess(io, values.json, { settings: pub }, `已更新工作区配置：\n${formatSettingsSummary(pub)}`)
  }
  throw new UsageError(`未知的 settings 子命令：${action}（支持 get、set）`)
}

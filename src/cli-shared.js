// CLI 共享基础设施：用法错误、参数解析、工作区/IO 读写、JSON 输出与密钥脱敏等公共工具。


import { parseArgs } from 'node:util'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { dshHome } from './store.js'
import { resolveStandaloneLlmConfig, createStandaloneCtx } from './cli-llm.js'


export const ENV_WECHAT_APP_ID = ['WECHAT', 'APP', 'ID'].join('_')

export const ENV_WECHAT_APP_SECRET = ['WECHAT', 'APP', 'SECRET'].join('_')


export class UsageError extends Error {
  constructor(message) {
    super(message)
    this.code = 'USAGE'
    this.exitCode = 2
  }
}


export const GLOBAL_OPTIONS = {
  json: { type: 'boolean', default: false },
  'data-dir': { type: 'string' },
  help: { type: 'boolean', short: 'h', default: false },
  version: { type: 'boolean', short: 'v', default: false },
}


export const LLM_OPTIONS = {
  model: { type: 'string' },
  'base-url': { type: 'string' },
}


export const VALUE_FLAGS = new Set([
  '--data-dir', '--style', '--theme', '--banner', '--out', '--title', '--line', '--lines-file',
  '--range', '--key', '--endpoint', '--resolution', '--format', '--provider',
  '--prompt-file', '--note', '--topic', '--model', '--base-url',
  '--author', '--slogan', '--cover-provider', '--ark-model', '--bailian-model', '--minimax-model', '--gemini-model', '--openai-model', '--portrait-url',
  '--zhuque-key', '--zhuque-endpoint', '--ark-key', '--bailian-key', '--minimax-key', '--gemini-key', '--gemini-base-url', '--openai-key', '--openai-base-url',
  '--compat-base-url', '--compat-key', '--compat-model', '--compat-cover-size', '--compat-inline-size', '--compat-edits', '--compat-extra-body',
  '--mp-name', '--mp-app-id', '--mp-app-secret', '--from-json', '--preflight-words',
  '--app-id', '--app-secret', '--cover', '--avatar', '--target', '--variant',
  '--bag', '--article', '--image', '--partner', '--date', '--selling-points', '--must-include', '--taboo', '--markdown',
  '--design-prompt', '--ref-image', '--decor', '--decor-scope', '--out-dir', '--preset',
  '--pack-dir', '--source', '--kind', '--group', '--search', '--prompt', '--layout', '--color', '--tone',
  '--ratio', '--style2', '--ref', '--ref-role', '--item', '--target', '--count', '--pages', '--mode',
  '--recipe', '--layout-mode', '--narration', '--bubble', '--character', '--id',
])


export function scrubSecrets(text, secrets = []) {
  let out = String(text ?? '')
  for (const s of secrets) {
    if (s) out = out.split(s).join('[已隐藏]')
  }
  return out.replace(/Bearer\s+\S+/gi, 'Bearer [已隐藏]')
}


export function writeLine(stream, text) {
  stream.write(`${text}\n`)
}


export function emitSuccess(io, isJson, payload, humanText) {
  if (isJson) {
    writeLine(io.stdout, JSON.stringify({ ok: true, ...payload }))
  } else if (humanText != null) {
    writeLine(io.stdout, humanText)
  }
  return 0
}


export function emitError(io, isJson, err, secrets = []) {
  const exitCode = err?.exitCode === 2 ? 2 : 1
  const code = exitCode === 2 ? 'USAGE' : 'RUNTIME'
  const causeCode = exitCode === 1 && typeof err?.code === 'string' && err.code !== 'RUNTIME' ? err.code : undefined
  const message = scrubSecrets(err?.message || String(err), secrets)
  if (isJson) {
    writeLine(io.stdout, JSON.stringify({ ok: false, code, ...(causeCode ? { causeCode } : {}), error: message }))
  } else {
    writeLine(io.stderr, `错误：${message}`)
  }
  return exitCode
}


export function hasJsonFlag(argv) {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (token === '--') return false
    if (token === '--json') return true
    if (VALUE_FLAGS.has(token)) i += 1
  }
  return false
}


export function parseSubcommandArgs(argv, extraOptions = {}) {
  try {
    return parseArgs({
      args: argv,
      options: { ...GLOBAL_OPTIONS, ...extraOptions },
      strict: true,
      allowPositionals: true,
    })
  } catch (err) {
    throw new UsageError(err.message)
  }
}


export function assertPositionals(positionals, max, usage) {
  if (positionals.length > max) {
    throw new UsageError(`参数过多：${positionals.slice(max).join(' ')}。${usage}`)
  }
}


export async function readStdin(io) {
  const source = io.stdin ?? process.stdin
  if (typeof source === 'string') return source
  if (Buffer.isBuffer(source)) return source.toString('utf8')
  const chunks = []
  for await (const chunk of source) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}


export async function readTextFile(filePath, label = '文件', io = null) {
  if (!filePath) throw new UsageError(`缺少${label}路径。`)
  if (filePath === '-') return readStdin(io ?? {})
  try {
    return await readFile(filePath, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') throw new UsageError(`找不到${label}：${filePath}`)
    throw err
  }
}


export async function readJsonFile(filePath, label = 'JSON 文件', io = null) {
  const raw = await readTextFile(filePath, label, io)
  try {
    return JSON.parse(raw)
  } catch {
    throw new UsageError(`${label}不是有效的 JSON：${filePath}`)
  }
}


export async function writeOutFile(outPath, content) {
  await mkdir(dirname(outPath), { recursive: true })
  await writeFile(outPath, content)
}


export function resolveDataDir(values, env) {
  if (values['data-dir']) return values['data-dir']
  if (env.DSH_HOME) return join(env.DSH_HOME, 'dsh-xiaoyue-write-flow')
  return join(dshHome(), 'dsh-xiaoyue-write-flow')
}


export function resolveCtx(io, values, secrets) {
  if (io.ctx) return io.ctx
  const cfg = resolveStandaloneLlmConfig(io.env, {
    model: values.model,
    baseUrl: values['base-url'],
  })
  if (cfg.apiKey) secrets.push(cfg.apiKey)
  return createStandaloneCtx({ ...cfg, fetchImpl: io.fetchImpl })
}


export function extractCommand(argv) {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (token === '--') return null
    if (token.startsWith('-')) {
      if (VALUE_FLAGS.has(token)) i += 1
      continue
    }
    return { command: token, index: i }
  }
  return null
}


export function splitSubAction(argv) {
  const found = extractCommand(argv)
  if (!found) return { action: null, rest: argv }
  return {
    action: found.command,
    rest: [...argv.slice(0, found.index), ...argv.slice(found.index + 1)],
  }
}


export function formatPreflightText(preflight) {
  const blocking = preflight.items.filter(item => item.severity === 'blocking')
  const warns = preflight.items.filter(item => item.severity === 'warn')
  const infos = preflight.items.filter(item => item.severity === 'info')
  const lines = [
    `统计：正文 ${preflight.stats.chars} 字，标题 ${preflight.stats.titleChars} 字，链接 ${preflight.stats.links} 处，图片 ${preflight.stats.images} 张`,
  ]
  if (blocking.length) {
    lines.push(`发现 ${blocking.length} 项阻断问题（正式推送将被拦截，修复后重试或加 --force 强制推送）：`, ...blocking.map(x => `- ${x.title}`))
  }
  if (warns.length) {
    lines.push(`发现 ${warns.length} 项提醒（不阻止发布）：`, ...warns.map(x => `- ${x.title}`))
  }
  if (infos.length) {
    lines.push('可读性提示：', ...infos.map(x => `- ${x.title}`))
  }
  if (!blocking.length && !warns.length && !infos.length) {
    lines.push('预检通过，未发现问题。')
  }
  return lines.join('\n')
}

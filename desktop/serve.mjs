#!/usr/bin/env node
// 桌面客户端原型：用独立 ctx 驱动 src/host.js 的同一个 handler，验证注入契约是否够用。
// 不引入任何 Electron 依赖，先证明后端可以直接复用；外壳只负责开窗和加载页面。
//
//   node desktop/serve.mjs --port 4173 --data-dir %TEMP%\dsh-desktop-proto
//
// 模型配置与 scripts/dev.mjs、src/cli-llm.js 共用一套环境变量。

import { createServer } from 'node:http'
import { existsSync, mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createStandaloneCtx, resolveStandaloneLlmConfig } from '../src/cli-llm.js'
import { createHandler } from '../src/host.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

// createHandler 在拿不到 connection 服务时对每个请求一律 403。本机原型只绑 loopback、
// 凭证不出机器，因此这里直接放行并给出 owner 身份。
function localOnlyConnection() {
  return {
    admit() {
      return { peer: { principal: { kind: 'owner' } } }
    },
  }
}

function parseArgs(argv) {
  const args = { port: 4173, host: '127.0.0.1' }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--port') args.port = Number(argv[index + 1]) || args.port
    else if (arg === '--host') args.host = argv[index + 1] || args.host
    else if (arg === '--data-dir') args.dataDir = argv[index + 1]
    index += 1
  }
  return args
}

/**
 * 建好一整套「宿主替身」并返回 handler。Electron 外壳直接调本函数；
 * 命令行入口只额外负责打印地址与处理退出信号。
 * ctx 只暴露宿主真正会注入的那几项：llm / agentDefaultModel / connection / logger。
 */
export function createDesktopBackend(options = {}) {
  const dataDir = options.dataDir ? resolve(options.dataDir) : join(process.env.TEMP || process.env.TMP || '.', 'dsh-desktop-proto')
  mkdirSync(dataDir, { recursive: true })
  // createHandler 内部自建 Store，数据目录只认 DSH_HOME，不接受 deps 注入。
  // 所以必须在建 handler 之前把环境变量指到本进程要用的目录。
  process.env.DSH_HOME = join(dataDir, '.dsh')
  const cfg = options.llmConfig ?? resolveStandaloneLlmConfig(process.env, options.overrides ?? {})

  const standalone = createStandaloneCtx({ apiKey: cfg.apiKey, baseUrl: cfg.baseUrl, model: cfg.model })
  const services = new Map([
    ['llm', standalone.get('llm')],
    ['agentDefaultModel', standalone.get('agentDefaultModel')],
    ['connection', localOnlyConnection()],
    ['logger', { warn: message => console.warn('[desktop]', message) }],
  ])
  const ctx = { get: name => services.get(name) ?? null }
  const handler = createHandler(ctx, { hostLabel: 'desktop', saveDownload: options.saveDownload ?? null })
  return { ctx, handler, services, dataDir, llmConfig: cfg }
}

/** 与 scripts/dev.mjs 同构的加载页：宿主负责注入 React 与插件注册槽。 */
function pageHtml() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>小钥写作工作流（桌面原型）</title>
<style>html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div>
<script src="/react.js"></script><script src="/react-dom.js"></script>
<script>
window.__ModuleLoader__ = { load({ factory }) {
  const mod = factory(name => {
    if (name === 'react') return window.React
    if (name === 'react-dom') return window.ReactDOM
    throw new Error('Unknown client module: ' + name)
  })
  const slots = { inject: (name, fn) => fn(), register: (desc, Component) => { if (desc.name === 'main') ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Component)) } }
  mod.apply({ slots, effect: fn => fn() })
} }
</script><script src="/client.js"></script></body></html>`
}

const FILES = {
  '/react.js': 'node_modules/react/umd/react.development.js',
  '/react-dom.js': 'node_modules/react-dom/umd/react-dom.development.js',
  '/client.js': 'dist/client.js',
}
// 命令行原型只用于开发调试，恒用 React 开发版；打包后的 Electron 外壳另走 main.cjs 的表。

export async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!existsSync(join(ROOT, 'dist', 'client.js'))) {
    throw Object.assign(new Error('请先运行 npm run build。'), { code: 'BUILD_MISSING' })
  }
  const backend = createDesktopBackend({ dataDir: args.dataDir })
  if (!backend.llmConfig.model) {
    console.warn('[desktop] 未配置模型：界面能起来，但生成会提示缺少 API Key。')
  }

  const server = createServer(async (req, res) => {
    const started = Date.now()
    const done = () => console.log(`[${new Date().toISOString()}] ${req.method} ${req.url} -> ${res.statusCode} (${Date.now() - started}ms)`)
    res.once('finish', done)
    res.once('close', done)
    try {
      const path = new URL(req.url, 'http://local').pathname
      if (path.startsWith('/dsh-xiaoyue-write-flow')) return backend.handler(req, res)
      if (path === '/' || path === '/index.html') {
        res.setHeader('content-type', 'text/html; charset=utf-8')
        return res.end(pageHtml())
      }
      const file = FILES[path]
      if (file) {
        res.setHeader('content-type', 'text/javascript; charset=utf-8')
        return res.end(await readFile(join(ROOT, file)))
      }
      res.statusCode = 404
      res.end('not found')
    } catch (err) {
      console.error('[desktop] 请求异常：', err?.message || err)
      if (!res.headersSent) {
        res.statusCode = 500
        res.setHeader('content-type', 'application/json; charset=utf-8')
      }
      res.end(JSON.stringify({ error: err?.message || '服务内部错误。' }))
    }
  })

  await new Promise((ok, fail) => {
    server.once('error', fail)
    server.listen(args.port, args.host, ok)
  })
  const url = `http://${args.host}:${args.port}`
  console.log(`桌面原型已启动：${url}`)
  console.log(`数据目录：${backend.dataDir}`)
  console.log(`模型：${backend.llmConfig.model || '（未配置）'} @ ${backend.llmConfig.baseUrl}`)
  console.log('按 Ctrl+C 退出。')

  const close = async () => {
    backend.handler.dispose?.()
    await new Promise(ok => server.close(ok))
    process.exit(0)
  }
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
  return { server, url, backend }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error(err?.stack || err?.message || err)
    process.exit(1)
  })
}
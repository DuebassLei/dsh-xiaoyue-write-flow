// Electron 外壳：主进程内起桌面后端（src/host.js 的同一个 handler），
// 用 BrowserWindow 加载加载页。不 preload、不开 nodeIntegration：
// 渲染进程只当普通网页用，凭证与文件访问全留在主进程。
//
//   npx electron desktop/main.cjs
//   npx electron desktop/main.cjs --data-dir D:\path\to\data

const { app, BrowserWindow, dialog, shell } = require('electron')
const { createServer } = require('node:http')
const { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join, resolve, sep } = require('node:path')

// asar 归档内的文件不能被 import() 加载，运行时代码都配了 asarUnpack。打包后
// __dirname 指向 app.asar\desktop，真正可读的代码在同级 app.asar.unpacked\desktop，
// 所以要把路径前缀切过去；开发模式没有 asar 这一层，保持原样。
const ASAR_SEG = `app.asar${sep}`
const UNPACKED_DIR = __dirname.includes(ASAR_SEG)
  ? __dirname.replace(ASAR_SEG, `app.asar.unpacked${sep}`)
  : __dirname
const RUNTIME_ROOT = resolve(UNPACKED_DIR, '..')
// 激活种子在构建时由 electron-builder 写进 package.json 的 environment 字段，
// 但打包后 Electron 不保证把它注入 process.env，这里显式读取并注入，避免
// getSeed() 落到占位值导致真实激活码全部无效。
try {
  const pkg = JSON.parse(readFileSync(join(RUNTIME_ROOT, 'package.json'), 'utf8'))
  for (const [key, value] of Object.entries(pkg.environment || {})) {
    if (process.env[key] == null) process.env[key] = value
  }
} catch { /* 读不到就不注入，行为与之前一致 */ }
// 打包后没人看得见控制台，任何一步都往数据目录写轨迹，否则故障只表现为「窗口一闪就没了」。
const TRACE_FILE = join(process.env.TEMP || '.', 'xiaoyue-desktop-trace.log')
const trace = step => {
  try {
    appendFileSync(TRACE_FILE, `${new Date().toISOString()} ${step} | __dirname=${__dirname} | argv=${JSON.stringify(process.argv.slice(1))}\n`, 'utf8')
  } catch { /* 轨迹写不进去不影响主流程 */ }
}
trace('module-loaded')
// CJS 里没有 import.meta；动态 import 的 ESM 路径用 file URL 表示。
const SERVE_MJS_URL = new URL('file:///' + join(UNPACKED_DIR, 'serve.mjs').replace(/\\/g, '/'))
const ACTIVATION_MJS_URL = new URL('file:///' + join(RUNTIME_ROOT, 'src', 'activation.js').replace(/\\/g, '/'))
// 端口交给系统挑，避免和插件预览（4173）或上一次残留进程抢端口。
const HOST = '127.0.0.1'
// 插件宿主模式由 DSH 注入 react，不走这条路径；桌面端自带 UMD 版。
// 生产版 UMD 由 npm run build 复制进 dist/，与 client.js 同源同白名单，打包后两边都读得到。
const REACT_DEV = 'node_modules/react/umd/react.development.js'
const REACT_DOM_DEV = 'node_modules/react-dom/umd/react-dom.development.js'
const REACT_PROD = 'dist/react.js'
const REACT_DOM_PROD = 'dist/react-dom.js'
const isPackaged = () => app.isPackaged || process.env.DSH_DESKTOP_FILES === 'prod'

function staticFiles() {
  return {
    '/react.js': isPackaged() ? REACT_PROD : REACT_DEV,
    '/react-dom.js': isPackaged() ? REACT_DOM_PROD : REACT_DOM_DEV,
    '/client.js': 'dist/client.js',
  }
}

function dataDir() {
  const fromArgs = process.argv.find((arg, index) => index > 0 && process.argv[index - 1] === '--data-dir')
  const base = fromArgs || join(app.getPath('userData'), 'workspace')
  return resolve(base)
}

// 激活状态存在数据目录的 activation.json，不进 settings.json，不影响插件与 CLI。
function activationFile(dir) {
  return join(dir, 'activation.json')
}

function readActivation(dir) {
  try {
    const raw = JSON.parse(readFileSync(activationFile(dir), 'utf8'))
    return raw && typeof raw === 'object' ? raw : null
  } catch {
    return null
  }
}

function writeActivation(dir, record) {
  writeFileSync(activationFile(dir), JSON.stringify(record, null, 2), 'utf8')
}

/**
 * 门禁判断：返回 'bypassed' | 'activated' | 'locked'。
 * - bypassed：DSH_DESKTOP_ACTIVATION_BYPASS=1，直接放行。
 * - activated：本地有有效激活记录（签名 + 机器匹配）。
 * - locked：需要激活。此时若种子未配置，说明客户端有问题，记录原因供激活页提示。
 */
function activationState(dir, activation) {
  if (activation.shouldBypass()) return 'bypassed'
  const record = readActivation(dir)
  if (record && activation.verifyActivation(record, activation.getSeed())) return 'activated'
  return 'locked'
}

function requireBuild() {
  if (!existsSync(join(RUNTIME_ROOT, 'dist', 'client.js'))) {
    dialog.showErrorBox('缺少前端构建', '请先运行 npm run build，再启动桌面客户端。')
    app.quit()
    return false
  }
  return true
}

async function startServer(backend, ctx) {
  const server = createServer(async (req, res) => {
    try {
      await route(backend, req, res, ctx)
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
    server.listen(0, HOST, ok)
  })
  return server
}

function pageHtml() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>小钥工作台</title>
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

/**
 * 激活页：纯静态 HTML + 一段 fetch 脚本，风格与主界面一致（米白底）。
 * 二维码位置先用文字占位，后续拿到公众号二维码图后替换 img src 即可。
 */
function activationPageHtml() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>激活小钥工作台</title>
<style>
html,body{height:100%;margin:0;font-family:"Microsoft YaHei","PingFang SC",sans-serif;background:#f5f2ec;color:#2b2620}
.wrap{min-height:100%;display:flex;align-items:center;justify-content:center;padding:24px}
.card{width:420px;background:#fff;border:1px solid #e6e0d4;border-radius:12px;padding:32px;box-shadow:0 8px 24px rgba(43,38,32,.06)}
h1{font-size:20px;margin:0 0 8px}
p{font-size:13px;color:#6f675c;line-height:1.7;margin:0 0 16px}
.qr{width:180px;height:180px;margin:0 auto 16px;display:flex;align-items:center;justify-content:center;background:#fff;border:1px solid #e6e0d4;border-radius:8px}
.qr img{width:160px;height:160px;display:block}
input{width:100%;box-sizing:border-box;font-size:18px;letter-spacing:4px;text-align:center;padding:10px 12px;border:1px solid #cfc6b6;border-radius:8px;background:#fff;color:#2b2620;outline:none}
input:focus{border-color:#8a7c5f}
button{width:100%;margin-top:14px;padding:10px;font-size:15px;border:0;border-radius:8px;background:#2b2620;color:#fff;cursor:pointer}
button:disabled{opacity:.5;cursor:default}
.msg{margin-top:12px;font-size:13px;min-height:20px;text-align:center}
.msg.err{color:#b3261e}
.msg.ok{color:#2e7d32}
</style></head><body><div class="wrap"><div class="card">
<h1>激活小钥工作台</h1>
<p>微信扫码关注公众号，回复「<b>激活码</b>」获取激活码，粘贴到下方输入框完成激活。激活码与本机绑定，换机需重新激活。</p>
<div class="qr"><img src="/assets/wechat-official.webp" alt="公众号二维码：小钥AI" width="160" height="160"></div>
<form id="f">
<input id="code" maxlength="9" placeholder="XXXX-XXXX" autocomplete="off" spellcheck="false">
<button id="btn" type="submit">激活</button>
<div class="msg" id="msg"></div>
</form>
</div></div>
<script>
const input = document.getElementById('code')
const btn = document.getElementById('btn')
const msg = document.getElementById('msg')
// 输入时自动分段并大写，只保留 Base32 字母表字符（排除 0/O/1/I）。
input.addEventListener('input', () => {
  const cleaned = input.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '').slice(0, 8)
  input.value = cleaned.length > 4 ? cleaned.slice(0, 4) + '-' + cleaned.slice(4) : cleaned
})
document.getElementById('f').addEventListener('submit', async event => {
  event.preventDefault()
  btn.disabled = true
  msg.className = 'msg'
  msg.textContent = '正在验证…'
  try {
    const res = await fetch('/activate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: input.value }),
    })
    const data = await res.json()
    if (res.ok && data.ok) {
      msg.className = 'msg ok'
      msg.textContent = '激活成功，正在进入…'
      // 主进程收到有效激活码后会主动把本窗口刷新到主界面。
    } else {
      msg.className = 'msg err'
      msg.textContent = data.error || '激活失败，请检查激活码。'
      btn.disabled = false
    }
  } catch (err) {
    msg.className = 'msg err'
    msg.textContent = '网络错误：' + err.message
    btn.disabled = false
  }
})
</script></body></html>`
}

/** 处理激活码提交：校验、落盘、通知窗口刷新到主界面。 */
async function handleActivate(req, res, ctx) {
  const send = (status, body) => {
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(body))
  }
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (Buffer.byteLength(raw) > 1024) return send(413, { error: '请求过大。' })
  }
  let code = ''
  try {
    code = String(JSON.parse(raw || '{}').code ?? '')
  } catch {
    return send(400, { error: '请求格式错误。' })
  }
  const { activation } = ctx
  if (!activation.isValidFormat(code)) return send(400, { error: '激活码格式不正确，应为 8 位字母数字（如 ABCD-2345）。' })
  if (!activation.verifyCode(code, activation.getSeed())) return send(401, { error: '激活码无效，请核对后重试。' })
  const seed = activation.getSeed()
  const record = {
    code: code.replace(/[-\s]/g, '').toUpperCase(),
    machineId: activation.machineId(),
    activatedAt: new Date().toISOString(),
  }
  record.signature = activation.signActivation(record, seed)
  writeActivation(ctx.dir, record)
  trace('activated')
  // 通知当前窗口刷新到主界面。
  const win = BrowserWindow.getAllWindows()[0]
  if (win && !win.isDestroyed()) {
    win.webContents.loadURL(`http://${HOST}:${ctx.port}/`)
  }
  return send(200, { ok: true })
}

async function route(backend, req, res, ctx) {
  const path = new URL(req.url, 'http://local').pathname
  if (path.startsWith('/dsh-xiaoyue-write-flow')) return backend.handler(req, res)
  if (path === '/' || path === '/index.html') {
    const state = activationState(ctx.dir, ctx.activation)
    if (state === 'locked') {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      return res.end(activationPageHtml())
    }
    res.setHeader('content-type', 'text/html; charset=utf-8')
    return res.end(pageHtml())
  }
  if (path === '/activate' && req.method === 'POST') {
    return handleActivate(req, res, ctx)
  }
  const file = staticFiles()[path]
  if (file) {
    res.setHeader('content-type', 'text/javascript; charset=utf-8')
    return res.end(readFileSync(join(RUNTIME_ROOT, file)))
  }
  if (path === '/assets/wechat-official.webp') {
    res.setHeader('content-type', 'image/webp')
    return res.end(readFileSync(join(RUNTIME_ROOT, 'client', 'assets', 'wechat-official.webp')))
  }
  res.statusCode = 404
  res.end('not found')
}

async function createWindow(server) {
  const { port } = server.address()
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: '小钥工作台',
    backgroundColor: '#f5f2ec',
    webPreferences: {
      // 界面只是普通网页；所有能力都经 HTTP 走主进程里的 handler。
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  win.removeMenu()
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  await win.loadURL(`http://${HOST}:${port}/`)
  return win
}

function writeLog(dir, port) {
  // 打包后控制台看不到输出，把地址写进数据目录便于排查。
  try {
    writeFileSync(join(dir, 'desktop.log'), `desktop http://${HOST}:${port}\ndataDir ${dir}\nfiles ${isPackaged() ? 'prod' : 'dev'}\n`, 'utf8')
  } catch { /* 日志写不进去不影响主流程 */ }
}

app.whenReady().then(async () => {
  trace('app-ready')
  if (!requireBuild()) return
  const dir = dataDir()
  mkdirSync(dir, { recursive: true })
  // 打包后没人看得见控制台，任何失败都写进数据目录，否则表现为「窗口一闪就没了」。
  const fail = stage => err => {
    try {
      writeFileSync(join(dir, 'desktop-error.log'), `[${stage}] ${err?.stack || err}\n`, 'utf8')
    } catch { /* 忽略 */ }
    dialog.showErrorBox('桌面客户端启动失败', `${stage}：${err?.message || err}`)
  }
  process.on('uncaughtException', fail('uncaughtException'))
  process.on('unhandledRejection', fail('unhandledRejection'))
  // serve.mjs 与 activation.js 都是 ESM，主进程是 CJS：用动态 import 引入。
  trace('importing-serve')
  const [serve, activation] = await Promise.all([
    import(SERVE_MJS_URL.href),
    import(ACTIVATION_MJS_URL.href),
  ])
  const { createDesktopBackend } = serve
  trace('serve-imported')
  const backend = createDesktopBackend({
    dataDir: dir,
    // 备份导出等下载走系统保存对话框，而不是浏览器下载。
    saveDownload: async (buffer, filename) => {
      const { canceled, filePath } = await dialog.showSaveDialog({ defaultPath: filename })
      if (canceled || !filePath) return null
      writeFileSync(filePath, buffer)
      return filePath
    },
  })
  const ctx = { dir, activation }
  const server = await startServer(backend, ctx)
  ctx.port = server.address().port
  trace('server-started')
  const win = await createWindow(server)
  trace('window-loaded')
  writeLog(dir, ctx.port)
  // 门禁状态只写轨迹与日志，不弹窗：未激活时窗口里显示的就是激活页。
  const state = activationState(dir, activation)
  trace(`activation-${state}`)
  console.log(`[desktop] 数据目录：${dir}`)
  console.log(`[desktop] 端口：${ctx.port}`)
  console.log(`[desktop] 激活状态：${state}`)
  console.log(`[desktop] 模型：${backend.llmConfig.model || '（未配置）'}`)

  win.on('closed', async () => {
    backend.handler.dispose?.()
    await new Promise(ok => server.close(ok))
    app.quit()
  })
  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) await createWindow(server)
  })
}).catch(err => {
  console.error(err?.stack || err?.message || err)
  dialog.showErrorBox('启动失败', String(err?.message || err))
  app.quit()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
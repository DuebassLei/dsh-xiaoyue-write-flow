// 微信小钥工作台独立 CLI：复用 src/*.js 核心能力，供外部 Agent 与脚本调用。
// 不修改 DSH 插件逻辑；默认共享 <DSH_HOME>/dsh-xiaoyue-write-flow 数据目录，也可通过 --data-dir 隔离。
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { hasJsonFlag, extractCommand, parseSubcommandArgs, emitSuccess, UsageError, emitError } from './cli-shared.js'
import { handleLayout, handleSvgCard, handleDetect } from './cli-layout.js'
import { handleSkills, handleArticles, handleInsights } from './cli-articles.js'
import { handleCover } from './cli-cover.js'
import { handleStyle } from './cli-style.js'
import { handleSettings } from './cli-settings.js'
import { handleDraft } from './cli-draft.js'
import { handlePrep, handleCheck } from './cli-prep.js'
import { handleDerive } from './cli-derive.js'
import { handleStudio } from './cli-studio.js'

// 桌面端打包后 src/ 会被解包到 app.asar.unpacked，相对路径找不到 package.json（它留在 asar 内），
// 所以先试相对路径，失败再回退到 asar 内的副本。
async function readRootPackage() {
  const relative = new URL('../package.json', import.meta.url)
  try {
    return JSON.parse(await readFile(relative, 'utf8'))
  } catch {
    const unpacked = fileURLToPath(relative)
    const asarPath = unpacked.replace('app.asar.unpacked', 'app.asar')
    return JSON.parse(await readFile(asarPath, 'utf8'))
  }
}

const { version: VERSION } = await readRootPackage()

const HELP_TEXT = `dsh-xiaoyue-write-flow v${VERSION} — 微信小钥工作台 CLI（兼容 DeepSeek Harness 插件工作区）

用法:
  dsh-xiaoyue-write-flow <command> [options]

子命令:
  prep <list|note|bag>           管理备稿纸条、选题袋/商单袋与外部 Markdown 原地成稿
  check <file.md|->              零成本发布防踩坑体检（媒体/占位/标题/商单外链/文字墙/合规词）
  layout <file.md|->             将 Markdown 排成公众号 HTML 页面
  svg-card <kind>                渲染单张公众号 SMIL 动画 SVG 卡片
  detect <file.md|->             调用朱雀文本检测并定位标红段落
  cover [file.md|-]              生成 2.35:1 公众号封面（支持 --prompt-only / --prompt-file）
  draft <push|verify>            校验公众号凭证或将排版后的文章推送到草稿箱
  settings <get|set>             查看或更新工作区配置（作者/标语/默认排版/体检词/凭证）
  skills                         查看当前工作区生效的技能文件路径（内置或个人覆盖）
  articles <list|get|import>     管理工作区稿件（与 DSH 插件实时共享）
  insights <import|summary>      导入公众号后台数据或输出复盘指标
  style <status|presets|list|switch|analyze|preview|apply|restore>
                                 管理个人写作风格（支持 --prompt-only）
  derive <markdown|thread|xhs> <id>
                                 一稿多发：导出通用 Markdown 或生成串推/小红书
  studio <plan|options|catalog|sync-pack|single|series|comic|apply|edit|stitch|list|show|retry|continue|cancel>
                                 画室：单张/系列/漫图生成、回写封面/插图/图库与资源包管理

全局选项:
  --json                         仅在 stdout 输出单行结构化 JSON（供 Agent 解析）
  --data-dir <path>              指定工作区目录（默认 <DSH_HOME>/dsh-xiaoyue-write-flow）
  -v, --version                  显示版本号
  -h, --help                     显示帮助（支持 dsh-xiaoyue-write-flow <command> --help）
`

export async function runCli(argv = [], rawIo = {}) {
  const io = {
    stdin: rawIo.stdin ?? process.stdin,
    stdout: rawIo.stdout ?? process.stdout,
    stderr: rawIo.stderr ?? process.stderr,
    env: rawIo.env ?? process.env,
    fetchImpl: rawIo.fetchImpl ?? fetch,
    ctx: rawIo.ctx ?? null,
    exportXhsDeckImpl: rawIo.exportXhsDeckImpl ?? null,
  }
  const isJson = hasJsonFlag(argv)
  const secrets = []
  try {
    const found = extractCommand(argv)
    if (!found) {
      const { values } = parseSubcommandArgs(argv)
      if (values.version) {
        return emitSuccess(io, values.json, { version: VERSION }, VERSION)
      }
      return emitSuccess(io, values.json, { version: VERSION, help: HELP_TEXT }, HELP_TEXT)
    }
    const { command, index } = found
    const subArgv = [...argv.slice(0, index), ...argv.slice(index + 1)]
    switch (command) {
      case 'prep': return await handlePrep(subArgv, io, secrets)
      case 'check': return await handleCheck(subArgv, io)
      case 'layout': return await handleLayout(subArgv, io)
      case 'svg-card': return await handleSvgCard(subArgv, io)
      case 'skills': return await handleSkills(subArgv, io)
      case 'articles': return await handleArticles(subArgv, io)
      case 'insights': return await handleInsights(subArgv, io)
      case 'detect': return await handleDetect(subArgv, io, secrets)
      case 'cover': return await handleCover(subArgv, io, secrets)
      case 'style': return await handleStyle(subArgv, io, secrets)
      case 'settings': return await handleSettings(subArgv, io, secrets)
      case 'draft': return await handleDraft(subArgv, io, secrets)
      case 'derive': return await handleDerive(subArgv, io, secrets)
      case 'studio': return await handleStudio(subArgv, io, secrets)
      default:
        throw new UsageError(`未知命令：${command}。运行 dsh-xiaoyue-write-flow --help 查看可用子命令。`)
    }
  } catch (err) {
    return emitError(io, isJson, err, secrets)
  }
}

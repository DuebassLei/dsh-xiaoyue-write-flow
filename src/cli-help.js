// CLI 帮助文案：各子命令的 SUB_HELP 用法说明。


import { STYLES, THEMES, SVG_CARD_KINDS } from './layout.js'
import { COVER_STYLES } from './cover-styles.js'
import { COVER_RESOLUTIONS, COVER_FORMATS, COVER_PROVIDERS } from './cover-options.js'
import { XHS_DESIGN_STYLE_OPTIONS } from './xhs-style-kits.js'
import { XHS_STYLE_PRESETS } from '../client/xhs-card-html.js'
import { MAX_STUDIO_ITEMS } from './studio-options.js'



export const SUB_HELP = {
  layout: `用法: dsh-xiaoyue-write-flow layout <file.md|-> [options]
选项:
  --style <id>       正文风格（${STYLES.join(', ')}）
  --theme <id>       配色主题（${THEMES.join(', ')}）
  --banner <json>    开头横幅规格 JSON 文件（按 skills/banner.md 生成）
  --follow-card      包含文末关注卡
  --out <file.html>  输出 HTML 到文件（推荐 Agent 配合 --json 使用，避免大体积 HTML 占满上下文）
  --data-dir <path>  指定工作区目录
  --json             输出单行 JSON`,

  'svg-card': `用法: dsh-xiaoyue-write-flow svg-card <kind> --title <标题> (--line <条目>... | --lines-file <文件|->) [options]
卡型 (<kind>):
  ${SVG_CARD_KINDS.join(', ')}
选项:
  --title <text>     卡片标题（必填）
  --line <text>      卡片条目（可重复传入）
  --lines-file <f>   从文件或 -（stdin）按行读取条目
  --style <id>       正文风格（默认 std）
  --theme <id>       配色主题（默认 orange）
  --out <file.html>  输出 HTML 到文件
  --json             输出单行 JSON`,

  detect: `用法: dsh-xiaoyue-write-flow detect <file.md|-> [options]
选项:
  --key <key>        朱雀 API Key（默认读环境变量或工作区设置）
  --endpoint <url>   自定义 EdgeOne 网关地址（仅支持 https://）
  --data-dir <path>  指定工作区目录
  --json             输出单行 JSON`,

  cover: `用法: dsh-xiaoyue-write-flow cover <file.md|-> [options]
      dsh-xiaoyue-write-flow cover --prompt-file <file|-> [options]
选项:
  --style <id>       封面风格（内置：${COVER_STYLES.map(s => s.id).join(', ')}，以及工作区本地自定义风格 ID，默认 classic）
  --resolution <r>   分辨率（${COVER_RESOLUTIONS.join(', ')}，默认 2K）
  --format <fmt>     输出格式（${COVER_FORMATS.join(', ')}，默认 png）
  --provider <p>     生图提供方（${COVER_PROVIDERS.map(p => p.id).join(', ')}）
  --prompt-only      零密钥模式：仅输出封面模板、slots、fragments、personSegments 及 system/user
  --prompt-file <f>  直接读取最终生图提示词文件（或 - 读 stdin），跳过模型填槽直接生图并裁切
  --out <file>       将裁切后的 2.35:1 封面另存到指定路径
  --model <id>       覆盖独立模型名称
  --base-url <url>   覆盖独立模型接口地址
  --data-dir <path>  指定工作区目录
  --json             输出单行 JSON`,

  skills: `用法: dsh-xiaoyue-write-flow skills [options]
说明: 列出当前工作区各技能（writer/headline/humanizer/cover 等）实际生效的文件路径及来源（user/bundled）。
选项:
  --data-dir <path>  指定工作区目录
  --json             输出单行 JSON`,

  articles: `用法: dsh-xiaoyue-write-flow articles <list|get|import> [options]
子命令:
  list [--archived]        列出稿件（默认未归档）
  get <id>                 读取指定稿件 Markdown 与元数据
  import <file.md|->       导入 Markdown 到工作区（与 DSH 插件实时共享）`,

  insights: `用法: dsh-xiaoyue-write-flow insights <import|summary> [options]
子命令:
  import <file.xls> [--range 7|30|all]  导入公众号后台导出 XLS
  summary [--range 7|30|all]            输出复盘汇总指标`,

  style: `用法: dsh-xiaoyue-write-flow style <status|presets|list|switch|analyze|preview|apply|restore> [options]
子命令:
  status                                                     查看个人风格启用状态
  presets                                                    查看内置预设风格档案
  list                                                       查看当前工作区全部风格档案（预设 + 本机）
  switch <id> [--no-writer] [--no-headline]                  切换激活的风格档案（style list 里的 id）
  analyze <f1.md|-> [f2.md...] [--note <t>] [--out <p.json>] [--prompt-only]
                                                             分析参考文章提炼风格档案
  preview <profile.json|-> [--topic <t>] [--prompt-only]     按风格档案现场试写
  apply <profile.json|-> [--id <档案id>] [--no-writer] [--no-headline]
                                                             启用个人风格并写入 skills/（预设 ID 或本机档案 ID）
  restore [--backup]                                         恢复内置默认风格（或恢复 .bak 备份）`,

  settings: `用法: dsh-xiaoyue-write-flow settings <get|set> [options]
子命令:
  get                                  查看当前工作区公开配置（不含明文密钥）
  set [options]                        更新工作区配置（自动以 600 权限写入 settings.json）
常用 set 选项:
  --author <name>                      品牌账号名称（用于文末关注卡）
  --slogan <text>                      文末关注卡标语
  --style <id>                         默认正文风格（${STYLES.join(', ')}）
  --theme <id>                         默认配色主题（${THEMES.join(', ')}）
  --cover-provider <${COVER_PROVIDERS.map(p => p.id).join('|')}>
                                       默认封面生图提供方
  --ark-model <id> / --bailian-model <id> / --minimax-model <id> / --gemini-model <id> / --openai-model <id>
                                       默认封面生图模型
  --portrait-url <https://...|"">      封面人物参考图地址（传空字符串清除）
  --zhuque-key / --ark-key / --bailian-key / --minimax-key / --gemini-key / --openai-key <key>
                                       保存对应服务密钥（传空字符串清除）
  --gemini-base-url <https://...|"">   Google Gemini 自定义 API 地址（选填，传空字符串恢复官方地址）
  --openai-base-url <https://...|"">   OpenAI 自定义 API 地址（选填，传空字符串恢复官方地址）
  --compat-base-url <https://...>      自定义（OpenAI 兼容）生图接口地址，通常以 /v1 结尾；本机服务可用 http://127.0.0.1
  --compat-key <key>                   自定义生图接口 API Key（传空字符串清除）
  --compat-model <id>                  自定义生图接口的模型名，原样发给接口
  --compat-cover-size / --compat-inline-size <宽x高|"">
                                       封面 / 插图请求尺寸（默认 1536x1024，传空字符串表示不发 size）
  --compat-edits <on|off>              是否把参考图发到 /images/edits（图生图，默认 off）
  --compat-extra-body <json|"">        额外请求参数（JSON 对象，不能包含 prompt，最多 4 KB）
  --mp-name / --mp-author / --mp-app-id / --mp-app-secret <val>
                                       保存公众号名称、草稿作者、AppID、AppSecret
  --from-json <file|->                 可一次写入多账号：{"mpAccounts":[...],"mpDefaultId":"..."}
  --preflight-words <词1,词2>          发布体检自定义提醒词（逗号分隔，传空字符串清空）
  --from-json <file|->                 从 JSON 文件或 stdin 批量读取配置补丁（适合传密钥）`,

  check: `用法: dsh-xiaoyue-write-flow check <file.md|-> [options]
说明: 零模型成本、确定性的发布防踩坑体检（外链/文字墙/合规词/商单约束仅提醒，绝不阻断发布）。
选项:
  --title <text>                       覆盖待检查的标题（默认取 Markdown 一级标题）
  --bag <bagId>                        载入指定商单袋的必带信息与禁忌红线参与体检（与 --article 互斥）
  --article <articleId>                载入指定稿件关联的商单约束参与体检（与 --bag 互斥）
  --fail-on-blocking                   存在阻断项（媒体/占位/空标题/超 64 字标题）时以退出码 1 结束
  --data-dir <path>                    指定工作区目录（读取 fixedLines 与 preflightWords）
  --json                               输出单行结构化 JSON`,

  draft: `用法: dsh-xiaoyue-write-flow draft <push|verify> [options]
子命令:
  verify [--account <账号id|AppID>] [--app-id <id>] [--app-secret <secret>]
                                       校验公众号凭证与 IP 白名单
  push <file.md|-> [options]           将 Markdown 排版后推送到公众号草稿箱
push 选项:
  --account <账号id|AppID>             选择要推送的公众号账号（默认用「设置 → 公众号凭证」里的默认账号）
  --title <text>                       覆盖草稿标题（默认取 Markdown 一级标题，上限 32 字）
  --author <text>                      覆盖草稿作者（默认取 settings.mp.author）
  --style <id> / --theme <id>          正文风格与配色主题
  --banner <spec.json>                 开头横幅规格 JSON 文件
  --follow-card                        包含文末关注卡
  --avatar <https://...>               关注卡/横幅头像地址（留空使用首字徽章）
  --cover <file.png|jpg>               本地封面图（留空自动上传纯色占位图并提示）
  --bag <bagId>                        载入指定商单袋的商单约束参与推送前体检（与 --article 互斥）
  --article <articleId>                载入指定稿件关联的商单约束参与推送前体检（与 --bag 互斥）
  --app-id <id> / --app-secret <sec>   临时覆盖公众号凭证（也支持环境变量 WECHAT_APP_ID / WECHAT_APP_SECRET）
  --dry-run                            仅在本地完成排版与完整体检，不调用微信接口
  --force                              忽略阻断级预检问题（本地图/飞书图/占位/标题超长等）强制推送`,

  prep: `用法:
  dsh-xiaoyue-write-flow prep list [--bags] [--notes] [--sponsored] [--json]
  dsh-xiaoyue-write-flow prep note <text|-> [--bag <bagId>] [--image <path>] [--json]
  dsh-xiaoyue-write-flow prep bag create <title> [--sponsored] [--partner <name>] [--date YYYY-MM-DD]
                        [--selling-points <text>] [--must-include <csv>] [--taboo <csv>] [--json]
  dsh-xiaoyue-write-flow prep bag export <bagId> [--out <file>] [--json]
  dsh-xiaoyue-write-flow prep bag promote <bagId> --markdown <file|-> [--operation-id <id>] [--json]
说明:
  管理「备稿」模块的纸条与选题袋/商单袋，与 DSH 插件实时共享 prep.json 和 prep-assets/。
全局选项:
  --data-dir <path>                    指定工作区目录
  --json                               输出单行结构化 JSON`,

  derive: `用法:
  dsh-xiaoyue-write-flow derive markdown <articleId> [--target zhihu|juejin|blog] [--out <file.md>]
  dsh-xiaoyue-write-flow derive thread   <articleId> [--variant jike|x] [--force] [--prompt-only]
  dsh-xiaoyue-write-flow derive xhs      --options
  dsh-xiaoyue-write-flow derive xhs      <articleId|file.md|-> [--style <id>] [--design-prompt <text>] [--ref-image <path>]
                                [--theme <preset>] [--decor <preset>] [--decor-scope <scope>]
                                [--out-dir <dir>] [--no-png] [--force] [--prompt-only]
  dsh-xiaoyue-write-flow derive xhs apply <articleId|file.md|-> <deck.json|-> [--style <id>] [--theme <preset>] [--decor <preset>] [--decor-scope <scope>] [--out-dir <dir>] [--no-png]
  dsh-xiaoyue-write-flow derive xhs render <articleId> --out-dir <dir> [--run <runId>] [--theme <preset>] [--decor <preset>] [--decor-scope <scope>] [--no-png]
  dsh-xiaoyue-write-flow derive xhs push   <articleId> [--account <账号id|AppID>] [--run <runId>] [--theme <preset>] [--decor <preset>] [--decor-scope <scope>] [--out-dir <dir>] [--new] [--dry-run]
  dsh-xiaoyue-write-flow derive xhs history <articleId>
  dsh-xiaoyue-write-flow derive xhs use <articleId> <runId>
说明:
  基于工作区稿件或本地 Markdown 文件，导出通用 Markdown 或提炼即刻/X 串推、小红书图文。
  小红书支持 ${XHS_DESIGN_STYLE_OPTIONS.length} 套视觉风格、自定义设计想法、参考图、${XHS_STYLE_PRESETS.length} 套配色主题、6 套矢量背景氛围装饰，以及 --out-dir 直接输出文案、preview.html 与 2× 高清 PNG/GIF。
常用选项:
  --options                            列出小红书可选风格、配色主题、背景氛围装饰与作用范围（供 Agent 生成前向用户确认）
  --style <id>                         小红书视觉风格（${XHS_DESIGN_STYLE_OPTIONS.map(s => s.id).join('/')}）
  --design-prompt <text>               自定义小红书设计想法（可单独使用，也可与 --style 叠加）
  --ref-image <path>                   本地参考图路径（PNG/JPEG/WebP，可重复传入，最多 10 张）
  --theme <preset>                     小红书配色主题（claude/editorial/tech/emerald/bold/ink/cream/rose/matcha/theme）
  --decor <preset>                     背景氛围装饰（auto/silk-dots/editorial-frame/orbital-arc/swiss-grid/ink-wash/blueprint-tech/none）
  --decor-scope <scope>                装饰作用范围（smart/cover/all/none）
  --out-dir <dir>                      导出目录：写入 post.txt、deck.json、preview.html 及 2× 高清 PNG（需本机 Chrome/Chromium）
  --no-png                             配合 --out-dir 跳过无头 Chrome 截屏，仅导出文案、JSON 与 HTML 预览
  --target <zhihu|juejin|blog>         通用 Markdown 目标平台（默认 blog）
  --variant <jike|x>                   串推平台（默认 jike）
  --out <file.md>                      将通用 Markdown 写入文件
  --force                              覆盖已手动修改过的派生稿
  --prompt-only                        仅输出提示词与输入段落，不调用模型也不写库
  --model / --base-url                 覆盖独立模型配置
  --data-dir <path>                    指定工作区目录
  --json                               输出单行结构化 JSON`,

  studio: `用法: dsh-xiaoyue-write-flow studio <子命令> [options]
子命令:
  options [--json]                      列出画室配方选项、比例/模式与模型能力
  catalog [--kind style|layout|color|tone] [--group 分组] [--search 编号或名称] [--json]
                                        查看资源包素材（本地目录/缓存/离线）
  sync-pack [--source auto|github|gitee] [--pack-dir <本地 handraw-style 目录>]
                                        同步资源包到本机缓存或配置本地资源目录
  single --prompt "..." [options]       生成单张图并落盘
  plan --mode series --topic "..." --count 6 [--layout-mode ai|fixed|none] [--layout 编号]
       [--layout-requirement "..."] [--recipe 配方.json] [--json]
                                        只规划分镜（不调用生图）：series 输出 cards，comic 输出 pages
  series --topic "..." --count 6 [options]
                                        系列套图（1–${MAX_STUDIO_ITEMS} 张）：AI 规划（无模型时占位回退）+ 共享配方
                                        --article <稿件编号> 带入文章正文摘要作为母题/规划参考
                                        --layout-mode ai|fixed|none --layout <图型编号> --layout-variant 1-7（SC-021 构图变体）
                                        --layout-requirement "..."
                                        --recipe 配方.json（导出配方可含 items） --sample-only 仅出首张样张
                                        --watch 打印进度 --out <目录> --ref <本地图片> --ref-role <角色> --json
  comic --source prose.txt [--pages 6] [options]
                                        漫图制作（2–${MAX_STUDIO_ITEMS} 页）；--article <稿件编号> 取稿件正文
  list / show <jobId> / retry <jobId> [--item <id>] / continue <jobId> / cancel <jobId>
  apply <jobId> --item <id> --target cover|inline|library [--article <id>] [--block <段落 id>] [--json]
                                        把作品回写为稿件封面（仅派生 47:20 副本，不改画室原图）/ 正文插图 / 图库
  edit <jobId> --item <id> --instruction "..." [--edit-mode rewrite|inpaint] [--mask-file mask.png] [--out <目录>] [--json]
                                        整图改写或带蒙版的局部重绘（旧图保留为历史版本，最多 5 版）
  stitch <jobId> [--out <目录>] [--json] 把已完成的图片按页序竖条拼接为长图 PNG
single 选项:
  --style <编号> --style2 <编号> --fusion     画风与双画风融合
  --layout <编号> --color <编号> --tone <编号> --ratio <比例>
  --mode <graphic-text|pure-image> --whitespace <none|moderate|high>
  --language <auto|zh|en|both> --extra <补充说明> --mood <氛围>
  --provider <id> --model <id> --resolution <1K|1.5K|2K>
  --ref <本地图片> --ref-role <style|subject|pose|composition|outfit|scene|anchor>
  --out <目录> --title <标题> --json
  --pack-dir <目录>                     等价于 studio.packDir / HANDRAW_PACK_DIR
  --data-dir <path>                     指定工作区目录`,
}

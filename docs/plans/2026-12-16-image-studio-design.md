# 图片生成 · 画室（单张 / 系列统一风格 / 漫图）设计方案

**状态：** 设计已定稿（5 项决策已确认，见第 6 节），待实施
**日期：** 2026-12-16
**范围：** 在现有封面生成、正文插图基础上，新增独立「画室」工坊（顶层入口名 **画室**），覆盖单张图、多张统一风格（系列套图）、漫图制作（漫画分镜/四格）三种场景。
**参考实现：**
- https://github.com/yang0/handraw-client （Apache-2.0，本地分析副本 `/tmp/handraw`）
- https://github.com/yang0/handraw-style （画风资源源头；内含 DSH 原生插件 `plugins/dsh-handraw-style`，本地分析副本 `/tmp/hs`、`/tmp/hs-repo`）

---

## 0. 结论先行

1. **不另起一套生图管线。** 本地 `src/cover.js` 已有 7 家 provider 适配、错误中文化、24MB 兜底、超时与重定向防护；`generateCoverImage(provider, prompt, options, fetchImpl)` 已经是统一入口。新功能只需在其上补两件事：**多参考图**（目前只接受单张 `referenceImage`）和**按比例取尺寸**（目前只有封面 47:20 裁切与插图 16:9 两套固定尺寸）。封面/插图原有的保存与裁切逻辑一律不动。
2. **引入「配方（Recipe）」作为唯一状态。** 画风（可双画风融合）+ 图型（版式）+ 主题色 + 影调 + 比例 + 模式（纯图/图文）+ 清晰度 + 补充说明，统一成一个可序列化对象。单张图是「配方 + 1 个主题」，系列图是「配方 + N 个主题（N ≤ 12）」，漫图是「配方 + 分镜页列表（含旁白/气泡开关，页数 ≤ 12）」。这直接对应 handraw-client 的 `Recipe` 与 `prompt.Input`。
3. **系列一致性的三层保障**（照搬 handraw 经实践验证的做法）：
   - 配方锁定：整套共用同一套 style/style2/layout/color/tone/mode/ratio；
   - 文本锚点：把系列总纲压成 ≤420 字的「同套系列图文一致性锚点」拼进每一张的补充要求；
   - 图像锚点（可选）：第 1 张作为「首图版式与画风锚点」参考图，后续张在模型支持参考图时附带，并配专门的参考图角色指令（只继承风格版式，禁止照抄标题文字与主体构图）。
4. **漫图即「漫画分镜图型 + 分镜规划 + 旁白/气泡开关」**，不是新画种。handraw 里“漫图”对应的是 layouts 资源中 `SB-*` comic-storyboard 类别（四格起承转合、大格+小格、中央大格、对角切割等）以及 `ComicNarration / ComicBubble` 两个布尔开关；小说漫画推文（漫剧）是它在批量/视频侧的延伸。本地 V1 只做**漫画分镜图型 + 分镜规划 + 角色参考图**，不做漫剧/视频合成。
5. **任务模型沿用本地现有风格**：单 job 串行、逐张落盘、失败隔离可单张重试、job lease 跨进程互斥、状态存 JSON、不引入队列服务。系列图先出第 1 张样张，用户确认后再跑剩余张（付费确认）。
6. **画风/图型/主题色/影调数据直接采用 `yang0/handraw-style` 资源**（与参考项目 handraw-client、dsh-handraw-style 插件同源）：`styles.json`（FA–FI 九组，当前 main 382 条）、`layouts.json`（194 条，含 `SB-*` 漫画分镜 71 条）+ `layouts/*.md` 双语模板、`colors.json`（36 条）、`tones.json`（16 条）及 `images/` 预览图。本仓库**不复制、不打包**这些素材；运行时按「本地资源目录 → 本机缓存 → 在线同步」三级读取（见 3.1.1）。本地已有的自定义风格包（`custom-inline-styles.js`）作为「我的画风」并入画风采单，不破坏现有封面 7 风格。
7. **画室原图永不裁切。** 所有产出按配方比例保持原始尺寸；仅当用户执行「设为封面」时，在生成封面副本时按 47:20 中心/可选焦点临时裁剪，画室作品目录内的原图与元数据保持不变。
8. **张数上限统一为 12**：系列套图 1–12 张、漫图 2–12 页（`MAX_STUDIO_ITEMS = 12`，服务端与 UI 共用同一常量，超限明确报错而非静默截断）。参考项目支持 20 张，本地按决策收紧到 12。
9. **竖条拼长图放 P4**：V1/P3 的漫图导出只有单页图与整组 ZIP；竖条拼长图在 P4 作为导出选项实现，不进入 P3 验收范围。

---

## 1. handraw-client 实现分析

### 1.1 产品与数据

- `docs/product.md`：画风画册（370 画风 / 图型 Layouts / 主题色 Colors / 影调 Tones / 角色道具场景）、配方 Recipe、快门 Quick Shot、批注改图、文章到图文（article-plan）、画布（含小红书 6 图、IP 三视图、漫画四格模板）、系列图（1–20 张，串行、失败单张重试、CSV 导入）。
- 存储：`works/<date>/<runId>/`，含原图、缩略图、`run.json`（原始指令、配方、资源编号、模型、耗时、费用、版本关系 `groupId/parentId/forkOf`）。
- 前端 `web/js/views/series.js`：`studioSession(host,"series",{ docId,title,topic,count,style,style2,layout,layoutMode:"ai"|"fixed",layoutRequirement,color,tone,mood,ratio,mode,resolution,modelRef,textModelRef,cards:[{title,theme,text,layout}],selected,composerMode,activeRun })`。
  - 左栏：共享配方（整组共用）+ 选中单张检查器（本图标题/主题/画面文字/本图图型、前移后移删除）；
  - 右栏：CSV 导入/粘贴、导出 ZIP、图集舞台、缩略图轨（上限 20）；
  - 生成：`POST /api/generate { mode:"series", items }`，每项带 `theme/style/style2/layout/comicNarration/comicBubble/color/tone/mood/ratio/text/mode/extra`；先 `sampleOnly` 出第 1 张，费用超限返回 `needConfirm`；
  - 规划：`POST /api/series/plan { topic,count,layoutMode,fixedLayout,layoutRequirement,styleId,modelRef }`，路由到 harness/provider/site，失败回退本地占位（“第 N 张”）。

### 1.2 提示词组装（`internal/prompt/prompt.go`）

- `Input{ Theme, Style, Style2, Layout, Color, Tone, Mood, Ratio, Text, Mode, Redraw, ComicNarration, ComicBubble, Extra, Model, Language }` → `Result{ Primary, Zh, En, StyleID, LayoutID, ColorID, Tags, UseReference, ReferenceImage, GraphicText }`。
- `Build` 的拼装顺序：
  1. 有 Layout 时：`图型：<名>。主题：<theme>。排版要求：<layout prompt>`（居中/版式骨架），样式/配色插在前面；
  2. 有 Style 时追加：`风格名称…参考作者/风格名称…核心风格特征：<traits>`；若风格带主体偏置（如“女性漫画”），追加**主体忠实约束**（画风只控笔触/线条/配色/肌理，人物身份服饰场景必须忠于主题与参考图）；
  3. 附加项：`画幅：ratio`、`主体限制`、`文字要求`、`Redraw` 重绘指令、`Extra`；
  4. 漫画分镜：`ComicStoryboardTags(narration, bubble)`；**旁白关闭时不加通用 `GraphicTextSuffix`（“图片必须有文字”），防止模型在格子里乱造解说框**；气泡关闭则连图形文字都关掉，得到纯视觉无字漫画；
  5. `Resolve` 决定该风格是否要附带参考图（`UseReference`/`ReferenceImage`），`ForGeneration` 把“请上传本地参考图路径”改写成“所附图片”。
- 关键经验：**“风格参考图”必须配隔离指令**（本地 `STYLE_REFERENCE_DIRECTIVE` 同理），否则模型会照抄参考图主体。

### 1.3 参考图与一致性（`internal/server/h_create.go`）

- `defaultRefRoleDirective` 定义参考图角色：角色长相 / 构图姿势 / 画风质感 / 服装道具 / 场景氛围 / 垫图重绘 / **首图版式与画风锚点（cover_style_anchor）**——继承首图样片风格但禁止照抄标题文字与主体构图。
- `resolveItemRefsAndDirective`：最多 6 张参考图，按角色拼出【参考图使用说明】。
- `executeGenerate`：
  - 每项独立 theme/ratio/refs，共享 `body` 级配方；
  - `seriesOutline` 生成 `【同套系列图文一致性锚点（请保持整套版式留白、字重层级与配色肌理统一，仅聚焦绘制当前页自身主题与文字）】\n<前 420 字>` 拼进每项 `Extra`；
  - `directPrompt` 模式原样使用用户提示词；`promptCustomized` 用 `CustomPrompt`；
  - 参考图能力不足的模型丢弃风格参考图；site 模型对隐藏提示词的受保护资源只传资源编号。
- `xhs_batch_runner.go` 是系列一致性的批量版：`EffectiveCoverVisualAnchor()` 时给第 2 张起附 `P1 首图样片（首图版式与画风锚点）`；小说分镜还按角色设定组装每页参考图 `assembleNovelSlideRefsAndAnchors`（角色锚点图 + 服装切换）。
- `h_novel_promo.go`：漫剧分镜阶段 `comicNarration/comicBubble` 有四种组合，对应不同“图型文字分工铁律”；`visualKind=comic_panel` 映射到 `SB-002 四格起承转合 / SB-003 大格+小格 / SB-006 中央大格爆发 / SB-007 对角切割` 等。

### 1.4 任务与 provider（`internal/jobs/jobs.go`, `internal/providers/providers.go`）

- `Manager` 固定 worker 池 + 每 provider 并发上限 + 站点免费并发临时降档；并发忙错（429/排队满）指数退避重试并计数；站点图片下载 3 次重试；保存阶段“先预览后升级原图”；`RunJSON` 落盘。
- provider 能力表 `model_capabilities.json` 决定尺寸、参考图支持、是否支持 edits（参考图路由）。

### 1.5 handraw 风格资源与 dsh-handraw-style 插件（画室画风来源）

- **源头仓库 `yang0/handraw-style`**（2026-12-16 抓取 main 核对）：
  - `skills/handdraw-style-prompter/references/styles.json`：382 条画风，9 组 `FA 国际社论幽默 / FB 经典绘本叙事 / FC 现代平面艺术 / FD 日本当代插画 / FE 新国风与传统工艺 / FF 3D黏土毛毡与纸雕 / FG 动漫和赛璐璐 / FH 先锋实验与综合媒介 / FI 写实摄影与视觉大片`，每条字段 `{ number, group, reference, generation_name, traits }`（例：`FA-001 / Gemma Correll / Playful Deadpan Doodle / 松散黑线、怪萌人物…`）；画风**没有提示词全文**，由 traits 等代码拼装。
  - `layouts.json`：194 条图型（`comic-storyboard` 71、`infographic` 38、`ecommerce` 24、`logo` 24、`social-card` 24、`ip-character` 13），字段 `{ id, category, name, name_en, image, prompt_file, keywords }`；提示词在 `layouts/<ID>.md`，以 `<!-- zh -->` / `<!-- en -->` 分双语段落（例 SB-002：“四格起承转合，四个等格依次承担铺垫、发展、转折和包袱…”）。
  - `colors.json` 36 条（`C-01…`，含 `prompt_zh/prompt_en`）、`tones.json` 16 条（`T-01…`，含 `desc_zh/desc_en`）、`model_capabilities.json`（按模型判断是否需附画风参考图）、`style_alias_map.json`、`attribution.json`、`version.json`。
  - 图片：`images/individual/<组>/<编号>.webp`、`images/colors/…`、`images/tones/…`、`images/layouts/<类>/<编号>.webp`（实测 FA-001.webp 15KB、SB-002.webp 95KB，GitHub Raw 可直接取）。
  - 参考项目内置快照是这份数据的子集：handraw-client `internal/resources/builtin/references/`（styles 244、layouts 188、colors 36、tones 16，Go embed，`//go:embed all:builtin`，运行时有 `HANDRAW_PACK_DIR` 覆盖与在线官方画风合并 `packWithOnlineOfficial`）。
- **DSH 原生插件 `plugins/dsh-handraw-style`（v0.5.0）** 与本仓库同属 DSH 插件生态，是“画室”交互与数据层最直接的参照：
  - `catalog.js`：`createCatalog(root = 仓库根)` 读 `skills/handdraw-style-prompter/references`，把画风映射为 `{ id:number, group:number.slice(0,2), name:generation_name, author:reference, prompt:traits, image:'individual/<group>/<number>.webp', thumb }`，图型映射为 `{ id, group, name, nameEn, prompt(zh), promptEn, image:'layouts/…', thumb }`；编号白名单正则 `^(?:FA|FB|FC|FD|FE|FF|FG|FH|FI)-\d{3}$`、`^(?:SC|IG|SB|IP|EC|LG)-\d{3}$`、`^C-\d{2}$`、`^T-\d{2}$`；`resolveImage` 校验路径后读 `images/`，不复制素材。
  - `host.js` 路由形态：`/api/handraw-style.catalog | thumb | prompt | settings | generate`；`generate` 支持上传主体图与画风参考图，带参考图走 `images/edits`、无参考图走 `images/generations`，要求返回 `b64_json`；生成图保存到 `$DSH_HOME/handraw-style/generated/`。画室不采用它自带的 GPT Image 接口配置，仍走本地 7 家 provider 层，仅复用其**资源读取与提示词规则**。
  - `prompt.js`：`compilePrompt(design, catalog)` 生成 `{prompt, promptZh, promptEn, language, mode, refs}`；关键常量可直接对齐：`graphicSuffix`（“【图片必须有文字…文字参与构图，图文一体】”）、纯图后缀“纯图模式：画面内不生成额外标题、标识或可读文字”、`whitespaceModes`（moderate/high 留白指令）、`redrawZh/En`（只取五官姿态与场景轮廓、严格按画风重画）、`photoTypesZh/En` 7 种 SC-021 构图类型（每张只选一种，按横竖构图决定左右/上下等分）、`shouldAttachStyleReference(styleId, model, catalog, pref)`（`model_capabilities.json` 判断：强激活画风可不附参考图，未知/第三方模型默认附参考图）。双画风融合原则：`style` 只控角色/主体造型与线条，`style2` 只控场景/环境与空间氛围，仅在交界处协调，严禁混成新画风。
  - 它的“AI 辅助设计”只让模型在既有编号里推荐参数（一次调用、严格校验、不写提示词正文、不覆盖用户手选）——画室沿用同一原则，本地 `studio-planner` 只生成分镜/系列条目，提示词正文始终由本地确定性拼装。

**对本地设计的直接启示：** ①一致性三件套缺一不可；②参考图要区分“风格参考 / 主体参考 / 锚点参考”，且各家模型参考图张数不同；③系列图必须串行出样张再批量；④漫画分镜的“文字开关”要能关掉全局“必须有文字”后缀，否则模型会乱加旁白框；⑤画室画风不要自造词表，直接读 handraw-style 资源并沿用其提示词规则与参考图触发策略。

---

## 2. 本地现状与差距

| 能力 | 现有实现 | 差距 |
| --- | --- | --- |
| 生图适配 | `src/cover.js` 7 家 provider，统一 `generateCoverImage` | 仅单参考图；尺寸表只覆盖封面/插图；无「按比例选尺寸」 |
| 提示词 | `cover-prompt.js` 模板槽位 + `STYLE_REFERENCE_DIRECTIVE` + 禁用词；`inline-assets.js` 四种图型提示词 | 没有“风格+图型+配色+影调”的结构化配方拼装；没有系列锚点/参考图角色指令 |
| 风格 | `cover-styles.js` 7 内置 + 自定义；`custom-inline-styles.js` 风格包 | 画室不沿用封面 7 风格，改为读取 `yang0/handraw-style` 资源包（画风/图型/主题色/影调，见 3.1.1）；自定义风格包并入「我的画风」 |
| 任务 | `startCover` 串行 count 次（≤4）、失败记录、job lease、首图设 `article.cover`；插图 `startInlineJob` 单张 | 任务挂在 article 上；没有独立的、可脱离文章存在的作品存储与多图套系；画室上限 12 张/页 |
| 存储 | 封面/插图存 `<root>/cover-images|inline-images/`，UUID 文件，元数据在 article JSON | 需要独立作品目录（`job.json` + 图片文件） |
| 文本模型 | `src/ai.js` `callModel` / `extractJson` | 可直接用于系列大纲与漫画分镜规划 |
| UI | 稿件右栏「封面」「配图」 | 需要一个独立的「画室」页面（三模式）与 CLI |
| 打包/导出 | `src/zip.js`、`image-ops.js`、`image-library.js` | 系列图 ZIP 导出可直接复用 |

---

## 3. 总体设计

### 3.1 模块划分（沿用现有扁平 `src/` 习惯）

| 文件 | 职责 |
| --- | --- |
| `src/studio-catalog.js` | 画室资源层：读取 `yang0/handraw-style` 资源包（画风/图型/主题色/影调/模型能力/别名/署名），归一化为统一条目；图片路径解析与懒缓存；在线同步（GitHub Raw / Gitee 镜像）与版本信息；合并本地自定义风格包为「我的画风」。见 3.1.1 |
| `src/studio-options.js` | 配方选项与校验：对外暴露当前资源包条目摘要、比例预设、模式、清晰度、`MAX_STUDIO_ITEMS = 12`、provider/模型能力（`studioCapabilities`：参考图张数、可用比例、是否支持 edits）、默认值；引用 `studio-catalog` 做 ID 白名单校验 |
| `src/studio-prompt.js` | `composeStudioPrompt(recipe, item, ctx)`：按 handraw-style / dsh-handraw-style 规则组装最终提示词；`seriesOutlineContext()`、`anchorDirective()`、`refRoleDirective()`、`comicTags()`、`graphicSuffix`/纯图后缀/留白/重绘/SC-021 构图类型；禁词清洗（复用 `cover-prompt.js` 的 blocklist）；`shouldAttachStyleReference` |
| `src/studio-planner.js` | 用 `callModel`+`extractJson` 做系列大纲规划与漫画分镜规划；输出校验（count ≤ 12）、长文截断、回退占位 |
| `src/studio-store.js` | 作品持久化：`<root>/image-studio/jobs/<jobId>/job.json` + `image-<idx>.<ext>`；图片读取校验；删除/清理；配方导出/导入（不含 Key 与图片） |
| `src/studio-runner.js` | 执行引擎：单张、系列（先样张后批量、串行、失败隔离）、漫图（逐页）；job 状态机；job lease；单张重试；返回进度事件所需快照 |
| `src/cover.js`（改） | `generateCoverImage` 增加 `referenceImages: [{dataUrl|url, role}]`、`ratio`/`size` 直传；适配器支持多图（能收几张收几张，超限按能力表丢弃并记录）；其余默认行为不变 |
| `src/host.js`（改） | 新增 `/studio/*` 路由、独立 job 表、SSE/轮询视图、与封面/插图/图库互转（封面回写只裁剪副本，不改原图） |
| `client/studio*.jsx`（新） | 画室页面：模式切换、配方栏（画风/图型选择器带缩略图与编号搜索）、舞台、缩略图轨、检查器 |
| `src/cli.js`（改） | `studio` 子命令（单张 / 系列 / 漫图 / 重试 / 列出 / sync-pack） |

#### 3.1.1 画室画风资源来源与读取策略

**数据源（唯一真源）：** `yang0/handraw-style` 仓库的 `skills/handdraw-style-prompter/references/` + `images/`；与参考项目（handraw-client 内置快照、`plugins/dsh-handraw-style` 的 `catalog.js`）使用同一套编号与字段，不另造画风词表。数量随上游变化，**UI 与文档不硬编码“368/170”**，以资源包 `version.json` 与实际读取结果为准。

**三级读取（优先级从高到低）：**

1. **本地资源目录（只读，不复制）**：设置项 `studio.packDir` 或环境变量 `HANDRAW_PACK_DIR`。允许指向以下任一形态并自动识别：
   - `handraw-style` 仓库根目录（含 `skills/handdraw-style-prompter/references/` 与 `images/`）；
   - `skills/handdraw-style-prompter/references` 目录本身（图片路径回退到同仓库 `images/`，或资源包内的 `images/`）；
   - handraw-client 的 `internal/resources/builtin`（含 `references/` 与图目录）或解压后的资源包。
   路径用 `realpath` 校验必须位于配置根内，拒绝 `..` 穿越；不向资源目录写任何文件。
2. **本机缓存**：`<DSH_HOME>/dsh-xiaoyue-write-flow/image-studio/pack-cache/<version>/`，保存从官方源同步的 `references/*.json`、`layouts/*.md` 与按需下载的预览图/风格参考图。设置页提供「同步/更新画风资源」按钮，CLI 为 `studio sync-pack`；首次进入画室若两级都为空，自动尝试同步一次（失败则展示空状态与引导：填本地目录或重试同步），不阻塞页面。
   - 文本元数据一次性拉取（styles/layouts/colors/tones 合计约 250KB JSON + 194 个 md），来自 `https://raw.githubusercontent.com/yang0/handraw-style/main/...`，失败回退 Gitee 镜像（同 handraw-client 的更新策略）；记录 `version.json` 与 manifest（文件 → SHA-256），更新时增量覆盖；并发用内存 Promise 去重，不重复下载。
   - 图片**懒加载**：列表只请求当前可见缩略图，经 Host 代理路由 `GET studio/pack-image?kind=style|layout|color|tone&id=<编号>` 读取（本地目录直读；缓存缺失则下载并校验后再落盘，仅允许 `.webp` 白名单与上游固定路径模板）。下载失败返回占位图，不影响选择与生成。
   - 资源目录可配置时以本地目录优先；在线同步只在用户触发或自动首次同步时进行。手动 `sync-pack` 在任务运行中允许执行（只换资源不碰 job），但活动任务已保存的 `prompt` 不会重算。
3. **离线兜底**：无资源包且无法联网时，画风采单展示「无可用画风资源」与操作引导；已有 job 查看、重试（沿用 job 内已存 prompt）不受影响；本地自定义风格包「我的画风」仍可见。

**条目归一化（与 `plugins/dsh-handraw-style/catalog.js` 对齐）：**

- 风格 `style`：`{ id: number, group: number.slice(0,2), name: generation_name, author: reference || '', prompt: traits || '', image: 'individual/<group>/<number>.webp', thumb }`，编号校验 `/^(?:FA|FB|FC|FD|FE|FF|FG|FH|FI)-\d{3}$/`；
- 图型 `layout`：`{ id, group: id.slice(0,2), category, name, nameEn: name_en, prompt(取 md 的 zh 段), promptEn(取 en 段), image(去掉 ../../../ 前缀), thumb, keywords }`，编号校验 `/^(?:SC|IG|SB|IP|EC|LG)-\d{3}$/`；md 以 `<!-- zh -->`、`<!-- en -->` 分段；`prompt_zh` 若 JSON 已内联则优先用 JSON；
- 主题色 `color`：`{ id: 'C-01'…, group: category_zh, name: name_zh, nameEn: name_en, prompt: prompt_zh, promptEn: prompt_en, image: 'colors/<id>.webp' }`；
- 影调 `tone`：`{ id: 'T-01'…, group: category_zh, name: name_zh, nameEn: name_en, prompt: desc_zh, promptEn: desc_en, image: 'tones/<id>.webp' }`；
- 别名：读取 `style_alias_map.json`，旧/别名编号规范化为当前编号后校验；未知编号一律 400 拒绝，不静默降级。
- 模型能力：读取 `model_capabilities.json`，用于 `shouldAttachStyleReference`（决定是否把画风预览图作为 `role:'style'` 参考图附带）与 `studioCapabilities` 的缺省参考图张数；provider 侧能力仍以本地 `cover-options.js` 为准，两者取更保守值。
- 自定义画风「我的画风」：通过现有 `listCustomInlineStyles(root)` / `readCustomInlineStyle(root, id)` 读取，映射为 `{ id: 'local:<id>', name, prompt(风格特征), image/thumb: 预览图代理 }`；只读复用，不改变其存储格式。它不走 handraw 编号白名单，单独以 `local:` 前缀校验。

**署名与许可：** 画风卡片展示 `author`/`reference`，图型与资源包展示 `attribution.json` 中的来源与许可说明；本插件包内**不打包**任何 handraw 图片或 JSON 素材，缓存仅存于用户本机 `DSH_HOME`；导出配方、ZIP 与分享内容不包含上游图片。

**提示词规则对齐（与 `prompt.js` / `prompt.go` 一致）：** 画风行含 `名称（编号）` + `参考风格名称：author` + `纯视觉画风特征（禁止照抄示例主体）：traits`；双画风融合时拆为「角色／主体画风」「场景／环境画风」两段并附【双画风融合原则】；主题色/影调用资源自带的 `prompt_zh/prompt_en`；图型模板直接取 `layouts/<ID>.md` 的 zh/en 段；`SC-021` 按 `layoutVariant` 只保留一种构图类型并按横竖比例切换左右/上下等分；输出语言按 `language` 或主题是否含中文自动判定。

### 3.2 数据模型

**Recipe（配方，可导出分享、可存档复用）**

```js
{
  v: 1,
  provider: 'ark' | 'bailian' | 'minimax' | 'gemini' | 'openai' | 'chatgpt-sub' | 'openai-compat',
  model: '...',
  resolution: '1K' | '1.5K' | '2K',
  ratio: '1:1' | '3:4' | '4:3' | '16:9' | '9:16' | '2:3' | '3:2' | '21:9' | '2.35:1' | '5:2' | '7:10' | '<w>:<h>', // 自定义比例校验 ^\d+(\.\d+)?:\d+(\.\d+)?$
  mode: 'pure-image' | 'graphic-text',          // 纯图 / 图文（版式+文字）
  style: 'FA-001' | 'local:<id>' | '',           // 主画风：handraw-style 编号，或本地自定义风格包（我的画风）
  style2: '',                                     // 副画风（场景/环境画风），双画风融合，可空
  fusion: false,                                  // 双画风融合开关
  layout: 'none' | 'SB-002' | 'IG-004' | 'auto', // 图型/版式：handraw-style 编号（含 SB-* 漫画分镜），'auto' 由 AI 规划
  layoutVariant: 1,                               // 仅 SC-021：1–7 构图类型
  color: 'C-01' | '', tone: 'T-01' | '',          // 主题色 / 影调（资源包编号）
  mood: '',                                       // 情绪补充（自由文本，可选）
  whitespace: 'none' | 'moderate' | 'high',       // 留白程度（对应 whitespaceModes）
  language: 'auto' | 'zh' | 'en' | 'both',        // 提示词/画面文字语言
  extra: '',                                      // 补充说明 / 画面要求
  comic: { narration: true, bubble: true, characterRefs: [] }, // 漫画分镜文字开关与角色参考
  refs: [{ assetId | path | url, role: 'style'|'subject'|'pose'|'composition'|'outfit'|'scene'|'anchor' }]
}
```

**Job（一次生成任务 = 一组作品）**

```js
{
  id, mode: 'single' | 'series' | 'comic' | 'edit',
  title, recipe,
  topic, seriesOutline,                 // 系列/漫图的总纲（≤420 字进提示词，全文存档）
  status: 'queued'|'running'|'succeeded'|'partial'|'failed'|'canceled'|'interrupted',
  stage: 'planning'|'sample'|'generating'|'saving',
  articleId: null | '...',              // 可选：从某篇文章发起或回写
  anchorItemId: null | '...',           // 首图锚点
  createdAt, updatedAt, ownerId, host,
  items: [{
    id, index, title, theme, text, layout, ratio, mode,
    extra, refs,                        // 单项覆盖（默认继承 recipe）
    status: 'pending'|'running'|'succeeded'|'failed'|'canceled',
    attempts, error, prompt,            // 实际使用的完整提示词（可追溯/可复现）
    assetId, file, format, width, height, durationMs,
    parentItemId,                       // 单张重绘/改图的来源
  }],
  summary: { total, succeeded, failed, estCostNote }
}
```

- 图片文件不写进 JSON；`assetId` 即文件名（UUID）。写文件用 tmp+rename 原子写，与 `inline-assets.js` 一致。
- 任务目录天然支持“一次生成 = 一个作品集”；系列图和漫图无需挂靠文章，文章侧只保留引用 `{ jobId, itemId }`（可选回写到 `article.cover` / 正文插图 / 图库）。
- 进程重启：把 `running` 的 job 和 `running` 的 item 标为 `interrupted`，保留已完成图片，允许“继续剩余张”（不自动补发付费请求）。

### 3.3 提示词组装

对齐 `handraw-client/internal/prompt/prompt.go` 与 `dsh-handraw-style/prompt.js` 的确定性拼装（输出语言默认按主题是否含中文判定，可选 zh/en/both）：

```
[参考图使用说明]（当有 refs 时，按角色逐张编号；含“所附图片”改写，不暴露本地路径）
[风格参考隔离指令]（role=style/anchor 时：只取笔触/配色/肌理/版式比例，禁止照抄文字与主体）
[画风] 画风：<name>（<id>）；参考风格名称：<author>；纯视觉画风特征（禁止照抄示例主体）：<traits>
       （fusion 时拆两段：角色／主体画风：… 与 场景／环境画风：… +【双画风融合原则】两作用域独立、仅在交界协调）
[主题色] color.prompt_zh / prompt_en（C-*）
[主题] 主题：<item.theme>（+ 业务场景/目标受众，可选）
[画幅] 画幅比例：<ratio>（原样写入提示词，不假称像素严格符合）
[影调] 影调：<name>。<desc_zh / desc_en>（T-*）
[留白] whitespace=moderate/high 时追加对应留白指令
[画面要求] 补充说明 / brief
[文字要求] 画面文案：<item.text>（仅图文模式或漫画气泡开启时）
[图型/版式] 排版图型（<layoutId>）：<layouts/<ID>.md 的 zh/en 模板>；SC-021 只保留所选 layoutVariant 并注明左右/上下等分
[重绘] 有上传主体图按重绘模式时追加 redraw 指令（只提取五官特征/姿态/场景轮廓，按画风重画，不在原照片上加质感）
[模式后缀] 图文模式追加 graphicSuffix（“图片必须有文字…文字参与构图，图文一体”）；纯图模式追加“纯图模式：画面内不生成额外标题、标识或可读文字”；
          漫画分镜且 narration=false 时不加通用 graphicSuffix（防止乱造旁白框）；气泡关闭时 graphicText=false
[漫画标签] comicTags(narration, bubble)：四选一文案（旁白/气泡组合）
[系列锚点] 【同套系列图文一致性锚点（请保持整套版式留白、字重层级与配色肌理统一，仅聚焦绘制当前页自身主题与文字）】+ seriesOutline 前 420 字
[首图锚点] 参考图 N 为第 1 张样张（首图版式与画风锚点）：仅继承版式留白、字重层级、配色肌理，禁止照抄标题文字与主体构图
[禁词清洗] 复用 cover-prompt 的 blocklist 与长度限制
```

要点：
- **配方拼装是确定性的本地函数**，不依赖模型生成提示词；文本模型只用于「把主题拆成分镜/大纲」和「系列总纲」，失败回退本地占位（`第 N 张`）。AI 辅助设计只允许从资源包既有编号中推荐画风/图型/配色/影调（POST 规划接口返回编号，严格校验，不写提示词正文，不覆盖用户手选——同 dsh-handraw-style 的约束）。
- **图型模板全部来自资源包 `layouts/<ID>.md`**（当前 194 条，其中 `SB-*` 漫画分镜 71 条：四格起承转合、大格+小格、中央大格、对角切割等），不再本地自造 10 个版式；`layout:'none'` 表示不使用图型模板。漫画模式 UI 只高亮 `SB-*` 分组（并给出常用推荐），其他分组（`IG/SC/EC/IP`）供单张与系列套图使用；图型模板不可用（资源包未就绪）时禁止选择图型并提示同步/配置资源目录。
- 文字进入画面的约束沿用上述规则：`mode='graphic-text'` 才要求文字；`pure-image` 明确禁止文字；漫画分镜旁白/气泡决定是否允许文字。
- 画风参考图按 `shouldAttachStyleReference` 判定：当所选 provider 支持参考图、模型能力表显示该画风需要参考图（或用户显式开启“附画风参考图”）且参考图名额有剩余时，把 `images/individual/<group>/<id>.webp` 以 `role:'style'` 附加；否则只走文字 traits。资源包缺图则静默只走文字，并在 job 内记录原因。

### 3.4 三种场景

#### A. 单张图（mode: single）

- 入口：「画室」页「单张」、稿件封面/插图面板的「在画室中生成」跳转（带入标题与正文摘要作为默认主题）、CLI。
- 流程：填主题/文字 → 选配方（画风/图型/主题色/影调来自资源包，选择器带缩略图与编号搜索，可勾选「双画风融合」选第二画风）→ 生成 1 张 → 可「再生成 1 张」（同配方新 item）/「改图」（带原图作为 `subject` 或 `edit` 参考）/「保存到图库 / 设为封面 / 插入正文」。
- 与现有封面的区别：不裁 47:20、不自动绑定文章、比例可选、支持参考图与画风配方。**封面功能保持不变**，仅共享 provider 层。
- **设为封面的裁剪规则（已确认）**：画室作品始终保持生成时的原始比例，不裁切、不覆盖原图。执行「设为封面」时，从原图派生一份 47:20 封面副本（复用 `saveCover` 的裁剪与保存逻辑，默认居中裁剪，可选焦点/偏移参数），副本写入现有封面存储并登记到 `article.cover`（关联 `source: { jobId, itemId }`）；画室目录内原图、`job.json` 与提示词记录不变。若原图已是 47:20 则副本与原图等比例（仅重编码保存）。裁剪失败不影响原图，可重新执行。
- V1 不做批注涂鸦改图（画布/蒙版），只做“文字补充说明改图”；批注改图列为 V2。

#### B. 多张图统一风格（mode: series）

- 输入：整套母题 `topic` + 张数 `count`（**1–12**，`MAX_STUDIO_ITEMS = 12`）+ 图型策略（AI 推荐 / 固定图型 / 无图型）+ 图型要求 + 共享配方。
- 规划：`planSeries({ topic, count, layoutMode, fixedLayout, layoutRequirement, recipe, modelRef })`
  - 文本模型输出 JSON 数组 `[{ title, theme, text, layout }]`，逐项校验、裁剪长度、补默认值；`count` 越界（<1 或 >12）直接报错；`layout` 只能是资源包合法编号或 `none`；
  - 也支持 CSV 导入/粘贴（首列主题，表头识别 主题/标题/文案/图型），不调用模型；行数上限 12，超过时整体拒绝并提示“系列图最多 12 张”，不静默截断；
  - 规划结果可编辑：前移/后移/删除/复制/改单张主题/改单张图型；整组共享配方始终生效，单张仅可覆盖 `theme/text/layout/ratio/refs/extra`。
- 生成：
  1. `sampleOnly`：先只生成第 1 张（或用户选中的锚点张），成功后写回 `anchorItemId`；
  2. 用户确认后批量跑剩余张（串行；每张独立状态；失败不中断，可单张重试）；
  3. 一致性来源：同配方 + `seriesOutline`（由规划结果/用户填写压缩成 420 字内）注入每张 + 可开关的「首图锚点」（仅在模型支持参考图且已有成功样张时附加，并带锚点角色指令，最多占用 1 个参考图名额）。
- 产出：整套缩略图轨（≤12）；单张重绘 / 局部重绘（同一 item 追加版本，保留历史最近 N 版）；导出 ZIP（含 `job.json` 配方与提示词）；导出/导入配方 JSON。
- 典型用例：小红书 3:4 知识卡片套图、文章配图套图、同 IP 多主题海报（图型可从 `social-card`/`infographic` 等 handraw 图型里选）。

#### C. 漫图制作（mode: comic）

- 定位：漫画分镜 / 四格 / 多格连贯叙事。数据仍走 `Job`，但 `mode:'comic'`，`recipe.layout` 为 handraw 资源包的 `SB-*` 漫画分镜图型（`comic-storyboard` 分组，当前 71 条，如 SB-001 规则网格、SB-002 四格起承转合、SB-003 大格+小格、SB-006 中央大格爆发、SB-007 对角切割）或 `auto`，`recipe.comic` 有旁白/气泡开关和角色参考；模板正文取自 `layouts/SB-*.md`。
- 输入：故事梗概/小说片段/文章（可粘贴，也可从稿件带入）；页数 `count`（**2–12**，上限 12）；每页图型策略（AI 推荐或固定，如四格）；叙事风格（可选，可从画风/图型/配色配方中表达）。
- 规划：`planComic({ source, count, layoutMode, recipe, characterNotes, modelRef })`
  - 文本模型输出 `{ outline, pages: [{ title, theme, text, layout, narration?, dialogue? }] }`；
  - 每页 `theme` 必须是“看得见的动作与画面”，`text` 为页内文字（旁白/对话/标题），长度受限；
  - 页面可逐页编辑、单页重规划（带邻页上下文）、单页重新生成；
  - 角色设定（可选）：最多 3 个角色，每个 `{ name, description, assetId? }`；有参考图时作为 `role:'subject'` 附到每页（占参考图名额；无参考图则只注入文字外貌/服装描述，保证跨页一致）。
  - 规划回退：文本模型不可用/输出非法时，每页回退为本地占位（“第 N 页”+ 默认 `SB-002`），用户可手动编辑，不阻塞建 job。
- 提示词：`comicTags(narration, bubble)` 四种组合：
  - 旁白开、气泡开：允许旁白框与对话气泡，要求文字短、不写长段解说；
  - 旁白关、气泡开：禁止讲解类旁白框，只允许角色对白气泡；
  - 旁白关、气泡关：纯视觉无字漫画，只用画面动作神态环境叙事；
  - 旁白开、气泡关：允许叙述性旁白框，不画气泡。
- 一致性：同系列三件套；另加“分镜连贯性”——第 2 页起把上一页的 `theme` 摘要（≤120 字）与角色设定一起注入，避免跳戏；`anchorItemId` 为首图样张。
- 导出：单页图、整组 ZIP；**竖条拼长图已确认放 P4**（P3 不做；P4 用现有图片处理能力把多页按顺序纵向拼接为长图，作为导出选项，不改变单页原图）。

#### D. 与现有能力的衔接

- `generateCoverImage` 扩展参数向后兼容：`generateCoverImage(provider, prompt, options, fetchImpl)` 原调用方无感；新增可选 `referenceImages`（数组）与 `size`/`aspectRatio` 直传。各适配器：
  - 方舟：`image` 支持多图（按能力表，超限截断）；
  - 百炼：content 里多条 `{image}`；
  - Gemini：parts 多张 inlineData；
  - OpenAI/ChatGPT-sub：images/edits 多文件；
  - MiniMax / openai-compat：按现有单图能力，仅使用第一张并提示“该模型仅支持 1 张参考图”。
- 比例尺寸表：新增 `STUDIO_RATIOS` 与各 provider 最接近的合法尺寸（如 3:4 → 1024×1365 档；比例不精确时由 `providerWithAspect` 追加画幅说明），**不裁切**，保存原始返回图。
- 保存格式：统一 PNG（与插图一致；若 provider 返回 JPEG 则转存为对应扩展名，不强制转码）。
- 产物去向：可从作品卡片一键「设为稿件封面」——**保留画室原图比例，仅在生成封面副本时按 47:20 临时裁剪**（复用 `saveCover` 的裁剪/保存逻辑与尺寸常量，默认居中，可选焦点偏移；封面副本单独存放，画室原图不变）、「插入正文」（走现有插图插入流程，不改原图）、「存入图库」（复用 `image-library`）。

### 3.5 执行引擎

- 复用 `acquireJobLeaseSync(root, jobId, 'studio', {...})` 做跨进程互斥（桌面端、Web、CLI 共享存储）。
- 单个 job 内串行；同一时间允许一个 studio job 运行（全局单并发，避免多家 provider 限流叠加）；不同 job 排队（`queued`），UI 显示队列位置。
- 失败处理：单张失败记录 `error`（中文文案复用 `cover.js` 的映射），继续下一张；`nonRetryable`（鉴权失败、余额不足、内容审核）中断剩余项并置 `partial/failed`；超时可重试。
- 取消：置 `canceled`，在当前请求返回后停止；已完成图片保留。
- 重试：`retryItem(jobId, itemId)` 重置该项为 `pending` 并重新入队；`retryFailed(jobId)` 批量重试所有失败项。
- 恢复：服务启动扫描 `image-studio/jobs/*/job.json`，`running` → `interrupted`，提供「继续」。
- 不使用 SSE 强依赖：视图走轮询（沿用 `client/state.js` 现有刷新模式）；CLI 可 `--watch` 轮询到结束。

### 3.6 API（公共前缀 `/dsh-xiaoyue-write-flow/studio/`）

| 路由（POST，除注明外） | 请求 | 效果 |
| --- | --- | --- |
| `GET studio/state` | — | 返回配方选项（`studio-options`：比例、模式、模型能力、`maxItems:12`）、资源包状态（来源：local/cache/online、版本、各分组计数、是否就绪、署名）、最近 job 摘要列表、当前运行 job 视图 |
| `GET studio/catalog` | `?kind=style|layout|color|tone|all` | 返回当前资源包归一化条目摘要（不含 prompt 全文的列表可瘦身，单条查询含模板）；含「我的画风」；资源包未就绪时返回 `ready:false` 与引导原因 |
| `GET studio/pack-image` | `?kind=&id=` | 受鉴权读资源包预览图/画风参考图（本地目录直读或缓存懒下载），编号白名单 + 路径校验 |
| `studio/sync-pack` | `{ source?: 'auto'|'github'|'gitee', force?: boolean }` | 同步/更新资源包到本机缓存，返回版本与文件计数；任务运行中也可执行 |
| `GET studio/job` | `?id=` | 单个 job 完整视图（不含 Key；含每项 prompt 与状态） |
| `GET studio/image` | `?job=&item=&v=` | 受鉴权读图，校验 jobId/itemId 与真实路径，防目录穿越 |
| `studio/plan` | `{ mode:'series'|'comic', topic, source?, count, layoutMode, fixedLayout, layoutRequirement, recipe, characterNotes?, modelRef? }` | 调文本模型规划，返回 cards/pages 草稿；`count` 越界（系列 1–12、漫图 2–12）400；不产生 job |
| `studio/csv` | `{ csv }` | 解析 CSV 为 cards（也允许客户端本地解析）；行数 >12 返回 400 |
| `studio/create` | `{ mode, title, recipe, topic, seriesOutline?, items?, page?: {sampleOnly, anchorIndex?} }` | 建 job，状态 `queued`，返回视图；items 数量超 12 返回 400 |
| `studio/start` | `{ id, sampleOnly? }` | 开始生成（先样张或全量）；若已有成功样张可跳过 sample |
| `studio/update` | `{ id, recipe?, items?, topic?, seriesOutline?, title? }` | 编辑配方/单张主题/图型/顺序/增删项（仍 ≤12）；运行中拒绝修改正在生成项 |
| `studio/cancel` | `{ id }` | 取消 |
| `studio/retry` | `{ id, itemId?, all?: true }` | 重试单张/全部失败项 |
| `studio/continue` | `{ id }` | 恢复 `interrupted` 或 `queued` |
| `studio/delete` | `{ id }` | 删除 job 及其图片文件（若被文章封面/插图引用则仅解除引用或拒绝，按引用策略） |
| `studio/export-recipe` | `{ id }` | 导出配方 JSON（去掉 refs 的本地路径与模型密钥） |
| `studio/apply` | `{ id, itemId, target:'cover'|'inline'|'library', articleId, crop?: { x?, y?, zoom? } }` | 把作品图回写到稿件封面/正文插图/图库；`target:'cover'` 时按 47:20 派生封面副本（默认居中裁剪，可传焦点偏移），**不修改画室原图** |

错误约定与现有 host 一致（`mustFind`、状态码 + 中文 message）；不暴露 API Key、不返回 provider 原始报错堆栈。

### 3.7 UI

- 新增顶层入口 **「画室」**（顶层标签名即为「画室」），独立于稿件右栏；从稿件封面/插图面板可带标题/摘要跳入。
- 布局沿用 `series.js` 已验证的三栏范式：
  - 左栏：模式切换（单张 / 系列 / 漫图）+ 配方（画风选择器与双画风融合开关、图型/版式选择器（漫画模式默认 SB-* 分组）、主题色、影调、比例、模式、清晰度、模型、补充说明；高级项折叠）；
    - 画风/图型/配色/影调选择器参照 dsh-handraw-style：分组标签 + 编号/名称搜索、缩略图浏览、暂选后「确认选用并返回」、取消不改当前选择；每个分组直接展示全部匹配项（不设“加载更多”，缩略图懒加载）；另设只读素材画廊入口；
    - 资源包未就绪时显示引导卡片：配置本地资源目录 / 同步官方资源，不阻塞切到其它已有作品查看；
  - 中间舞台：当前选中张大图（等比、可放大对比），上方显示生成进度（`第 2/6 张生成中`）；
  - 右栏/下部：系列为分镜卡片列表（≤12，可编辑每张标题/主题/文字/图型，前移后移删除复制）、漫画为分镜页列表（≤12，含旁白/气泡开关）、单张为历史结果列表；缩略图轨横向滚动；
  - 标题栏：整套母题 + 张数（上限 12）+ 「AI 规划分镜」/「固定图型」+「先出样张」+「生成全套」+ 导出；「设为封面」弹出裁剪预览（可调焦点，仅影响封面副本）。
- 状态颜色沿用现有样式；所有付费动作（全套生成、重试全部）弹出确认并说明预计张数。
- 移动端/窄屏沿用现有响应式断点（可见缩略图轨，配方抽屉）。

### 3.8 CLI

```
xiaoyue studio options [--json]
xiaoyue studio catalog [--kind style|layout|color|tone] [--group SB] [--search 编号或名称] [--json]
xiaoyue studio sync-pack [--source auto|github|gitee] [--pack-dir <本地 handraw-style 目录>]
xiaoyue studio single --prompt "..." [--style FA-001] [--style2 ...] [--fusion] [--layout IG-004] [--color C-01] [--tone T-01] [--ratio 3:4] [--provider ark] [--model ...] [--ref a.png --ref-role style] [--out dir]
xiaoyue studio plan --mode series --topic "..." --count 6 [--layout-mode ai|fixed --layout SB-002] [--json]
xiaoyue studio series --topic "..." --count 6 [--recipe recipe.json | --style FA-001] [--sample-only] [--out dir] [--watch]
xiaoyue studio comic --source prose.txt|--article <id> [--pages 6] [--layout auto|SB-002] [--narration on|off] [--bubble on|off] [--character name=描述[,ref.png]] [--out dir]
xiaoyue studio list / show <jobId> / retry <jobId> [--item id] / continue <jobId> / cancel <jobId> / apply <jobId> --item <id> --target cover|inline|library [--article <id>]
```

- `--pack-dir` 与设置项 `studio.packDir` / 环境变量 `HANDRAW_PACK_DIR` 等价；`--style/--layout/--color/--tone` 只接受资源包（或 `local:` 自定义）合法编号；`--count/--pages` 超过 12 由 CLI 直接报错。

- CLI 复用同一 `studio-runner` 与 `studio-store`，通过 job lease 与 Host 互斥，结果直接落在 `<DSH_HOME>/dsh-xiaoyue-write-flow/image-studio/jobs/<id>/`。
- `--out` 额外导出图片副本；`--json` 输出机器可读结果（便于脚本/发布流水线）。

### 3.9 存储与清理

```
<DSH_HOME>/dsh-xiaoyue-write-flow/
  image-studio/
    jobs/<jobId>/job.json
    jobs/<jobId>/image-<itemId>.png
    jobs/<jobId>/refs/...（用户上传的角色/风格参考副本，避免外部路径失效）
    index.json（可选：job 摘要索引，加速列表；可由目录扫描重建）
    pack-cache/<version>/
      references/{styles,layouts,colors,tones,model_capabilities,style_alias_map,attribution,version}.json
      references/layouts/*.md
      images/...（懒下载的预览图与画风参考图）
      manifest.json（文件 → SHA-256、来源、同步时间）
```

- 用户上传的参考图复制进 job 目录，避免外部文件被移动/删除；限制单张大小（沿用 24MB 上限逻辑，输入侧建议 ≤10MB）与格式（PNG/JPEG/WebP）。
- `pack-cache` 只是本机缓存（体积以图片为主、按需产生），删除后可重新同步或有本地资源目录时无需缓存；缓存不进入 git、不导出、不上传。
- 清理：删除 job 时删目录；`delete` 前检查是否被文章引用；启动时不自动删任何用户作品（与插图“仅清无引用孤儿”不同，画室作品以用户主动删除为准）。封面副本的清理沿用现有封面文件管理；删除画室 job 若其原件被 `article.cover` 引用，需提示用户或保留副本（封面副本独立存储，因此通常不受影响）。

---

## 4. 分阶段实施

| 阶段 | 内容 | 验证 |
| --- | --- | --- |
| **P1 基座 + 单张** | `studio-catalog`（资源包三级读取、归一化、别名、本地目录/缓存/在线同步、`pack-image` 代理）、`studio-options`（含 `MAX_STUDIO_ITEMS=12`）、`studio-prompt`（配方拼装、画风/图型/配色/影调、参考图角色、禁词、图文/纯图后缀）、`studio-store`、`studio-runner`（单张/重试）、`cover.js` 多参考图与比例尺寸、`/studio/*` 单张与资源包路由、画室顶层入口与单张 UI（画风/图型选择器）、CLI `studio single/catalog/sync-pack` | 资源包：本地目录/缓存/离线三态、非法编号拒绝、在线同步失败回退、图片代理防穿越；mock 各 provider：多参考图透传与截断、比例尺寸选择、无 Key/超时/审核错误文案；单张落盘/重试/重启恢复；旧封面/插图测试全绿 |
| **P2 系列统一风格** | `studio-planner` 系列规划、CSV 解析（≤12）、配方锁定 + 系列锚点 + 首图样张锚点、`sampleOnly` 流程、单张编辑/重排/重试、ZIP 导出、配方 JSON 导入导出、系列 UI | 张数 1–12 校验（0/13/CSV 13 行均 400）；规划 JSON 校验与回退；锚点提示词快照测试；样张失败不跑批量；单张失败继续其余；并发/租约互斥 |
| **P3 漫图** | 漫画分镜图型（资源包 `SB-*` 模板 + 常用推荐）、`comicTags` 四组合、漫画分镜规划（含单页重规划）、角色设定与角色参考图、逐页编辑/生成、漫图 UI；导出单页/整组 ZIP（不含长图） | 页数 2–12 校验；旁白/气泡四种组合的提示词快照（旁白关时不出现“图片必须有文字”）；角色参考注入与名额裁剪；长输入截断 |
| **P4 打磨与衔接** | 文章 → 系列/漫图（带入正文摘要或 article-plan 配图位）、回写封面/插图/图库（**设为封面仅裁剪副本、保留画室原比例**）、局部重绘/改图（含批注蒙版）、**竖条拼长图**（已确认放 P4）、SC-021 构图类型变体、分享配方 | 以封面回写为验证重点：原图文件与 `job.json` 哈希不变、封面副本为 47:20 且登记到 `article.cover`、重复回写/切换焦点不产生残留；改图路径与现有插图插入校验一致 |

每阶段完成后运行 `npm test`（新增 `test/studio-*.test.js`）并 `npm run build` 更新 `dist/client.js`。

---

## 5. 关键取舍与风险

1. **画风资源采用 handraw-style 全量数据（已确认）**：不自造画风词表，直接使用 `yang0/handraw-style` 的 styles/layouts/colors/tones 与 `layouts/*.md` 模板（当前 main：382 画风 / 194 图型含 71 漫画分镜 / 36 主题色 / 16 影调），与参考项目同源。落地方式：`studio-catalog` 按「本地资源目录（`studio.packDir` / `HANDRAW_PACK_DIR`，只读）→ 本机缓存 `pack-cache`（懒下载图片）→ 在线同步（GitHub Raw，失败回退 Gitee 镜像）」三级读取；**不把上游 JSON/图片打包进插件包**，只缓存到用户 `DSH_HOME`，并在 UI/导出中保留 `author` 与 attribution 署名。风险与对策：①离线首启无素材 → 空状态引导 + 支持本地目录导入（参考项目提供 `HANDRAW_PACK_DIR`）；②上游改名/新增编号 → 正则白名单校验 + `style_alias_map.json` 规范化 + 未知编号 400；③图片懒加载失败 → 占位图不影响文字 traits 生成；④数量漂移（README 写 368/170，实际 382/194）→ UI 动态显示实际计数，不硬编码。
2. **双画风融合**：与 dsh-handraw-style 一致，`style` 为「角色／主体画风」、`style2` 为「场景／环境画风」，提示词中分两段并列名称/作者/traits 并附【双画风融合原则】（两作用域独立，仅交界协调）；不引入权重语法。融合开关 `fusion:true` 才启用 `style2`。
3. **首图锚点依赖模型参考图能力**：`openai-compat` 仅在 `compatEdits` 开启时可用；MiniMax 仅单参考图（优先给角色参考图，其次给首图锚点）；能力不足时自动降级为“仅文本锚点”，在 UI 显示原因。
4. **费用**：本地 provider 按次计费无统一报价接口，以“确认张数”代替费用确认；`sampleOnly` 先 1 张可显著降低误生成成本。
5. **结果一致性不可保证**：图像模型本身有随机性；一致性靠配方 + 锚点 + 种子（如 provider 支持 `seed` 则透传并记录在 job 中）。
6. **与现有封面/插图不冲突**：不改 `startCover`、`startInlineJob` 行为与数据结构；画室只新增模块和共享 provider 层。共享层改动必须保持 `generateCoverImage` 既有参数默认值不变。
7. **数据安全**：参考图仅本地发送给所选 provider；不写入文章 JSON 的敏感信息；导出配方不含本地绝对路径与 Key；`studio/image` 严格校验路径。
8. **进程/并发**：桌面端、Web、CLI 三入口共享存储，必须靠 job lease；跨进程下 `index.json` 不做唯一真相（以 job 目录为准），避免锁冲突。
9. **漫画分镜的“文字”**：保留 `narration` / `bubble` 两个开关并从全局图案后缀联动（旁白关即不要求图片有文字），这是 handraw 踩过的坑，必须有快照测试守住。
10. **张数上限 12**：系列 1–12、漫图 2–12，规划/CSV/创建/更新/CLI 全链路共用 `MAX_STUDIO_ITEMS = 12` 校验并明确报错；参考项目的 20 张不采用。
11. **封面裁剪只发生在回写时**：画室原图永不被裁剪或覆盖；`saveCover` 的 47:20 只作用于派生的封面副本；副本与原图各自独立，删除任一方不静默破坏另一方（删除仍有引用的原图需提示）。
12. **资源同步是可选网络行为**：不做后台定时轮询；只在首次进入（无素材时）、用户点「同步/更新」或 CLI `sync-pack` 时联网；本地目录已配置且可用时优先本地目录，不发起网络请求。

---

## 6. 已确认决策（2026-12-16，实施依据）

| # | 问题 | 用户决策 | 落地位置 |
| --- | --- | --- | --- |
| 1 | 顶层入口名称 | **画室**（独立顶层入口） | 3.7 UI、顶层导航注册、CLI 子命令名 `studio`、文档与界面文案统一用「画室」 |
| 2 | 系列/漫图张数上限 | **12 张** | 3.1 `MAX_STUDIO_ITEMS = 12`；3.4 B `count` 1–12、C `count` 2–12；API/CSV/CLI/P2/P3 校验；超过明确报错不截断 |
| 3 | 竖条拼长图 | **放 P4** | 3.4 C 导出说明、4 阶段表 P3 明确不含、P4 实现 |
| 4 | 设为封面时的比例 | **保留原比例；作为封面时临时裁剪** | 0.7、3.4 A/D、3.6 `studio/apply`（仅派生 47:20 封面副本，不改画室原图）、P4 验证项 |
| 5 | 画室画风来源 | **用 `yang0/handraw-style` 里的和参考项目的画风** | 0.6、1.5、3.1.1 `studio-catalog` 三级读取；画风/图型/配色/影调全量编号 + `layouts/*.md` 模板 + 预览图/画风参考图；不打包素材；现有自定义风格包并入「我的画风」；本地封面 7 风格不混入画室 |

**默认沿用（未另议）：** 双画风融合采用 dsh-handraw-style 规则；AI 辅助仅推荐编号不写提示词正文；系列先出样张再批量；共享 provider 层不改 `startCover`/`startInlineJob` 行为。

## 7. 资源包随项目提供（2026-12-17 变更）

采纳「内置缩略图 + 内置元数据 + Release zip 一键导入」：`vendor/handraw-style/references/` 内置 handraw-style 元数据（MIT，署名 yang0 / https://github.com/yang0/handraw-style），`vendor/handraw-style/thumbs/` 内置 200px 缩略图。读取顺序改为**本地资源目录 → 本机缓存 → 内置资源 → 离线**（`HANDRAW_BUILTIN=0` 可关闭内置兜底）。新增 `POST studio/import-pack`（zip 校验后写入本机缓存）与 `scripts/build-studio-pack.mjs`（生成 Release 附件 `handraw-style-resource-pack.zip`）。上文「不打包任何 handraw 图片或 JSON 素材」仅指完整原图不再入包：包内只带元数据与缩略图。

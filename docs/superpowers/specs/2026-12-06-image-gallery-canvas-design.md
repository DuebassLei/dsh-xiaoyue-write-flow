# 小钥写作工作流 · 图库、画布精修与生图入口设计定稿

## 1. 背景与目标（Why）

封面和正文插图都挂在各自文章下面，想看一张图必须先进文章。生成过的封面历史、AI 插图、正文截图散落在 `covers/`、`inline-images/`、`prep-assets/` 和 Markdown 链接里，没有一个地方能一眼看全，也没法在不进文章的情况下改图、生图。

本地实测规模：112 篇稿件，323 张封面历史图（54 篇有当前封面），164 条插图记录（42 张已生成文件）。

**目标**：

1. 新增「图库」模块，列出所有图，每张图标明类型（封面 / 插图 / 正文图 / 素材），并能跳到所属文章。
2. 提供画布精修：标注与加字、AI 局部重绘、AI 整图改写。
3. 图库内直接文生图、图生图，生成的图可以独立存放，也可以绑定到文章（封面候选 / 指定段落插图）或备稿选题袋。

## 2. 目标、非目标与反目标

* **Goals**
  * 图库收录三类来源：封面（含历史候选）、AI 插图、正文 Markdown 图片，外加新的素材库。
  * 精修结果一律存为新版本，挂在版本链上；点「用到文章」才替换文章里的图。
  * 新生图支持四种去向：封面候选、指定段落插图、留在素材区、绑到选题袋。
  * 界面服务 DSH（同一套 React 界面）。
* **Non-goals**
  * 第一版不做 CLI 子命令与 MCP 工具（留到第 5 期，复用本设计的后端接口）。
  * 不做裁切与比例重构图工具（只在绑定封面比例不符时复用现有裁切确认）。
  * 不在图库里解绑或删除正文图，这些操作仍回到稿面完成。
  * 第一版不接入 OpenAI `/images/edits` 原生 mask 参数。
* **Anti-goals**
  * 不改 `article.json` 结构，不迁移任何旧数据。
  * 不引入新的第三方运行时依赖（画布用原生 Canvas + React，不引入 Fabric 等）。
  * AI 生成结果不得因关闭画布或抽屉而丢失。

## 3. 方案对比与最终拍板（Approaches）

| 方案 | 做法 | 取舍 | 结论 |
| :--- | :--- | :--- | :--- |
| **方案 A（采用）** | **读时聚合 + 新素材库** | 文章格式不动、无迁移；新增 `images/` 只存独立素材、精修版本与版本链；绑定时写回文章现有结构。代价是聚合逻辑要认识多种来源。 | **采用** |
| 方案 B（放弃） | 统一资产表并迁移，文章只存资产 ID | 长期最干净，但要迁移全部稿件，改动封面、插图、派生、复制稿件、CLI 等大量路径，违背「不改文章存储格式」原则。 | 放弃 |
| 方案 C（放弃） | 纯视图，不新增存储，素材放进隐藏「素材稿」 | 改动最少，但选题袋绑定、跨文章复用和版本链都很别扭。 | 放弃 |

## 4. 系统约束（Constraints）

* Node `>= 20`，ESM，React 18，esbuild 构建；零新增运行时依赖。
* 现有 `removeOrphanInlineImages` 会删除未被文章引用的插图文件，`removeOrphanPrepAssets` 同理。素材库及版本链必须避免被误删。
* 所有生图提供方（`ark`、`bailian`、`minimax`、`gemini`、`openai`、`chatgpt-sub`）已支持 `referenceImage`，图生图直接复用 `generateCoverImage`。
* 视觉沿用刊物 / 简约双皮肤规则：朱砂稀缺（只标需要处理的状态）、字号阶梯、`:focus-visible` 用 `--ink`、150ms 动效。
* 截图标注默认色为品牌橙 `#C9643E`（RGB 201, 100, 62），标签内文字白色。
* 验证门槛：每期结束须通过 `npm test`、`npm run build`，并在 `npm run dev` 本地预览中实际操作，覆盖深浅色与两套皮肤。

## 5. 架构与数据模型

### 5.1 统一引用 `ImageRef`

图库不复制文件，用引用定位每张图：

| `kind` | 来源 | 定位 |
| --- | --- | --- |
| `cover` | `coverRuns[].images[]`，当前 `cover` 额外标「在用」 | `articleId + runId + imageId` |
| `inline` | `inlineDiagrams[]`（仅已生成） | `articleId + diagramId + assetId` |
| `body` | 正文 blocks 中的 Markdown 图片链接 | `articleId + blockId + src` |
| `asset` | 素材库 `images/index.json` | `assetId` |

### 5.2 素材库 `src/image-library.js`

* 文件：`<root>/images/<uuid>.<ext>`；元数据：`<root>/images/index.json`。
* 记录字段：`id`、`format`、`width`、`height`、`origin`（`generate` / `img2img` / `refine` / `upload`）、`prompt`、`provider`、`model`、`parentRef`（来源 `ImageRef`）、`annotations`（标注图层 JSON）、`bindings`（已绑定的文章或选题袋）、`createdAt`。
* 写入沿用 `fs-json.js` 原子写与 `.bak` 备份，跨进程加锁沿用现有锁机制。
* 素材库文件只在记录被删除时清理，不参与自动孤儿回收。

### 5.3 版本链

精修结果一律进素材库，`parentRef` 指向原图。图库按 `parentRef` 把一条链折叠成一张卡片并显示「vN」，展开可见每一版。

### 5.4 聚合接口

`GET /images` 返回所有 `ImageRef`，附缩略图地址、所属文章标题、类型、是否在用、版本数。后端逐篇读取 `article.json`，按文件 mtime 内存缓存。某篇稿件损坏时跳过并在响应里计数。

### 5.5 孤儿清理调整

`removeOrphanInlineImages` 与 `removeOrphanPrepAssets` 把素材库 `bindings` 指向的文件视为有引用。

## 6. 图库页面与交互

* **导航**：左侧栏改为 `备稿 → 稿面 → 图库 → 排期 → 复盘 → 技能`；`open_studio` 的 `module` 参数接受 `gallery`。
* **布局**：顶部筛选条（类型分段：全部 / 封面 / 插图 / 正文图 / 素材；搜索文章标题与提示词），右上角唯一主按钮「✦ 生图」。默认按文章分组（最近改动在前），素材区固定在最前、可折叠；可切换「平铺」按时间倒序。
* **封面历史默认收起**：每篇只显示在用封面与在用插图，组标题旁有「含 N 张历史候选」开关。
* **卡片**：缩略图、类型角标（墨色小字）、在用小圆点、版本数「vN」、所属文章标题；插图与正文图附锚点段落前 12 字。朱砂只用于「链接失效」等需要处理的状态。
* **卡片操作**（悬停出现、键盘可达）：精修、图生图、用到文章 / 绑定（素材与精修版）、下载、复制提示词（仅 AI 图）。
* **跳转**：点文章标题切到稿面并打开该篇；插图与正文图额外滚动到对应段落并高亮，复用 `keep-in-view`。
* **正文图**：远程链接直接加载，失败显示「链接失效」；`prep-assets` 走现有读取接口；图库内只读。
* **空状态**：一句说明加「✦ 生图」按钮。

## 7. 画布精修

全屏浮层：左工具栏、中间画布、右参数面板。

### 7.1 标注与加字（本地）

* 图层：矩形框、箭头、编号标签（圆底白字，自动递增）、文字。
* 默认色 `#C9643E`，预置墨黑、白色。
* 选中、拖动、缩放、删除；撤销 / 重做（`⌘Z` / `⇧⌘Z`）。
* 保存：按原图分辨率合成 PNG 存为新版本，图层 JSON 存入 `annotations`。再次打开时加载「父图 + 图层」，标注可继续编辑，避免反复叠加失真。

### 7.2 AI 局部重绘

* 画笔或矩形涂出区域，输入一句改法。
* 所有提供方统一走「区域提示 + 本地回贴」：原图作为参考图发送，涂抹区域以描边标出，并在提示词中写明只修改标出区域；结果缩放到原图尺寸后，只把涂抹区域（边缘羽化）贴回原图，区域外像素保证不变。

### 7.3 AI 整图改写

输入改法，以当前图为 `referenceImage` 重新生成；结果按原图比例居中裁切，复用现有 `image-crop` 管线，封面保持 2.35:1。

### 7.4 保存语义

* AI 结果返回即自动存为版本链新版本（花了钱的结果不丢）。
* 标注修改需点「保存」才入库。
* 替换文章里的图始终需要点「用到文章」。
* 右侧版本列表支持拖动分割线对比前后两版，可从任意版本继续改。

### 7.5 模型与任务

复用现有生图模型设置与提供方分组（API Key / ChatGPT 订阅），面板内可临时切换。生成任务挂在现有任务锁上，新作用域 `image-library`，与封面、插图任务共享忙碌提示与超时处理。

## 8. 生图入口与绑定

### 8.1 生图抽屉

「✦ 生图」与卡片「图生图」打开同一个右侧抽屉：

* 提示词；参考图最多 1 张（从图库选、拖入本地文件或粘贴）。
* 比例预设：封面 2.35:1、插图 16:9、方图 1:1、竖图 3:4。
* 可选风格：现有封面风格与插图风格（含自定义），把风格技能拼到提示词前；也可不选。
* 张数 1–4。
* 「生成后绑定到」默认「不绑定」，可提前选好目标。

### 8.2 四种绑定（`POST /images/:id/bind`）

统一「复制文件 + 写回文章现有结构」，文章删除、复制稿件、孤儿清理语义不变：

| 目标 | 写回 | 说明 |
| --- | --- | --- |
| 封面候选 | 复制到 `covers/`，追加 `coverRuns`（`origin: 'library'`） | 可勾选「同时设为当前封面」；比例非 2.35:1 时先确认裁切 |
| 插图 | 复制到 `inline-images/`（转 PNG），新增 `manual: true` 的 `inlineDiagrams` | 先选文章再选段落，沿用现有「确认后才插入正文」流程 |
| 选题袋 | 复制到 `prep-assets/`，在袋中新建带图纸条 | 升格成稿时随现有流程带过去 |
| 不绑定 | 留在素材库 | 随时可再绑定 |

### 8.3 精修版「用到文章」

* 封面：追加 `coverRuns` 并设为当前封面。
* 插图：替换对应 `inlineDiagrams` 的 `assetId`。
* 正文图：把该段落图片链接换成 `prep-assets/<uuid>.png`（已有格式，配置图床时自动转存，未配置时发布体检提醒）；带 `expectedText` 冲突保护。

### 8.4 防止原图丢失

替换插图前，先把原 PNG 复制进素材库并更新 `parentRef`，避免原图被孤儿清理删除导致版本链断裂。

### 8.5 绑定记录

每次绑定写入素材记录 `bindings`，卡片显示「已用于《xxx》」。解绑在文章自身界面完成。

## 9. 错误处理

* 生图失败、超时、限流沿用 `cover.js` 文案与 `nonRetryable` 判断；失败不入库，抽屉保留提示词可直接重试。
* 素材库 `index.json` 写入走跨进程锁；绑定时取目标文章的锁与任务锁，同篇有封面或插图任务进行中时提示「后台任务进行中」。
* 替换正文图带 `expectedText`，冲突时提示刷新。
* 上传与生成结果做格式魔数校验，单张上限 24 MB；读取接口严格校验 UUID 与目录边界。
* 聚合时单篇 `article.json` 损坏则跳过并提示「N 篇稿件读取失败」。

## 10. 测试

沿用 `test/` 下 `node:test`：

* `image-library.test.js`：增删、版本链、原子写与 `.bak`、并发写锁。
* `gallery-aggregate.test.js`：四类来源聚合、历史候选默认收起、损坏稿件跳过、mtime 缓存失效。
* `image-bind.test.js`：四种绑定写回、替换插图前原图快照、正文图冲突保护。
* 孤儿清理回归：素材库引用文件不被误删。
* 前端纯逻辑 `client/gallery-model.js`、`client/canvas-model.js` 单测：图层增删改、撤销栈、mask 羽化回贴像素断言。

## 11. 分期

1. **只读图库**：`GET /images` 聚合、图库页、筛选、跳转文章。
2. **素材库与生图**：`images/` 存储、生图抽屉（文生图 / 图生图）、四种绑定、孤儿清理调整。
3. **画布标注**：标注图层、合成导出、版本链、「用到文章」。
4. **画布 AI**：局部重绘（区域提示 + 本地回贴）、整图改写、版本对比。
5. **（后续）CLI / MCP**：复用 `GET /images` 与 bind 接口，新增 `dsh-xiaoyue-write-flow images` 子命令与 MCP 工具。

每期独立可交付，结束时通过第 4 节验证门槛。

## 12. 实现修订（以本节为准）

写实现计划（`docs/superpowers/plans/2026-12-06-image-library.md`）时对照代码做了以下调整，与前文冲突处以本节为准。

* **命名**：模块 id 是 `images`，界面叫「图库」，代码里统一叫 `library`。`src/gallery.js` 已是 Markdown「图集」组件，不能复用 gallery 这个名字；前文的 `gallery-aggregate` / `gallery-model` / `image-bind` 分别落为 `library-aggregate` / `library-model` / `library-bind`。
* **接口前缀**：`images/upload` 已被正文图片上传占用，图库接口一律用 `library/` 前缀，路径不带 id 段。GET `library`、`library/file`、`library/blocks`；POST `library/upload`（二进制，query 带 `origin` / `parent`）、`library/generate`、`library/delete`、`library/bind`、`library/import`、`library/annotate`、`library/apply`、`library/edit`（JSON 上限 10 MB）。前文的 `GET /images`、`POST /images/:id/bind` 对应 `library`、`library/bind`。
* **路由组织**：图库接口集中在 `src/library-routes.js`，`host.js` 用 `isLibraryPath` 提前分流，并注入 `isCoverBusy` / `isDiagramBusy` 守卫，避免 host.js 再膨胀。
* **素材记录**：新增 `chainKey` 字段表示版本链归属（父图是素材取父素材的 `chainKey`，父图是封面 / 插图 / 正文图取其 `refKey`，无父图为 `asset:<id>`）；删除中间版本时子版本改挂到祖父，链不断。标注精修版额外记录 `baseAssetId`（指向未压平的干净底图）并通过 `POST library/annotate` JSON 请求体保存最多 200 个可编辑图层，重开与切版不产生双层残影。`origin` 取值 `generate` / `img2img` / `upload` / `refine` / `inpaint` / `rewrite` / `snapshot`。上限 2000 张、单张 24 MB。
* **非素材图进画布**：封面、插图、正文远程图先经 `library/import` 复制成 `snapshot` 素材再编辑（同一 `chainKey` 复用已有 snapshot），保证画布同源可导出，也顺带完成 8.4 的原图快照；若文章当前在用图与版本链中某次 `apply` / `cover` 绑定匹配，则直接打开该精修版并恢复其底图与可编辑图层。
* **生图比例与预绑定**：封面 47:20、插图 16:9、方图、竖图 3:4；风格只列插图风格。`bindTo` 支持封面候选、指定插图段落（限 1 张）与备稿选题袋，调用提供方前先做目标预检。任务用 `acquireJobLeaseSync(root, 'library', 'gen-xxxx')` 租约。
* **「用到文章」**：替换正文图与已插入正文的插图需要 Cloudinary 外链，未配置时按钮置灰并说明原因；替换前用 `expectedText` 复核段落。
* **聚合缓存**：首版不做 mtime 缓存，按请求现算；若真实库实测超过 300 ms 再补缓存。
* **像素处理**：裁切、双线性缩放、mask 内侧羽化、洋红描边提示、回贴都在 `src/image-ops.js`，打包为 `dist/image-ops.mjs`。`inlineAnchorOccupied` 从 host.js 挪到 `src/inline-diagrams.js` 以便绑定复用；`markdown-images.js` 新增 `replaceImageSources`。
* **导航顺序**：备稿 / 稿面 / 图库 / 排期 / 复盘 / 技能；MCP `open_studio.module` 枚举加 `images`。
* **视觉基准**：`docs/mockups/image-library/index.html` 原型定下布局、字号、间距与各状态，实现以原型为准。

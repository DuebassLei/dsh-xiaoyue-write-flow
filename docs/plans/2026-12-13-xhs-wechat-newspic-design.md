# 公众号「贴图（小绿书 / newspic）」与小红书共享画布设计文档

日期：2026-12-13（2026-12-15 对齐独立贴图入口、原生话题与增量原地更新）
分支：`feat/xhs-newspic`

## 1. 背景、产品信息架构与目标

同一套 `1080×1440`（3:4）高清卡片组、`≤20` 字标题与带话题标签的文案，天然同时契合微信公众号草稿箱原生支持的「**贴图 / 图片消息（俗称小绿书，`article_type: "newspic"`）**」与小红书图文规格。

在信息架构上，**入口按创作心智分离，底层画布与版本数据完全共享**——创作者既可以从公众号工作流直接进入「贴图」主标签做公众号贴图，也可以从「一稿多发 → 小红书」进入同一套画布和版本历史（`article.xhsRuns`），一处精修，双向输出：

```mermaid
flowchart TD
  M["公众号母稿"] --> NP["贴图（小绿书）"]
  M --> D["一稿多发"]
  D --> XHS["小红书"]
  D --> MD["Markdown / 串推"]
  NP --> C["共享图文画布（共用 xhsRuns 版本与卡片）"]
  XHS --> C
  C --> PUSH["推送 / 原地增量更新公众号贴图"]
  C --> EXP["导出小红书 2× 高清图文"]
```

本功能打通**画布端（DSH）**与 **Node CLI** 双端一键直推及增量原地更新闭环，让一套视觉资产同时服务公众号贴图公域流量与小红书图文分发。

## 2. 架构选型

采用**单卡逻辑指纹增量判重 + 前端按需光栅化打包二进制 ZIP + 双端共用 `pushWechatNewspicDraft` 内核**：

- **画布端（DSH）**：
  - 顶栏导航提供独立「贴图」标签（`view === 'newspic'`），与「一稿多发 → 小红书」复用同一个 `<DeriveView>` / `<XhsPanel>` 与 `article.xhsRuns` 版本栈；在贴图视图下语境自动切换为「贴图标题 / 贴图文案 / 推送贴图 / 更新贴图」，并与排版页引导卡联动。
  - 推送前先调用 `planNewspicIncrementalPush` 为每张卡片计算跨端逻辑指纹 `cardKey`，与同账号历史回执 `run.wechatNewspic.cards[]` 比对：
    - **仅改标题 / 文案 / `#话题`**：全部卡片指纹命中，**0 张光栅化、0 张上传**，仅打包约 1 KB 的 `manifest.json`（携带各页 `reuseMediaId`）发给后端秒级原地更新。
    - **仅改部分卡片**：前端**只对变动页调用 `renderCardDownload`** 生成 2× 高清（`2160×2880` PNG 或 GIF），ZIP 仅携带变动页字节与全量 `manifest.json`，未改动页直接透传历史永久素材 `reuseMediaId`。
    - **首推 / 全局换风格 / 切换账号**：全量光栅化并通过 `POST dsh-xiaoyue-write-flow/wechat/newspic/start` 提交（DSH 走原生流式读取，上限 40 MB）。
- **CLI 端**：`dsh-xiaoyue-write-flow derive xhs push` 共用同一份 `computeNewspicCardKey`、`run.wechatNewspic.cards` 回执与 `wechat-media-cache.json` 缓存；当全卡指纹命中且未指定 `--dry-run` / `--out-dir` 时，直接跳过无头浏览器渲染并原地同步文案，否则调用 `exportXhsDeckToDir` 无头渲染后进入同一个 `pushWechatNewspicDraft` 内核。

## 3. 核心模块设计

### 3.1 逻辑指纹、原生话题与微信 `newspic` 协议层（`src/derive-shared.js`、`src/wechat.js`）

- **`xhsNewspicContent({ body, tags, fallbackTitle })`**：
  - 将 `tags` 去重归一化（最多 10 个）并包裹为微信公众号贴图原生可点击话题锚点 `<a class="wx_topic_link" topic-id="..." style="color: #576B95 !important;" data-topic="1" data-recommend="">#标签</a>`，与 `body` 以双换行 `\n\n` 拼接，直接激活微信小绿书原生 `#话题` 流量池。
  - 若 `body` 与 `tags` 均为空，则回退至标题文本，满足微信 `content` 必填要求。
- **`computeNewspicCardKey(...)`**：
  - 零依赖纯 JS 标准 SHA-256（浏览器与 Node 端输出严格一致），仅对影响单张卡视觉渲染的规范化入参做摘要：`card`、`index`、`total`、`palette`、`author`、`deckStyle`、`tweaks`、`customCss`、`designPrompt`、`artDirection`。
  - 刻意排除 `title`、`body`、`tags` 与其他页卡片，避免改文案或跨宿主重绘产生像素级字节漂移导致全量重传。
- **`pushWechatNewspicDraft`**：
  - 校验 `settings.mp.appId` / `appSecret` 与卡片数量（`1..20` 张）。
  - 支持每张图片以「已复用永久素材 `{ reused: true, mediaId, cardKey }`」或「待上传字节 `{ buffer, cardKey }`」混合传入：
    - 若全部卡片均为 `reused`（`textOnly === true`），直接跳过 `images` 上传阶段（工序精简为 `auth → draft`）。
    - 否则按 2 路错峰并发（每张最多 3 次瞬断重试）处理需上传卡片：先查 `uploadedMaterialCache`（键前缀 `${appId}\0material:sha256:${hash}`），未命中时校验 PNG / JPG / GIF（超 10 MB 自动压至高清 JPEG）并调 `POST /cgi-bin/material/add_material?type=image` 获取永久 `media_id`。
  - 组装草稿请求体：
    ```json
    {
      "article_type": "newspic",
      "title": "<优先 draft.title，回退母稿标题，按 32 UTF-16 安全截断>",
      "author": "<sliceWechatAuthor 8 字权重截断>",
      "content": "<xhsNewspicContent 正文 + wx_topic_link 话题>",
      "need_open_comment": 1,
      "only_fans_can_comment": 0,
      "image_info": {
        "image_list": [{ "image_media_id": "..." }]
      }
    }
    ```
  - **严格原地更新（禁止静默新建重复草稿）**：
    - 传入同账号历史 `existingMediaId` 时，优先调用 `POST /cgi-bin/draft/update` 原地更新。
    - **非 `40007` 错误（正文校验 `45166`、作者超限 `45110`、权限 `48001`、网络错误等）立即抛出真实错误，绝不降级调 `draft/add` 产生重复贴图**。
    - 仅当 `draft/update` 明确返回 `40007`（`invalid media_id`）时才尝试 `draft/add` 探明根因：
      - 若 `draft/add` 成功：说明原草稿已在公众号后台被删除或发布（图片永久素材仍有效），0 重传降级新建，并在 `warnings` 中明确告知用户「原贴图草稿已在公众号后台删除或发布，已为你新建一份贴图草稿」。
      - 若 `draft/add` 也返回 `40007`：说明有复用/缓存的永久图片素材在微信素材库中失效——若本批存在无 `buffer` 的 `reused` 卡片，抛出 `code: 'NEWSPIC_REUSED_MEDIA_EXPIRED'` 信号交由上层自动全量重绘补传；若本批自带 `buffer`，自动淘汰缓存、重传素材并重试原草稿 `draft/update` 完成原地自愈。
  - 推送完成后返回 `cardReceipts: [{ cardKey, mediaId, format, finalBytes, compressed }]` 与 `textOnly` / `reusedCount`。

### 3.2 服务端接口与状态隔离（`src/host.js`、`src/derive.js`）

- **任务隔离**：
  - `newspicJobMap(store)` 与 `newspic` 任务租约（`acquireJobLeaseSync(..., 'newspic', ...)`）在文章视图快照上独立暴露 `article.newspicJob`（含 `textOnly`、`reusedCount`、`reusedMediaExpired`），与长文 `article.draftJob` 互不干扰。
- **二进制 ZIP 协议（`POST dsh-xiaoyue-write-flow/wechat/newspic/start`）**：
  - 请求体为 `createZip` 生成的二进制字节（上限 `MAX_NEWSPIC_ZIP = 40_000_000`；纯文案更新时 ZIP 内仅含 `manifest.json`）。
  - `manifest.json` 中每项 `cards[i]` 既可为 `{ file, label, cardKey }`（随包上传改动页图片），也可为 `{ reuseMediaId, label, cardKey, format?, finalBytes?, compressed? }`（直接复用历史素材）；切换了不同公众号 `appId` 时拒绝跨账号复用旧 `reuseMediaId`。
  - `POST dsh-xiaoyue-write-flow/wechat/newspic/dismiss` 用于收起已完成或失败的 `newspicJob` 回执。
- **按版本记录 `wechatNewspic` 与卡片回执**：
  - 推送成功后，在目标 `runId`（`article.xhsRuns[i]` 及活动 `article.derivatives.xhs`）写入 `wechatNewspic: { mediaId, appId, pushedAt, cards }`。
  - 在 `derive/update`（保存画布或文案修改）时完整保留 `wechatNewspic` 与 `cards`，确保后续修改标题/正文/单卡时都能精准命中增量更新。
  - 若任务因 `NEWSPIC_REUSED_MEDIA_EXPIRED` 失败，服务端自动调用 `clearXhsNewspicCardReceipts` 清空失效的 `cards` 列表，同时保留草稿 `mediaId`，避免下次重试丢失原地更新目标。

### 3.3 画布交互与悬浮「付梓送印单」（`client/derive.jsx`、`client/xhs-editor-model.js`、`client/draft-push-model.js`、`client/draft-push-ledger.jsx`、`client/state.js`）

- **入口布局**：
  - 顶栏提供独立「贴图」主标签，并在画布右上角输出区提供独立主按钮：**推送贴图** / **更新贴图**（同账号存在 `wechatNewspic.mediaId` 时自动切为「更新贴图」），紧邻「贴图文案」与「导出 ▾」。
  - 在对比视图（`stageMode === 'compare'`）每套版本的标题操作栏同步提供快捷推送/更新入口。
- **前置快检、自动存稿与失效自动补传**：
  - 点击后先检查 `settings.mp` 凭证是否就绪；未配置时直接 Toast 引导前往「设置 → 公众号凭证」。
  - 若当前版本处于 `dirty`（有未保存的本地改动），先自动调用 `saveDerivative` 落盘，再按 `planNewspicIncrementalPush` 决定走纯文案同步、单卡增量制版或全量制版。
  - 当收到后端 `newspicJob.reusedMediaExpired === true` 时，前端自动 Toast 提示并触发一次 `{ forceFullRender: true }` 全量制版补传，无缝原地更新同一篇草稿。
- **「付梓送印单」增量视图**：
  - **纯文案同步**：自动收起为 2 道工序（`验印 → 入匣`），完成后提示「标题、正文与 `#话题` 已原地同步至原草稿，全部 N 张卡片直接复用已有素材，0 重绘 0 重传」并附「仅同步文案」回执签。
  - **单卡 / 全量推送**：展示 4 道工序（`制版 → 验印 → 传图 → 入匣`）；部分改动时制版阶段仅计数变动页（例如 `0 / 1`），未改动页直接标为复用，完成后统计栏明确区分「新传」与「复用」张数。
  - `client/state.js` 在 `current?.newspicJob?.status === 'running'` 期间启用 280ms 快速轮询。

### 3.4 CLI 子命令（`src/cli.js`）

```bash
dsh-xiaoyue-write-flow derive xhs push <articleId> \
  [--run <runId>] \
  [--theme <preset>] [--decor <preset>] [--decor-scope <scope>] \
  [--out-dir <dir>] \
  [--app-id <id>] [--app-secret <secret>] [--author <name>] \
  [--new] [--dry-run] [--json]
```

- 与画布共享同一套 `xhsRuns`、`wechatNewspic.cards` 回执与 `wechat-media-cache.json` 缓存。
- 非 `--dry-run` 且未指定 `--out-dir` 时，若同账号下全部卡片指纹命中已存 `cards` 回执，直接跳过无头浏览器渲染完成原地文案同步；若微信返回 `NEWSPIC_REUSED_MEDIA_EXPIRED` 则自动回退至 `exportXhsDeckToDir` 重绘上传。
- 默认按版本已有 `wechatNewspic.mediaId` 原地更新，指定 `--new` 时强制新建草稿，成功后将最新 `wechatNewspic`（含 `cards`）写回 `store`。

## 4. 异常处理与边界保护

1. **成套顺序完整性**：贴图卡片具有连续阅读顺序；任一卡片经 3 次瞬断重试仍上传失败时立即中止草稿写入，在送印单底片格标红失败页；已成功的卡片均已落入 SHA-256 缓存，重试时秒级跳过已传页、仅补传失败页。
2. **禁止静默重复建稿**：`draft/update` 遇非 `40007` 错误直接终止并透出真实微信错误码，仅确认原草稿已删除/已发布时才降级 `draft/add` 并给出显式提醒。
3. **缺页兜底提醒**：若改动页尚未生成自由 HTML（`!card.html`），光栅化引擎自动通过 `ensureCardHtml` 合成结构化卡片保证整套可推，并在回执提醒中告知。
4. **超限保护**：卡片超过 20 张时在推送前明确拦截提示；单张 PNG 超 10 MB 时自动有损压为 10 MB 内高清 JPEG 并记入压图回执。
5. **环境与权限指引**：`40164` 自动提取出口 IP 支持一键复制；`48001` 提示认证权限；CLI 未找到 Chromium 内核浏览器时提示安装或配置 `XIAOYUE_WRITE_FLOW_CHROME`。

## 5. 测试方案

- `test/wechat.test.js`：`xhsNewspicContent` 原生 `wx_topic_link` 话题组装、`computeNewspicCardKey` 跨端标准 SHA-256 稳定性、`pushWechatNewspicDraft` 纯文案 0 上传更新、单卡增量更新、超 10 MB 自动压图、SHA-256 缓存命中、非 `40007` 严禁降级 `draft/add`、`NEWSPIC_REUSED_MEDIA_EXPIRED` 失效信号与原草稿已删提醒。
- `test/draft-push.test.js`：`wechat/newspic/start` 二进制 ZIP 解包、按 `cardKey` 持久化 `wechatNewspic.cards`、纯文案 0 图 ZIP 同步、单卡增量更新、失效清理 `cards` 保留 `mediaId`、`article.newspicJob` 与 `article.draftJob` 并行隔离、`resolveDraftPushView` 的 4 道工序与纯文案 2 道工序文案。
- `test/xhs-editor.test.js`：`planNewspicIncrementalPush` 首推/纯文案/单卡改动/跨账号/强制全量分流、`newspicActionLabel` 与 `newspicGuide` 状态机。
- `test/xhs-cli-export.test.js`：`derive xhs push` 参数校验、`--dry-run` 预检、本地缓存与原地更新及 `--new`。

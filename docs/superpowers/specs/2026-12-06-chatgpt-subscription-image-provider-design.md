# ChatGPT 订阅生图提供方设计文档

- 日期：2026-12-06
- 状态：已确认

## 1. 意图与背景

用户希望在 `dsh-xiaoyue-write-flow` 的「设置 → 生图模型 → 生图提供方」中新增 **ChatGPT 订阅**（`chatgpt-sub`）选项，通过 ChatGPT 账号的 OAuth 订阅授权直接生图，无需申请和填写 OpenAI Platform API Key。

新增后，生图提供方共 6 项（火山方舟、阿里云百炼、MiniMax、Google Gemini、OpenAI、ChatGPT 订阅），完整填满设置面板的 3×2 网格，并统一覆盖公众号封面生成、正文插图生成、自定义封面/插图风格试生成与 CLI 生图。

## 2. 目标、非目标与反目标

### 目标
- 支持在设置弹窗中一键发起 ChatGPT 订阅 OAuth PKCE 登录、查看已登录邮箱、退出登录与「测试连接」。
- OAuth 凭证独立存储、安全隔离，自动在过期前单飞刷新，令牌绝不暴露给浏览器前端或泄露到错误文案。
- 复用现有全链路生图入口（封面、正文插图、自定义风格试生成、CLI），支持文生图与参考图（图生图，兼容 HTTPS 头像链接与 data URL），支持 PNG 与 JPEG 输出。
- 同时兼容 DSH 插件与 CLI 两种运行方式，零新增第三方运行时依赖。

### 非目标
- 不新增独立 CLI 登录/退出子命令（CLI 仅展示订阅登录状态并复用工作区已有登录态生图）。
- 不接入 Google / Grok 等其他订阅生图通道。
- 不支持修改订阅通道模型（固定为 `gpt-image-2.6-flare`），也不支持 GIF 输出。

### 反目标
- 绝不读取或复用其他应用 / Codex CLI 的 OAuth 文件，避免 OpenAI 刷新令牌轮换导致跨应用互相踢下线。
- 绝不在登录、退出或自动刷新令牌时改写 `settings.json` 中的任何 API Key 或默认提供方。
- 绝不向前端响应、日志或报错文案输出 `accessToken`、`refreshToken`、`accountId` 或敏感字段。

## 3. 架构约束

- **运行时依赖**：零新增外部 npm 依赖，仅使用 Node 20+ 内置模块（`node:crypto`、`node:http`、`node:fs/promises` 等）及仓库现有工具（`writeJsonAtomic`、`withFileLock`、`normalizeImageFormat`）。
- **数据共享**：DSH 与 CLI 均共享 `<dataDir>`（默认 `<DSH_HOME>/dsh-xiaoyue-write-flow/`），凭证存放于 `<dataDir>/chatgpt-sub-auth.json`（文件权限 `0600`）。
- **固定回调端口**：OpenAI Codex 公开 OAuth 客户端（`app_EMoamEEZ73f0CkXaXp7hrann`）要求固定回环回调地址 `http://localhost:1455/auth/callback`。
- **画幅策略**：Codex 私有接口接受的 `size` 仅限标准值（横版统一传 `1536x1024`），同时在提示词末尾追加画幅比例引导（封面 `47:20`、正文插图 `16:9`），落盘时封面继续由 `saveCover` 裁切至精确 `47:20`。
- **外链打开**：登录时使用 `window.open(..., '_blank', 'noopener')` 在系统浏览器打开授权页。

## 4. 方案对比与决策

| 方案 | 做法 | 取舍 | 结论 |
| --- | --- | --- | --- |
| **方案 A（采用）** | 独立凭证文件 `<dataDir>/chatgpt-sub-auth.json`（`0600` + 原子写 + 文件锁） | 与 `settings.json` 解耦、DSH 与 CLI 共享、零外部依赖、无并发写设置冲突 | **采用** |
| 方案 B | 接入 DSH `ctx.credentials` 服务 | CLI 无 DSH `credentials` 服务，需额外维护两套存储 | 放弃 |
| 方案 C | 将 OAuth token 存入 `settings.json` | 后台刷新令牌频繁改写设置文件，违背隔离原则且易与保存设置冲突 | 放弃 |

**「测试连接」按钮决策（已确认）**：采用纯本地登录态检查，不主动发起额外的 `refresh_token` 轮换请求，只在生图且令牌临近过期时才按需刷新，降低异常令牌刷新频率；未登录时返回明确引导错误，已登录时返回当前登录邮箱。并在设置面板中增加明确风险提示（复用订阅登录通道，仅供个人低频交互使用；如需官方合规稳定，请使用 OpenAI API Key）。

## 5. 详细设计

### 5.1 提供方元数据（`src/cover-options.js`）
- `COVER_PROVIDERS` 追加 `{ id: 'chatgpt-sub', name: 'ChatGPT 订阅' }`。
- `COVER_MODELS` 追加 `{ id: 'gpt-image-2.6-flare', name: 'GPT Image 2.6 Flare', provider: 'chatgpt-sub' }`。
- `COVER_PROVIDER_META['chatgpt-sub']`：
  - `id: 'chatgpt-sub'`
  - `name: 'ChatGPT 订阅'`
  - `subtitle: 'GPT Image · 订阅登录'`
  - `authMode: 'subscription'`
  - `fixedModel: true`
  - `modelField: 'chatgptSubModel'`
  - `keyField: null`
  - `keySetField: 'chatgptSubLoggedIn'`
  - `emailField: 'chatgptSubEmail'`
  - `description: '通过已登录的 ChatGPT 订阅账号生图，无需 API Key。'`
  - `missingKeyError: '请先在设置中登录 ChatGPT 订阅账号。'`
- `INLINE_IMAGE_SIZES['chatgpt-sub'] = '2048x1152'`（仅用于计算 `16:9` 提示词画幅比例，发往 Codex 的 `size` 固定为 `'1536x1024'`）。
- `providerFormats('chatgpt-sub')` 返回 `['png', 'jpeg']`（输出后由 `normalizeImageFormat` 转换）。

### 5.2 OAuth 与凭证管理模块（`src/chatgpt-sub.js`）
- 常量对齐 Codex 订阅登录流程：
  - `CODEX_AUTH = 'https://auth.openai.com/oauth/authorize'`
  - `CODEX_TOKEN = 'https://auth.openai.com/oauth/token'`
  - `CODEX_SCOPE = 'openid profile email offline_access api.connectors.read api.connectors.invoke'`
  - `CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'`
  - `CODEX_REDIRECT_URI = 'http://localhost:1455/auth/callback'`
  - `CODEX_IMAGE_URL = 'https://chatgpt.com/backend-api/codex/images/generations'`
  - `CODEX_IMAGE_EDIT_URL = 'https://chatgpt.com/backend-api/codex/images/edits'`
  - `CODEX_IMAGE_MODEL = 'gpt-image-2.6-flare'`
- 存储文件：`<root>/chatgpt-sub-auth.json`，结构 `{ accessToken, refreshToken, expiresAt, label, email, accountId }`。
  - 使用 `withFileLock` + `writeJsonAtomic` 保证多进程/多请求并发安全。
  - 读取损坏或缺失时安全返回 `null`，不阻断应用启动。
- 回环监听管理器：
  - 监听 1455 端口（双栈绑定，仅接受 `127.0.0.1`、`::1`、`::ffff:127.0.0.1`），先等待 `'listening'` 成功再返回授权 URL。
  - 同一进程重复点击登录时，自动关闭旧回环监听后再重新监听，避免自触发 `EADDRINUSE`。
  - 端口被其他进程占用时抛出明确中文错误。
  - 10 分钟无回调自动超时关闭；回调完成后立刻关闭并向浏览器返回中英双语成功/失败页（失败页附 TUN 模式提示）。
  - 提供 `disposeChatGPTSubLogin()` 供 `handler.dispose()` 和测试清理。
- 单飞令牌刷新 `ensureFreshChatGPTSubAuth(root, { forceRefresh, fetchImpl })`：
  - 同 `root` 同进程复用同一个进行中的刷新 Promise，并套 `withFileLock` 防止多进程重复轮换同一 `refreshToken`；锁内重新读取磁盘凭证，若已被另一进程刷新且未临近过期（非 `forceRefresh`），直接复用最新凭证。
  - 刷新响应缺少 `refresh_token` / `accountId` / `email` 时保留旧值。
- 测试连接 `testChatGPTSubConnection(root)`：
  - 不发起网络请求；未登录抛出 `请先登录 ChatGPT 订阅账号。`（HTTP 400）；已登录返回 `{ ok: true, email }`。

### 5.3 生图适配与全链路接入（`src/cover.js` 及各调用方）
- `src/cover.js` 新增 `generateChatGPTSubCover(prompt, options, fetchImpl)` 并接入 `generateCoverImage('chatgpt-sub', ...)`：
  - 通过 `ensureFreshChatGPTSubAuth(storeRoot, { fetchImpl })` 获取有效会话。
  - 构造请求头：`authorization: Bearer <accessToken>`、`chatgpt-account-id`、`originator: codex_cli_rs`、`content-type: application/json`、`accept: application/json`。
  - 根据是否存在 `referenceImage` 选择 `CODEX_IMAGE_EDIT_URL` 或 `CODEX_IMAGE_URL`；有参考图时复用 `loadReferenceImage` 转为 `{ image_url: "data:<mime>;base64,..." }` 放入 `images` 数组。
  - 提示词末尾追加画幅比例引导（封面取 `47:20`，插图取 `16:9`），`size` 传 `'1536x1024'`，`model` 固定 `'gpt-image-2.6-flare'`，超时 180 秒。
  - 错误响应脱敏所有敏感值（`accessToken`、`refreshToken`、`accountId`、`email`），对 401/403/429/内容审核/地区受限给出清晰中文提示。
  - 校验响应 `data[0].b64_json` 体积上限（24 MB）后经 `normalizeImageFormat(raw, format)` 输出目标格式。
- `src/settings.js`：
  - `normalizeSettings` 固定 `chatgptSubModel: 'gpt-image-2.6-flare'`（不写入任何密钥到 `settings.json`）。
  - `publicSettings(settings, chatgptSub = null)` 增加 `chatgptSubModel`、`chatgptSubLoggedIn: Boolean(chatgptSub?.loggedIn)`、`chatgptSubEmail: chatgptSub?.email || ''`。
  - 新增 `hasImageProviderAuth(root, settings, provider = settings?.coverProvider, env = null)` 与 `readPublicSettings(root, settings)`，供 `host.js`、`custom-cover-styles.js`、`custom-inline-style-preview.js`、`cli.js` 统一判断凭证就绪度。
- 后端路由（`src/host.js`）：
  - `GET settings`、`POST settings` 均改用 `readPublicSettings` 返回实时订阅状态。
  - 新增 `GET chatgpt-sub/status`、`POST chatgpt-sub/login`、`POST chatgpt-sub/logout`、`POST chatgpt-sub/test`。
  - `handler.dispose()` 清理可能未关闭的回环服务。

### 5.4 前端设置界面
- `client/state.js`：新增 `getChatGPTSubStatus()`、`beginChatGPTSubLogin()`、`logoutChatGPTSub()`、`testChatGPTSub()`，登录成功或退出后同步刷新 `settings` 中的 `chatgptSubLoggedIn` / `chatgptSubEmail`。
- `client/settings-dialog-model.js`：`computeDirtyPages` 与 `buildSettingsPatch` 兼容 `meta.keyField === null` 与 `meta.fixedModel === true`；`computeReadinessSummary` 借助 `keySetField: 'chatgptSubLoggedIn'` 自动将订阅登录计入外部能力就绪度。
- `client/settings-dialog.jsx`：
  - 生图提供方网格自动渲染 6 项，其中「ChatGPT 订阅」已登录时右上角显示绿色就绪圆点（`title="已登录订阅账号"`）。
  - 当选中的提供方为 `chatgpt-sub` 时，展示订阅专属区域（沿用工作台暖纸卡片/细线/圆点视觉体系）：
    1. **订阅生图说明与风险提示**：说明无需 API Key、登录不会修改任何 API Key 或默认提供方，以及代理软件需开启 TUN（虚拟网卡）模式的提示；并明确提示「复用订阅登录通道，仅供个人低频交互使用；如需 100% 官方合规稳定，请使用 OpenAI API Key」。
    2. **账号区**：未登录时展示「未登录」与「登录 ChatGPT 账号」主按钮；已登录时展示「已登录：<email>」与「退出登录」按钮；发起登录后打开授权链接、每 2 秒轮询登录状态（最长 10.5 分钟）并在窗口获得焦点时立即复查，登录成功后自动更新状态与提示。
    3. **订阅模型区**：只读展示 `gpt-image-2.6-flare`（说明「由订阅通道固定，不可更改」），并注明支持封面参考图与风格参考图（图生图）。
    4. **测试连接区**：「测试连接」按钮 + 内联状态回执（成功显示绿勾与邮箱，失败显示具体原因，含代理/重新登录提示）。

## 6. 交给实现的细节

- CSS 样式类名与暗色模式细节（沿用 `client/styles.css` 现有 `.ws-st-*` 变量与规范）。
- 单元测试的具体 mock 构造与边界断言（详见执行计划）。

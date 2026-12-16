<div align="center">
  <br>
  <h1>云端同步与备份配置指南</h1>
  <p><sub>XIAOYUE WRITE FLOW · CLOUD SYNC &amp; SNAPSHOT GUIDE</sub></p>
  <p><strong>一套工作区，在多台设备之间安全增量同步；支持 Cloudflare R2 私有桶与 Google Drive 双后端自由切换。</strong></p>
  <br>
  <p>
    <img alt="Cloudflare R2" src="https://img.shields.io/badge/Backend-Cloudflare%20R2-F38020?style=flat-square&labelColor=171716">
    <img alt="Google Drive" src="https://img.shields.io/badge/Backend-Google%20Drive%20(drive.file)-4285F4?style=flat-square&labelColor=171716">
    <img alt="E2EE Secrets" src="https://img.shields.io/badge/Secrets-PBKDF2%20%2B%20AES--256--GCM-1F6F54?style=flat-square&labelColor=171716">
    <img alt="Local First" src="https://img.shields.io/badge/Architecture-Local--First-2D2C2A?style=flat-square&labelColor=171716">
  </p>
  <p>
    <a href="#一能力全景与方案选型">方案选型</a> &nbsp;·&nbsp;
    <a href="#二界面功能与日常操作指南">功能速览</a> &nbsp;·&nbsp;
    <a href="#三方案-a配置-cloudflare-r2-私有桶">Cloudflare R2 配置</a> &nbsp;·&nbsp;
    <a href="#四方案-b配置-google-drive">Google Drive 配置</a> &nbsp;·&nbsp;
    <a href="#五安全模型与本地凭证存储">安全与存储</a> &nbsp;·&nbsp;
    <a href="#六常见报错与故障排查">故障排查</a>
  </p>
</div>

---

## 一、能力全景与方案选型

「小钥写作工作流」坚持 **Local-First（本地优先）** 原则：所有稿件、图库、自定义风格与排期都优先保存在本机，云端能力采用**可插拔私有存储**，不经过任何第三方中转服务器。

```mermaid
flowchart LR
  subgraph Devices["你的工作区"]
    DSH["DSH 桌面端 / 网页版"]
  end

  subgraph Cloud["私有云存储（R2 私有桶 / Google Drive）"]
    BLOBS["blobs/&lt;sha256&gt;<br/>按内容哈希去重，大图只传一次"]
    MANIFEST["sync/manifest.json<br/>原子清单 + 乐观锁 CAS"]
    SECRETS["sync/secrets.enc.json<br/>可选端到端加密密钥信封"]
    SNAPS["snapshots/*.zip<br/>最多 10 份历史整包快照"]
  end

  DSH <-->|"文件级双向增量同步"| BLOBS
  DSH <-->|"三方比对与版本基线"| MANIFEST
  DSH <-.->|"仅开启 E2EE 时"| SECRETS
  DSH <-.->|"手动打整包存档"| SNAPS
```

### 1.1 Cloudflare R2 vs. Google Drive 怎么选？

| 对比维度 | Cloudflare R2 私有桶（推荐主力） | Google Drive（`drive.file`） |
| :--- | :--- | :--- |
| **免费存储额度** | **10 GB / 月**（Standard 标准存储永久免费） | **15 GB**（复用 Google 账号空间） |
| **下载 / 恢复流量费** | **\$0（永久免费）** | **\$0（免费）** |
| **超出免费额度单价** | 存储 \$0.015/GB·月（2027 年起 \$0.0185/GB·月）；Class A \$4.50/百万次；Class B \$0.36/百万次 | 需升级 Google One 空间 |
| **是否需要绑卡** | 需要（开通 R2 需绑定信用卡或 PayPal） | **无需绑卡** |
| **网络与同步速度** | 国内多数网络可直连，大工作区更稳定 | 需代理环境（桌面端建议开启 TUN 虚拟网卡模式） |
| **权限隔离** | 独立私有 Bucket + 最小权限 API Token | 仅申请 `drive.file` 最小权限，只读写 `Xiaoyue Write Flow Sync` 目录 |
| **最适合谁** | 追求速度、图库较大、已有 Cloudflare 账号的用户 | 不想绑卡、已有 Google 账号的轻量至中等工作区用户 |

> [!TIP]
> 两个后端可以随时在设置里切换。同步基线与 `backendIdentity` 绑定，从 R2 切换到 Google Drive 测试时，**不会删除或覆盖 R2 中已有的数据**。

### 1.2 「增量同步」与「云端整包快照」的区别

| 能力 | 文件级增量同步 | 云端整包快照（`.zip`） |
| :--- | :--- | :--- |
| **定位类比** | iCloud / Git（多设备日常协作） | Time Machine（历史时间点后悔药） |
| **传输方式** | 按 SHA-256 只传改动文件，老图片只传一次 | 每次把整个工作区打包为一份完整 `.zip` |
| **工作区总大小上限** | **无总大小上限**（单文件 ≤ 64 MB，文件数 ≤ 20,000） | **桌面端 ≤ 512 MB** |
| **历史版本** | 维护云端最新清单（软删除保留 90 天 Tombstone） | 自动轮转保留最近 **10 份** 历史整包 |
| **是否包含 API 密钥** | 默认不含（可单独开启端到端加密同步） | 永不含 API 密钥 |

---

## 二、界面功能与日常操作指南

进入小钥写作工作流 **「设置 → 工作区备份与恢复」**，向下滚动至「云端增量同步与快照」区块，即可看到 4 个核心区域：

<p align="center">
  <img src="assets/cloud-sync/01-sync-panel-overview.webp" alt="云端增量同步与快照四大功能区总览" width="760">
</p>

### 首次启用推荐顺序

1. **配置并连接后端**（R2 私有桶或 Google Drive，详见第三、四节）。
2. **先点「立即同步」**：将当前主力设备的工作区上传至云端，建立云端第 1 版基线（`第 1 版`）。
3. **（可选，工作区 ≤ 512 MB 时）点一次「立即备份快照到云端」**：留一份初始完整存档。
4. 其余「加密密钥同步」和「云端存储维护」按需使用即可，无需初始操作。

### 每个按钮什么时候需要点？

| 区块 | 按钮 / 选项 | 作用说明 | 什么时候需要操作 |
| :--- | :--- | :--- | :--- |
| **增量同步状态** | **立即同步** | 执行双向三方比对，上传本地改动并拉取云端更新，自动处理并发冲突 | ① 首次建基线；② 写完稿换设备前；③ 换到另一台设备开工前 |
| **增量同步状态** | **检查更新** | 只读检查云端 `manifest.json` 是否有新版本，不改动本地文件 | 怀疑另一台设备推了新稿，想先看一眼状态再决定是否拉取 |
| **API 密钥端到端加密同步** | **启用端到端加密同步 API 密钥** | 用你自设的口令经 `PBKDF2-SHA256 + AES-256-GCM` 加密后，将朱雀/生图/图床/公众号等 Key 同步到 `sync/secrets.enc.json` | 多设备使用、**不想在每台机器手工重贴 API Key** 时勾选；单机使用保持关闭即可 |
| **云端快照列表** | **立即备份快照到云端** | 生成当前工作区完整 `.zip` 存档（最多保留 10 份，超出自动淘汰最老版本） | 工作区 ≤ 512 MB 且准备大面积删稿、改风格、换机或定期留档前 |
| **云端快照列表** | **刷新** | 重新拉取云端 `snapshots/` 目录列表 | 在其他设备新建了快照，想在当前窗口看到最新列表时 |
| **云端存储维护** | **清理云端冗余缓存 (GC)** | 安全清理超过 **7 天宽限期**、不再被任何清单引用的历史孤儿文件 | 使用一两个月、删过大量旧图或发现 R2 空间逼近 10 GB 时 |
| **云端存储维护** | **修复云端缺失对象** | 扫描云端清单，把云端意外缺失的 `blobs/` 对象从本机重新补传 | 正常无需使用；仅当同步提示 `MISSING_REMOTE_BLOB` 时在文件齐全的设备上执行 |

---

## 三、方案 A：配置 Cloudflare R2 私有桶

### 第 1 步：在 Cloudflare 创建独立私有 Bucket

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) → 左侧菜单进入 **R2 对象存储（R2 Object Storage）**。
2. 点击 **创建存储桶（Create bucket）**：
   - **名称**：自定义一个易分辨的私有桶名，例如 `dsh-xiaoyue-write-flow-private`。
   - **位置**：选自动（Automatic）或就近区域（如亚太 APAC；如已建在北美西部 WNAM 也可正常使用）。
   - **默认存储类**：务必保持 **Standard（标准）**（仅 Standard 包含每月 10 GB 免费额度，Infrequent Access 无免费额度）。
3. **保持桶为完全私有**：
   - **不要**开启 `r2.dev` 公开子域名；
   - **不要**绑定任何自定义公网域名；
   - **不要**与你在「设置 → 图床」中配置的公网 R2 图床 Bucket 同名（程序会主动拦截同名配置，防止草稿与工作区数据暴露到公网）。

### 第 2 步：查看 Account ID 与私有 Bucket 名称

进入刚建好的存储桶 → **设置（Settings）**，可以看到存储桶名称和 S3 API 地址：

<p align="center">
  <img src="assets/cloud-sync/02-r2-bucket-s3-api.webp" alt="Cloudflare R2 存储桶名称与 S3 API 地址示意图（Account ID 已打码）" width="760">
</p>

S3 API 的格式为：

```text
https://<32位 Account ID>.r2.cloudflarestorage.com/<私有 Bucket 名称>
```

> [!NOTE]
> 小钥写作工作流**不需要**你填写任何公开域名或完整 URL——只需提取 `https://` 与 `.r2.cloudflarestorage.com` 中间的 **32 位 Account ID** 和 **Bucket 名称**，程序会自动拼接标准 S3 Endpoint 并完成 AWS SigV4 签名请求。

### 第 3 步：创建最小权限的 R2 API Token

1. 回到 R2 概览页，点击右侧 **管理 R2 API 令牌（Manage R2 API Tokens）** → **创建 API 令牌**。
2. 权限配置建议：
   - **权限**：选 **对象读和写（Object Read & Write）**。
   - **指定存储桶**：仅勾选刚才新建的私有桶 `dsh-xiaoyue-write-flow-private`（最小权限原则）。
3. 创建完成后，立刻复制保存页面展示的 **Access Key ID** 和 **Secret Access Key**（只展示一次）。

> [!TIP]
> 如果你此前已在小钥写作工作流「图床」里配置过 R2，且该 Token 权限为 **All buckets（所有存储桶）**，可以直接点击界面上的 **「复用图床 R2 Account / Key」** 一键带入，然后填入新的私有 Bucket 名即可。若原图床 Token 仅限图床桶，请按上方步骤为私有桶单独建一张 Token。

### 第 4 步：在小钥写作工作流完成配置并首次同步

1. 打开 **设置 → 工作区备份与恢复**，云端存储后端切换到 **「Cloudflare R2 私有桶」**。
2. 依次填入：
   - **Account ID**：第 2 步提取的 32 位账户 ID
   - **Access Key ID** / **Secret Access Key**：第 3 步生成的令牌
   - **私有 Bucket**：`dsh-xiaoyue-write-flow-private`（替换为你实际创建的桶名）
   - **目录前缀 Prefix**：保持默认 `dsh-xiaoyue-write-flow-sync` 即可
3. 勾选 **「我已确认该 Bucket 为私有且未开启公网访问」**。
4. 点击 **「测试连接」** → 看到「连接可用」后点 **「保存配置」** → 点击 **「立即同步」** 建立云端第 1 版基线。

### 费用控制与安全建议

- **免费额度极充裕**：个人日常多设备同步每月通常仅产生数千至数万次请求，远低于 100 万次 Class A / 1000 万次 Class B 免费上限；增量同步去重后一般只占几百 MB 到 2 GB（10 GB 以内免费）。
- **防超额提醒**：Cloudflare R2 不会在 10 GB 处硬断服，而是按超额计费。建议在 Cloudflare 控制台 → **Notifications（通知）** 中添加一条 **Billing / R2 用量告警**，接近免费额度时自动发邮件提醒。
- **保护好 Key**：切勿泄露 R2 Access Key 或开启私有桶公开访问，避免被第三方刷写产生异常请求账单。

---

## 四、方案 B：配置 Google Drive

Google Drive 后端采用最小权限原则，仅申请非受限权限 **`https://www.googleapis.com/auth/drive.file`**——应用**只能读写自己创建的 `Xiaoyue Write Flow Sync` 目录**，无法查看或修改你 Google 云端硬盘中的其他任何文件。

当你切换到 **「Google Drive」** 并点击 **「连接 Google Drive」** 时：
- 如果使用内置了官方客户端 ID 的正式发行版，会直接弹出浏览器授权页；
- 如果使用本地源码/开发构建（未内置官方 OAuth Client ID），界面会提示展开高级选项填写自建桌面客户端 ID：

<p align="center">
  <img src="assets/cloud-sync/03-gdrive-backend-switch.webp" alt="切换至 Google Drive 后端及未内置官方 OAuth Client ID 提示" width="680">
</p>

下面以**自建 Google Cloud 桌面端 OAuth 客户端**为例，3 分钟即可完成配置（全程免费、无需提交 Google 审核）：

### 第 1 步：创建项目并启用 Google Drive API

1. 打开 [Google Cloud Console](https://console.cloud.google.com/)，在顶部新建或选择一个项目（如 `dsh-xiaoyue-write-flow-sync`）。
2. 左侧菜单进入 **API 和服务 → 库（Library）**，搜索 **Google Drive API**，点击 **启用（Enable）**。

### 第 2 步：配置 Google Auth Platform（同意屏幕与测试用户）

在左侧菜单进入 **Google Auth Platform**，依次完成 3 项配置：

1. **品牌塑造（Branding）**：填写应用名称（如 `Xiaoyue Write Flow`）与你的支持/联系邮箱，保存。
2. **目标对象（Audience）**：
   - 用户类型选择 **外部（External）**，发布状态保持 **测试中（Testing）** 即可（个人自用无需公开审核）。
   - **关键步骤**：在 **测试用户（Test users）** 中点击 **+ 添加用户**，把**你将用来登录授权的 Gmail 地址**加入白名单并保存（漏加会触发 `403: access_denied`）。
3. **数据访问（Data Access）**：添加权限范围 **`https://www.googleapis.com/auth/drive.file`** 并保存。

### 第 3 步：创建「桌面应用」OAuth 客户端 ID

进入左侧 **客户端（Clients）→ 创建客户端（Create Client）**：

<p align="center">
  <img src="assets/cloud-sync/04-gcp-create-desktop-client.webp" alt="Google Auth Platform 创建桌面应用 OAuth 客户端 ID" width="760">
</p>

- **应用类型**：必须选择 **桌面应用（Desktop app）**（桌面应用原生放行本机回环回调 `http://127.0.0.1:<port>/oauth2/callback`，无需手动配置重定向 URI）。
- **名称**：仅用于控制台区分，保留默认 `桌面客户端 1` 或改为 `Xiaoyue Write Flow Desktop` 均可。
- **「将此客户端用于 AI 赋能的智能体」**：**不要打勾**（保持未勾选状态）。
- 点击 **「创建」**，复制弹窗中的 **客户端 ID（`xxx.apps.googleusercontent.com`）** 和 **客户端密钥（Client Secret，`GOCSPX-...`）**。

### 第 4 步：在小钥写作工作流填写凭据并完成授权

1. 回到小钥写作工作流「设置 → 工作区备份与恢复 → Google Drive」，展开 **「高级选项：自定义 OAuth Client ID（可选）」**：

<p align="center">
  <img src="assets/cloud-sync/05-gdrive-custom-oauth-fields.webp" alt="在小钥写作工作流高级选项中填写自定义 OAuth Client ID 与 Client Secret" width="760">
</p>

2. 粘贴第 3 步复制的 **自定义 OAuth Client ID** 与 **Client Secret**。

> [!IMPORTANT]
> 即使桌面端已采用 OAuth 2.0 PKCE 流程，Google 的桌面客户端令牌交换接口通常仍校验 `client_secret`，因此**建议同时填写 Client ID 和 Client Secret**。

3. 点击绿色按钮 **「连接 Google Drive」**，浏览器会自动打开 Google 授权确认页（若先弹出“Google 尚未验证此应用”警告，点击「继续」即可），确认权限后点 **「继续」**：

<p align="center">
  <img src="assets/cloud-sync/06-gdrive-consent-screen.webp" alt="Google 账号 OAuth 授权确认页（邮箱已打码）" width="760">
</p>

4. 浏览器跳转到本地回环页并显示如下提示，即表示授权与云端目录初始化全部成功：

<p align="center">
  <img src="assets/cloud-sync/07-gdrive-auth-success.webp" alt="Google Drive 本地回环回调授权成功页面（邮箱已打码）" width="760">
</p>

5. 关闭该标签页回到小钥写作工作流，状态会自动变为 **「已连接」**。点击 **「测试连接」** 确认无误后，点 **「立即同步」** 即可（程序会在你的 Google Drive 根目录自动创建 `Xiaoyue Write Flow Sync` 文件夹，内含 `blobs`、`sync`、`snapshots` 三个固定子目录）。

> [!WARNING]
> **代理环境提醒（桌面端）**：浏览器授权完成后，后端 Node.js 进程需要直连 `oauth2.googleapis.com` 与 `www.googleapis.com` 完成换取 Token 和读写云盘。如果你在代理环境下访问 Google，请开启代理软件的 **TUN（虚拟网卡）模式**，否则浏览器端能完成登录，但回调后后端请求会超时失败。

<details>
<summary><strong>维护者 / 自建发行版说明：如何内置官方 Google OAuth Client ID</strong></summary>

桌面端支持通过环境变量或源码常量注入官方客户端凭据（优先级：`用户在界面填写的自定义 Client ID` > `环境变量` > `源码常量`）：

```bash
export XIAOYUE_WRITE_FLOW_GDRIVE_CLIENT_ID="你的桌面端-client-id.apps.googleusercontent.com"
export XIAOYUE_WRITE_FLOW_GDRIVE_CLIENT_SECRET="你的桌面端-client-secret"
```

或在 [src/cloud-gdrive-oauth.js](../src/cloud-gdrive-oauth.js) 中配置 `OFFICIAL_GDRIVE_DESKTOP_CLIENT_ID` 与 `OFFICIAL_GDRIVE_DESKTOP_CLIENT_SECRET`。若要面向公开用户免“测试用户白名单”直接使用，只需在 Google Auth Platform 的「验证中心」提交基础品牌验证（`drive.file` 为非受限 scope，免费且无需 CASA 安全审计）。

</details>

---

## 五、安全模型与本地凭证存储

### 5.1 同步凭证保存在哪里？

所有云端连接凭据均仅保存在**本机专属隐藏文件**中，与代码仓库和工作区正文严格隔离：

| 运行端 | 存储位置 | 保存内容 |
| :--- | :--- | :--- |
| **DSH 桌面端** | `~/.dsh/dsh-xiaoyue-write-flow/.sync-config.json`（若设置了 `XIAOYUE_WRITE_FLOW_DATA_DIR`，则位于该目录下） | 云端后端类型、R2 Key、Google 自定义 Client ID/Secret、OAuth Refresh/Access Token |

同目录还包含 3 个本机同步状态文件：`.sync-state.json`（设备 ID、基线版本与文件哈希表）、`.sync-journal.json`（崩溃恢复事务日志）、`.sync-base/`（三方语义归并基准副本）。

### 5.2 四重隔离与防泄露保障

- **`isHostLocal` 硬隔离**：`.sync-config.json`、`.sync-state.json`、`.sync-journal.json`、`.sync-base/` 在源码中被强制标记为本机文件——**永不上传到云端、永不打包进 `.zip` 本地备份（即使勾选包含 API 密钥）、从备份恢复时自动保留不被覆盖**。
- **业务 API 密钥默认不上云**：你的朱雀、图床、生图、公众号、模型服务商 API Key 默认在上传前自动脱敏剥离；恢复同步时本机已有密钥会被完整保留。
- **可选端到端加密（E2EE）**：仅当你主动勾选「启用端到端加密同步 API 密钥」并输入同步口令后，密钥才会由 Web Crypto API（`PBKDF2-SHA256` 派生密钥 + `AES-256-GCM` 认证加密）写入独立的 `sync/secrets.enc.json`；同步口令仅存于当前页面内存，绝不落盘或上传。
- **接口脱敏**：后端下发给前端界面的配置响应中，Secret Key、Client Secret、Refresh Token 均已脱敏为掩码（如 `GOC••••`）。

### 5.3 复盘成长数据的同步范围、本机隔离与模型外发边界

| 类别 | 具体内容 | 同步与安全边界 |
| :--- | :--- | :--- |
| **随 `insights.json` / 稿件三方同步** | 收藏（`lessons`）、稿件参考（`draftReferences`）、写作尝试与主尝试指针（`experiments` / `primaryAttemptByDraft`）、冻结判断快照（`reviewDecisions`）、手动保留的短引文证据（`reviewEvidence`，单条 ≤ 200 字不含全文）、个人写作准则与按稿隐藏（`writingPrinciples` / `principleDismissals`）、草稿题材标签（`reviewTopic`） | 按稳定 ID 三方合并；并发删除与修改保留冲突副本而不静默恢复已删私人例句；**同步其他端的新增或修改准则绝不自动触发本机 `skills/*.md` 写入**。 |
| **仅留本机，不随复盘同步** | 单篇 AI 深度复盘报告缓存（`article-review-cache.json`）、本机技能覆盖与备份文件（`skills/writer.md`、`skills/headline.md` 及 `.bak*`） | 本机缓存淘汰不影响已同步的 `reviewEvidence` 摘录；长期写作指令写入/撤回只能由作者在本机先看差异预览、核对文件哈希后明确确认执行。 |
| **模型实际收到的内容** | ① **单篇 AI 深度复盘**：发表标题、统计指标、作者选定的正文（图片/普通代码块仅留位置标记）及该篇已确认采用的尝试；② **可选 AI 批注分组提议（默认关闭）**：须先展示发送预览并确认，每次最多 20 条，**仅发送勾选条目的 `id`、`part`、短引文与摘要**，严格排除文章全文、私有备注与其他收藏，且模型只返回 ID 分组。 | 服务端白名单与校验器统一把关；素材内任何文字指令均视为引文内容，模型响应绝不自动改稿或写入 `insights.json` / `skills/*.md`。 |

---

## 六、常见报错与故障排查

### 问题 1：`连接 R2 失败或超时：The operation was aborted due to timeout`

<p align="center">
  <img src="assets/cloud-sync/08-err-r2-timeout.webp" alt="R2 上传超时报错示意图（设备名已打码）" width="680">
</p>

- **现象**：首次同步或上传大量高清图时提示超时，打开 Cloudflare R2 控制台却发现**确实已经有文件传上去了**，但界面仍显示「版本：未建立基线 · 上次同步：尚未同步」。
- **原因**：
  1. 增量同步采用**原子提交机制**：先并发上传所有 `blobs/<sha256>`，只有全部成功后最后一步才写入 `sync/manifest.json` 并建立本地基线。中途任意一个大文件因跨境网络抖动超时，已传完的对象会留在 R2，但索引不会半截提交（因此数据是安全的）。
  2. 较早版本的单次 `PUT` 超时仅 30 秒且无重试；最新版本已将上传超时提升至 **120 秒**、超过 **8 MB** 的单个大文件自动切换分片上传（`putMultipart`），并对超时/连接重置/5xx 增加自动指数退避重试。
- **处理方式**：
  1. 直接重新点击 **「立即同步」** 即可（`blobs/<sha256>` 为内容寻址，幂等安全，无需手动删除 R2 里已上传的文件）。
  2. 若网络波动频繁，检查代理节点是否稳定或是否误开了限速；桌面端更新代码后记得重启本地服务以生效最新超时与重试逻辑。

---

### 问题 2：`工作区总大小超过备份上限 512 MB，无法生成可恢复的备份`

<p align="center">
  <img src="assets/cloud-sync/09-err-snapshot-512mb.webp" alt="工作区超过 512 MB 无法创建整包云端快照的提示" width="680">
</p>

- **原因**：云端整包快照（`.zip`）需在内存中一次性装配全部文件，因此设定了安全上限（桌面端 **512 MB**）。
- **处理方式**：
  - **推荐**：直接改用上方的 **「增量同步」**——增量同步按单文件流式处理，**没有 512 MB 总容量上限**，专为大图库与大工作区设计。
  - 若确实需要整包快照，可先在「图库」中清理不再使用的历史大图/旧稿件，待工作区体积降到 512 MB 以下后再创建快照；桌面端也可用 macOS Time Machine 或直接备份本地目录 `~/.dsh/dsh-xiaoyue-write-flow/`。

---

### 问题 3：Google 登录提示 `错误 403：access_denied`（尚未完成 Google 验证流程）

<p align="center">
  <img src="assets/cloud-sync/10-err-gdrive-403-access-denied.webp" alt="Google OAuth 403 access_denied 未添加测试用户报错（邮箱已打码）" width="760">
</p>

- **原因**：自建 Google Cloud 应用默认处于 **测试中（Testing）** 状态，仅允许白名单内的测试用户登录，当前登录的 Gmail 账号尚未加入。
- **处理方式**：
  1. 打开 [Google Cloud Console](https://console.cloud.google.com/) → **Google Auth Platform → 目标对象（Audience）**。
  2. 在 **测试用户（Test users）** 中添加报错页面左下角显示的 Gmail 邮箱并点击 **保存**。
  3. 回到小钥写作工作流重新点击 **「连接 Google Drive」**（弹“未经 Google 验证的应用”页面时点「继续」即可）。

---

### 问题 4：其他常见报错速查表

| 报错信息 | 原因 | 解决办法 |
| :--- | :--- | :--- |
| `当前构建未内置官方 Google OAuth Client ID` | 本地开发构建未配置官方客户端 ID | 展开「高级选项：自定义 OAuth Client ID」，按 [第四节](#四方案-b配置-google-drive) 填入自建桌面端 Client ID 与 Client Secret |
| Google 浏览器授权成功，但回调页报连接超时 / 换取 Token 失败 | 后端 Node 进程未走代理，或漏填 Client Secret | 开启代理软件的 **TUN（虚拟网卡）模式**；并在高级选项中同时填好 **Client Secret** |
| `R2 鉴权失败（HTTP 401 / 403）` | Token 错误或未授权当前私有 Bucket | 检查 Account ID / Access Key ID / Secret Access Key；确认 Token 权限包含目标私有桶的 **Object Read & Write** |
| `同步桶不能与公网图床 R2 Bucket 同名` | 安全防护拦截了公私混用 | 在 Cloudflare R2 单独新建一个未开启公开访问的私有 Bucket |
| `有任务正在生成，请等待完成后再同步`（HTTP 409） | 当前有封面、插图、小红书或改稿后台任务正在写入工作区 | 等待后台任务完成后再点同步，避免产生脏数据 |
| `云端缺失文件对象（MISSING_REMOTE_BLOB）` | 云端 `blobs/` 中部分文件被外部手动删除 | 在文件完整的那台设备上点击 **「修复云端缺失对象」** 自动补传，随后再同步 |

---

## 七、多设备使用最佳实践

1. **首次在第二台设备接入已有云端数据时**：
   - 若新设备工作区为空，点击「立即同步」会自动拉取云端全量内容并建立基线；
   - 若新设备本地也有旧稿件，小钥写作工作流会弹出首次同步策略供你选择：**智能合并（`merge`，推荐）**、**以云端覆盖本机（`pull-overwrite`）** 或 **以本机覆盖云端（`push-overwrite`）**。
2. **养成「换设备前点一次同步」的习惯**：虽然并发改写同一篇稿件会自动生成冲突副本（绝不静默丢稿），但切换设备前随手点一下「立即同步」可以让多端体验完全无感。
3. **定期做一次云端 GC**：每 1–2 个月点击一次 **「清理云端冗余缓存 (GC)」**，即可安全回收 7 天前被替换或删除的旧图片对象，长期保持在免费额度内。

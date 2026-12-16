# 工作区云端备份与多设备增量同步设计方案

日期：2026-12-11
状态：Approved（已定稿，可进入实施计划阶段）
适用端：DSH 插件 / CLI

---

## 1. 意图与背景（Intent & Why）

本地工作区已具备 `.zip` 导出与原子恢复能力（`src/backup.js`、`src/backup-disk.js`、`src/host.js`）。但目前跨设备迁移仍依赖人工导出 `.zip`、手动传文件、再手动选择恢复，存在两个痛点：

1. **日常跨设备接力繁琐**：用户在 A 电脑写完稿件，换到 B 电脑接着写时，每次都要手动导出/导入整包 `.zip`。
2. **大图片资产导致整包传输过重**：图库、封面、正文插图积累到数百 MB 后，每次只改了几百字的正文却要搬运整份压缩包。

本设计在 PR #30 的 VFS 底座之上，新增一套**可插拔后端的云端快照备份（阶段一）+ 文件级增量同步（阶段二）**能力，服务于**单人跨设备接力为主**的日常写作场景，同时保证偶发忘同步导致双端修改时**绝不静默丢稿、不破坏本机云端连接、各设备均可安全恢复**。

---

## 2. 目标、非目标与反目标

### 2.1 目标（Goals）

1. **双轨能力并存**：
   - **阶段一（云端整包快照）**：复用 `src/backup.js`，一键推送/拉取云端 `.zip` 快照，支持列表预览（免下载查看摘要）、历史版本轮转与安全恢复。
   - **阶段二（文件级增量同步）**：按内容哈希（`blobs/<sha256>`）增量上传/下载改动文件，大图片只传一次；支持基于本机 Base 的完整三方比对、软删除（Tombstone）与 4 个共享 JSON 的语义归并。
2. **明确的触发体验**：
   - **手动点击同步**：用户主动点击「立即同步」执行双向增量同步（或「备份到云端 / 从云端恢复」操作快照）。
   - **启动自动检查提示**：打开应用时静默检查云端 `manifest.json` 是否有新版本，有更新则在顶栏/设置入口给出轻提示，由用户决定是否拉取，不静默覆写当前正在编辑的内容。
3. **可选的端到端加密密钥同步**：
   - 默认行为与 PR #30 一致：**API 密钥（`settings.json` 密钥字段与 `SECRET_FILES` 里的凭证）永不上传**。
   - 用户可显式开启「加密同步 API 密钥」，输入个人同步口令，本地通过 Web Crypto API（PBKDF2-SHA256 + AES-256-GCM）加密后写入独立的云端密钥信封 `sync/secrets.enc.json`；密钥与正文完全解耦。
4. **可插拔的云端后端**：
   - 定义极简的 `CloudBackend` 契约，零 `node:` 硬依赖，DSH 与 CLI 复用。
   - **M1 + M2** 先用 **Cloudflare R2 私有桶**跑通全部快照与增量同步核心；
   - **M3** 再接入 **Google Drive**（`drive.file`）作为第二个后端；未来可平滑扩展 WebDAV / S3 / OSS。

### 2.2 非目标（Non-Goals）

- **不做多人协作或实时编辑（CRDT / Operational Transform）**，不做段落级三方 diff 合并界面。
- **不做编辑时后台自动轮询 / 文件变更实时静默推送**（后续如需自动防抖同步可在此引擎上叠加）。
- **不把云端同步桶用作公众号外链图床**：图床仍走 `src/image-host.js`（公网 R2 / Cloudinary），同步桶必须是私有空间。
- **不在本次改造中迁移本地图片目录结构**（如把 `covers/`、`inline-images/` 改为按 `articleId` 子目录存放）；方案 A 的 `blobs/<sha256>` 内容寻址天然兼容任意深度的未来本地目录调整。

### 2.3 反目标（Anti-Goals）

以下情况即使技术上跑通也视为设计失败：
1. **静默丢稿或静默覆盖**：双端离线改了同一文件、或一端删另一端改、或网络同步期间用户又编辑了新内容，同步后绝不能静默覆盖丢失本地修改。
2. **忘口令锁死正文**：开启加密同步密钥后，用户忘记同步口令导致无法同步或恢复稿件正文。
3. **泄露密钥或私密草稿**：未开启密钥加密时把明文 API Key 传到云端，或因 `settings.json` 解析失败把原始内容误传到云端。
4. **恢复操作破坏本机同步连接**：在 DSH 或 CLI 任意一处恢复 `.zip` 快照后，丢失本机 `.sync-config.json` 或 `.sync-state.json`。
5. **破坏运行中任务**：在 AI 写稿/生图任务运行期间强制写入工作区导致文件损坏。

---

## 3. 约束条件（Constraints）

1. **运行环境**：核心同步、合并、加密、R2 SigV4 签名、稿件冲突复制与后端抽象必须零 `node:` 依赖，使用标准 Web API（`fetch`、`globalThis.crypto.subtle`、`TextEncoder`、现有 `src/zip.js`），兼容 Node 20+ 与现代浏览器。
2. **Host-local 隔离与跨恢复保留**：
   - 本地同步连接配置 `.sync-config.json`、本地同步状态 `.sync-state.json`、本地同步恢复日志 `.sync-journal.json`、本地 Base 内容快照目录 `.sync-base/`（保存上次同步成功的 4 个共享 JSON，供字段级三方归并）以及临时暂存目录 `.sync-staging/` 全部归入 `isHostLocal`，正则修正为（保留原有嵌套 `/.DS_Store` 判断）：
     ```js
     const isHostLocal = rel => /^\.(?:jobs|restore-[^/]*|sync-[^/]*|DS_Store)(?:\/|$)/.test(rel) || rel.endsWith('/.DS_Store')
     ```
   - **磁盘端**：`src/backup-disk.js` 的 `keepInPlace` 同步扩展为 `/^\.(?:jobs|restore-|sync-)/`（并保留 `.lock` 文件）。
   - **恢复保留**：`src/backup-disk.js` 的 `replaceTree(from, to, { keep } = {})` 支持保留回调（删除集合排除 `keep(rel)` 命中的路径），由 `src/backup.js` 统一传入 `isHostLocal`，确保整体恢复后 `.sync-config.json`、`.sync-state.json` 等宿主机本地文件完整保留（需配专门单测验证）。
3. **安全与锁（彻底解决锁自等待死锁与同页并发竞态）**：
   - 同步与快照操作在加锁前**及获得独占锁后**均必须检查 `isBusy()`（有后台生成任务时拒绝执行并返回 `409`）；
   - **显式事务写入句柄 `txVfs`（必须，禁止全局计数绕锁）**：
     - 公开 `writeFile` / `mkdir` / `rename` / `unlink` / `rm` 在锁持有期间必须被阻塞在临界区外；若用全局计数直接放行，当独占锁内 `await` 远端 CAS 请求时，**同页面/同上下文的普通用户编辑也会看到计数 > 0 而混进临界区**。
     - 正确做法：`withLock('workspace-write', fn)`（`src/backup-disk.js` 的磁盘 VFS 与 `test/helpers/host-compat/vfs.js` 的内存测试夹具保持对称）在拿到独占锁后，把**绑定本次锁所有权的内部写入句柄 `txVfs`** 作为参数传给 `fn(txVfs)`。同步临界区内的所有读写删改仅通过 `txVfs` 执行（绕过锁门控，不死锁），而外部所有公开 `vfs.*` 调用仍被严格阻塞到独占锁释放后执行。
     - **必测用例**：在 `withLock('workspace-write', async txVfs => { ... })` 内 `await` 模拟网络延迟期间，同上下文并发调用普通 `vfs.writeFile` 必须被阻塞，不能混入临界区；同时 `txVfs.writeFile` 正常完成不死锁。
4. **容量与传输上限（按内存现实收敛）**：
   - 单个文件（同步 blob）上限沿用 `BACKUP_LIMITS.maxFileBytes`（64 MB），工作区总文件数 ≤ 20,000；**增量同步不把工作区全量装入 JS 堆**（扫描只存哈希、上传按文件有限并发读取、下载逐文件落盘/落 IndexedDB 临时暂存区 `.sync-staging/`），总工作区大小不受单包内存限制。
   - 阶段一云端整包 `.zip` 快照：由于现有 `exportWorkspaceBackup()` / `src/zip.js` 会在内存中同时持有输入文件与完整 ZIP 输出，`putMultipart` 仅解决网络分片超时而不降低 ZIP 组装峰值内存。因此 M1 诚实设定整包云端快照上限为：**DSH 端 512 MB**（超出上限时引导用户使用阶段二文件级增量同步；未来如需更大整包快照再单独立项做流式 ZIP）。
5. **Google Drive 授权范围**：仅申请非受限 scope `drive.file`，不申请受限 scope。

---

## 4. 方案对比与决策（Approaches）

| 方案 | 核心机制 | 权衡 | 结论 |
| :--- | :--- | :--- | :--- |
| **方案 A（已选定）**：内容寻址扁平对象 + 4 个共享 JSON 三方语义归并 + 独立快照区 | 云端统一 3 个固定前缀：`snapshots/`、`blobs/<sha256>`、`sync/`；通过 `manifest.json` + 绑定后端身份的 `.sync-state.json` 做三方合并；密钥走独立 `sync/secrets.enc.json` | 需维护三方合并、JSON 语义归并、冲突复制与轻量 GC；但 R2 与 Google Drive 语义 100% 一致，大图零重复上传，密钥与正文解耦 | **采纳** |
| **方案 B**：按真实路径直映同步 + `manifest.json` | 云端一比一映射 `workspace/articles/...` 路径 | 控制台直观、无需 GC；但 Google Drive 基于 `fileId` 管理树形目录，深层路径同步需维护目录树缓存且并发易建同名目录 | 放弃 |
| **方案 C**：纯云端整包快照（无文件级增量） | 只上传/下载 PR #30 的 `.zip` | 实现极简；但无法满足文件级增量同步，图库大时每次改字都要搬运整包 | 放弃 |

---

## 5. 详细设计

### 5.1 可插拔后端契约：`CloudBackend`

新增 `src/cloud-backend.js`，所有云端存储后端实现统一接口（基于 `Uint8Array` 与标准 `fetch`）：

```ts
interface CloudObjectMeta {
  key: string
  size: number
  etag?: string
  updatedAt?: string
  metadata?: Record<string, string>
}

interface CloudBackend {
  readonly kind: 'r2' | 'gdrive'
  /** 非敏感的云端空间唯一标识，用于绑定本地 Base（切换桶/前缀/账号时强制失效旧 Base） */
  readonly identity: string
  test(): Promise<{ ok: true; detail?: string }>
  list(prefix: string): Promise<CloudObjectMeta[]>
  get(key: string): Promise<{ bytes: Uint8Array; etag?: string; metadata?: Record<string, string> } | null>
  put(
    key: string,
    bytes: Uint8Array,
    opts?: {
      contentType?: string
      ifMatch?: string       // 乐观锁：更新 manifest / index / secrets 时必传
      ifNoneMatch?: '*'      // 仅不存在时创建（首次初始化 manifest）
      metadata?: Record<string, string>
    }
  ): Promise<{ etag?: string }>
  /** 大对象（如整包 .zip 快照）分片上传：R2 走 S3 Multipart (8MB/片)，Drive 走 Resumable Upload (8MB/片) */
  putMultipart?(
    key: string,
    bytes: Uint8Array,
    opts?: { contentType?: string; partSize?: number; onProgress?: (sent: number, total: number) => void }
  ): Promise<{ etag?: string }>
  delete(key: string): Promise<void>
}
```

- 统一错误语义：
  - `401 / 403` → `CLOUD_AUTH_ERROR`
  - `404` → `get()` 返回 `null`，不抛错
  - `412`（Precondition Failed）→ `CLOUD_CONFLICT_ERROR`
  - 网络超时/离线 → `CLOUD_NETWORK_ERROR`

#### 后端 1：Cloudflare R2 私有桶（`src/cloud-r2.js`，M1）

- **配置项**（独立保存在 `.sync-config.json`，`isHostLocal`，与 `settings.json` 完全隔离）：
  - `backendKind`: `'r2' | 'gdrive' | null`、`encryptSecrets`: `boolean`；
  - `r2`: `{ accountId, accessKeyId, secretAccessKey, bucket, prefix }`（`prefix` 默认 `dsh-xiaoyue-write-flow-sync`）。
  - `identity` = `r2:${accountId}:${bucket}:${prefix}`。
- **私有桶防呆与诚实提示**：
  - 界面支持「复用图床 R2 的 Account ID / Key」快捷填充，但默认拦截与图床 `settings.r2.bucket` 同名的 Bucket。
  - **明确风险提示**：由于客户端无法通过 S3 API 自动验证目标 R2 Bucket 是否绑定了自定义公网域名或开启了 `r2.dev` 公开访问，首次保存 R2 同步配置时必须展示明确的风险提示，由用户勾选确认「我已确认该 Bucket 为私有且未开启公网访问」。
- **实现细节**：
  - 使用 `globalThis.crypto.subtle` 实现 AWS SigV4（`GET`、`PUT`、`DELETE`、`ListObjectsV2` 及 S3 Multipart Upload：`CreateMultipartUpload` / `UploadPart` / `CompleteMultipartUpload` / `AbortMultipartUpload`），零 `node:crypto` 依赖。
  - 并发读写 `blobs/` 时控制并发度 ≤ 4，单次普通请求超时 30s；`putMultipart` 单片 8 MB、每片超时 60s。

#### 后端 2：Google Drive（`src/cloud-gdrive.js`，M3）

- **Scope**：仅申请非敏感权限 `https://www.googleapis.com/auth/drive.file`（不需要 CASA 安全审计；公开发布仅需免费的基础品牌验证）。
- **OAuth 归属（路线 A + 可选自定义）**：
  - 默认内置由项目维护者在同一个 GCP 项目下创建的官方 OAuth Client（Desktop Client），用户点「连接 Google Drive」一键授权。
  - 在折叠的高级选项中保留可选的「自定义 OAuth Client ID」。
- **扁平映射与身份**：
  - 在根目录 `Xiaoyue Write Flow Sync/` 下仅创建 3 个固定子目录：`snapshots/`、`blobs/`、`sync/`。
  - `identity` = `gdrive:${accountSub}:${rootFolderId}`（通过 Drive `about.get` 获取用户稳定标识 + 根目录 `fileId`）。
- **认证与上传**：
  - DSH 桌面端：OAuth 2.0 Authorization Code + PKCE + 本地回环回调（`http://127.0.0.1:<ephemeral_port>`），Refresh Token 存入 `.sync-config.json`。
  - `putMultipart` 走 Google Drive Resumable Upload（单片 8 MB）。
  - 乐观锁：更新 `sync/manifest.json` 等索引时校验 `headRevisionId` / `appProperties.revision`，不匹配时返回 `CLOUD_CONFLICT_ERROR`。

---

### 5.2 云端对象布局

所有路径均位于后端 `prefix` 之下：

```text
<prefix>/
├── snapshots/
│   ├── index.json                              # 快照索引（免下载 zip 预览摘要）
│   └── 20261211-103000-dsh-devA.zip            # 复用 src/backup.js 产出的标准 .zip
├── blobs/
│   └── <sha256-hex>                            # 不可变内容寻址文件实体（图片/JSON/MD）
└── sync/
    ├── manifest.json                           # 增量同步总清单（乐观锁保护）
    └── secrets.enc.json                        # 可选：端到端加密的 API 密钥信封
```

---

### 5.3 阶段一：云端整包快照（`src/cloud-snapshots.js`）

- **创建快照（含一致性检查）**：
  1. 锁外先校验 `isBusy()`，再进入 `vfs.withLock('workspace-write', async txVfs => { ... })` **获得锁后再次校验 `isBusy()`**（防止检查完成到加锁前有 AI 任务启动），在独占锁保护下调用导出，确保不会导出写到一半的混合状态。
  2. 校验工作区总大小在云端快照内存安全上限内（DSH 端 ≤ 512 MB）。
  3. 调用 `exportWorkspaceBackup({ vfs: txVfs, includeSecrets: false, version, host })` 生成不含密钥的 `.zip`。
  4. 超过 8 MB 自动调用 `backend.putMultipart`（否则 `backend.put`）上传到 `snapshots/<timestamp>-<host>-<deviceShortId>.zip`。
  5. 乐观锁更新 `snapshots/index.json`，记录 `{ id, key, exportedAt, host, deviceName, appVersion, fileCount, bytes }`。
  6. **自动轮转**：默认保留最近 `10` 份快照，超出上限自动删除最旧 `.zip` 并更新索引。
- **浏览与恢复快照**：
  1. 列表直接读 `snapshots/index.json`（秒开）。
  2. 点击恢复时下载对应 `.zip`，先走 `inspectWorkspaceBackup` 展示摘要弹窗让用户二次确认，再调用 `restoreWorkspaceBackup({ allowSecrets: false })` 替换工作区（保留 `.sync-config.json` / `.sync-state.json` 等 host-local 文件）。
  3. **恢复后与云端增量同步的衔接（M1 仅本地恢复，M2 解锁云端发布）**：
     - **M1 阶段**：快照恢复仅作用于本机工作区（不依赖增量同步引擎）。
     - **M2 阶段解锁**：当启用增量同步后，恢复确认弹窗新增勾选框（**默认勾选**）：**「同时将此快照发布为云端最新状态」**。
       - **勾选时**：本地恢复完成后，立即以恢复后的工作区发布新 `revision` 的 `sync/manifest.json`（上传缺失 blob，清理已恢复路径对应的旧 `tombstones`，同时把当前快照之外的旧云端路径写入新 `tombstones`），并更新本机 `.sync-state.json`，确保其他设备同步时一致回滚到该快照。
       - **不勾选时**：仅本地恢复并清空 `.sync-state.json` 的 `baseRevision`、`baseFiles`、密钥基线（`lastSecretsGenerationId` / `lastSecretsRevision` / `lastSecretsFieldHashes`）以及 `.sync-base/` 目录；下次点同步时触发「首次连接策略弹窗」，由用户明确选择如何处理本机与云端差异。

---

### 5.4 阶段二：文件级增量同步引擎（`src/cloud-sync.js`）

#### 5.4.1 清单与本地状态结构

**云端 `sync/manifest.json`**：
```json
{
  "format": "dsh-xiaoyue-write-flow-sync",
  "schemaVersion": 1,
  "revision": 42,
  "updatedAt": "2026-12-11T10:20:00.000Z",
  "updatedBy": { "deviceId": "dev_9f2a", "deviceName": "MacBook Pro", "host": "dsh" },
  "files": {
    "articles/art_01/article.json": { "sha256": "...", "size": 12480 },
    "images/0db19682-....png": { "sha256": "...", "size": 482100 }
  },
  "tombstones": {
    "articles/art_old/article.json": { "deletedAt": "2026-12-10T08:00:00.000Z", "revision": 39 }
  }
}
```

- `tombstones` 保留 90 天后随新提交自动裁剪。
- **`settings.json` 失败关闭（Fail-Closed）**：本地扫描读取 `settings.json` 时，必须成功解析为合法 JSON 对象并通过 `stripSecrets()` 后再序列化计算哈希；若 `settings.json` 损坏或无法解析，**必须立即中止本次同步并报错**，绝不上传原始字节。下载应用到本地时强制经 `keepLocalSecrets()` 合并。

**本机 `.sync-state.json`**（`isHostLocal`，永不同步）：
```json
{
  "deviceId": "dev_9f2a",
  "deviceName": "MacBook Pro",
  "backendKind": "r2",
  "backendIdentity": "r2:acc123:my-private-bucket:dsh-xiaoyue-write-flow-sync",
  "baseRevision": 41,
  "baseFiles": { "...": { "sha256": "...", "size": 12480 } },
  "lastSyncedAt": "2026-12-11T09:50:00.000Z",
  "lastSecretsGenerationId": "gen_8b1c...",
  "lastSecretsRevision": 3,
  "lastSecretsFieldHashes": { "zhuque.key": "<sha256>" }
}
```

- **后端身份绑定校验**：每次检查或同步开始时比对 `backend.identity === syncState.backendIdentity`。只要用户切换了 R2 桶/前缀/账号或切换了 Google 账号/根目录，**立即清空 `baseRevision`、`baseFiles`、密钥基线（`lastSecretsGenerationId` / `lastSecretsRevision` / `lastSecretsFieldHashes`）以及 `.sync-base/` 目录**，强制走「首次连接策略」，绝不拿旧云端的 Base 去对比新云端。
- **Base 内容快照（`.sync-base/`）**：由于 `baseFiles` 仅存哈希且云端历史 blob 可能已被 GC，每次同步完成后在 `.sync-base/` 中持久化保存当次同步成功的 4 个共享 JSON（`index.json`、`images/index.json`、`prep.json`、`insights.json`），作为下次字段级三方归并的可靠 Base 输入。

#### 5.4.2 远端 Manifest 安全校验（下载与应用前强制执行）

从云端读取任何 `manifest.json` 后，在下载 blob 或写入本地前必须全部通过以下校验，任一失败即中止同步：
1. **结构校验**：`format === 'dsh-xiaoyue-write-flow-sync'`、`schemaVersion === 1`、`revision` 为正整数。
2. **路径规范化与防穿越**：对 `files` 与 `tombstones` 中的每个路径做严格校验——必须为规范相对路径，拒绝以 `/` 开头、含 `\`、含空段（`//`）、含 `.` 或 `..`、含控制字符。
3. **黑名单拦截**：拒绝任何命中 `isHostLocal(rel)`（含 `.sync-*`、`.jobs`）、`isSidecar(rel)` 或 `SECRET_FILES` 的路径进入本地写入流程。
4. **配额与哈希校验**：每条 `sha256` 必须为 64 位小写 hex；单文件 `size ≤ 64 MB`；总文件数 `≤ 20,000`；总字节数 `≤ BACKUP_LIMITS.maxTotalBytes`。每个下载的 blob 字节流必须重新计算 SHA-256 并与 manifest 声明值严格一致。

#### 5.4.3 实体级归并与完整三方比对矩阵（绝不产生半残实体、绝不静默丢稿）

**第一层：多文件复合实体级归并（优先于单文件判断）**
工作区中的稿件、图库素材和备稿纸条均为多文件实体，不能按孤立路径分别执行“删除 vs 复活”（否则会出现删掉 `article.json` 却复活 `history.json`，或留着 `images/index.json` 条目却删掉图片文件的问题）。合并引擎先识别并整体判定以下 3 类复合实体：

1. **稿件实体（按 `articleId` 聚合）**：包含 `articles/<id>/article.json`、`history.json`、`xhs-runs.json` 及其引用的 `covers/<id>.<ext>` 和 `inline-images/<id>.png`。
   - **一端删除整篇稿件 vs 另一端修改该实体内任意文件**（哪怕只改了 `history.json` 或封面）：判定为实体级「删除 vs 修改」，**完整保留修改侧的整套稿件与引用资源文件**，清除远端对应 tombstones。
   - **双端均修改该稿件实体内任意文件**：视为稿件实体冲突，保留远端完整实体，本机完整实体走 5.4.5 的独立稿件复制语义另存为冲突副本。
2. **图库实体（按 `assetId` 聚合）**：包含 `images/index.json` 中的 `asset` 条目 + 图片文件 `images/<assetId>.<format>`。
   - **一端删除图库素材 vs 另一端修改其元数据（标注/绑定/标题等）**：判定为实体级「删除 vs 修改」，**同时保留修改侧的索引条目与对应图片文件**。
   - **双端均修改同一 `asset` 且需生成冲突副本**：必须同时复制出新 UUID 的 `images/<newId>.<format>` 图片文件（详见 5.4.5）。
3. **备稿实体（`prep.json` + `prep-assets/`）**：合并完 `prep.json` 的 `bags` / `notes` 后，凡是仍被任意条目引用的 `prep-assets/<uuid>.<ext>` 强制保持存活，禁止被另一端的删除操作移除。

**第二层：独立文件三方比对矩阵**
对不属于上述复合实体的独立路径，记 `B` = 本机 Base、`L` = 当前本地、`R` = 当前远端（值为 `sha256` 或 `∅` 表示不存在）：

| 场景 | B | L | R | 决策 |
| :--- | :---: | :---: | :---: | :--- |
| 均无变化 | h | h | h | 跳过 |
| 仅本地新增/修改 | ∅ / h | h1 | ∅ / h | **Push**：上传 h1，更新远端 |
| 仅远端新增/修改 | ∅ / h | ∅ / h | h2 | **Pull**：下载 h2 写入本地 |
| 仅本地删除（远端未改） | h | ∅ | h | **Push Delete**：从远端移除并写 tombstone |
| 仅远端删除（本地未改） | h | h | ∅ | **Pull Delete**：删除本地文件 |
| 双端均删除 | h | ∅ | ∅ | 无冲突，同步 tombstone |
| 双端改成完全相同内容 | ∅ / h | h1 | h1 | 无冲突，直接对齐 |
| **本地修改 vs 远端删除** | h | h1 | ∅ | **保留修改侧（复活）**：Push h1 并清除远端 tombstone |
| **本地删除 vs 远端修改** | h | ∅ | h2 | **保留修改侧**：Pull h2 重新写入本地 |
| **双端不同修改 / 双端不同新增** | ∅ / h | h1 | h2 | **真冲突**：按 5.4.5 保留冲突副本 |

**核心不变量**：只有“一端删除、另一端与 Base 完全一致（未修改）”才允许直接执行删除；所有“修改 vs 删除”和“双端不同修改”均按实体完整性保留修改内容。

#### 5.4.4 同步主流程、防竞态复核与崩溃恢复协议

**阶段 0：崩溃恢复检查（`.sync-journal.json`，覆盖 Pull-only / Push 与防覆盖新编辑）**
远端对象存储与本地 VFS 分属两个故障域，无法构成单一分布式原子事务，因此采用**持久化同步日志 + 冲突感知的幂等恢复**：
- **触发时机**：应用启动加载后即检测是否存在 `.sync-journal.json`；若存在，顶栏优先展示「检测到上次同步中断，点击完成恢复」提示（且在下次手动同步前强制先完成恢复）。
- **日志内容**：`.sync-journal.json` 在进入远端提交/本地应用前写入：
  ```json
  {
    "backendIdentity": "r2:acc123:my-private-bucket:dsh-xiaoyue-write-flow-sync",
    "remoteCommit": false,
    "targetRevision": 42,
    "targetManifestHash": "<sha256-of-canonical-target-manifest>",
    "targetRemoteEtag": "...",
    "targetManifest": { "...": "..." },
    "preApplyLocalHashes": { "...": "..." },
    "stage": "committing"
  }
  ```
- **恢复分支（按严格优先级顺序判定，无重叠，覆盖 Pull-only 与 Push）**：
  1. **后端身份校验**：若 `journal.backendIdentity !== backend.identity`，**禁止重放旧 journal**——清理旧 journal 并强制按新后端的「首次连接策略」处理。
  2. **查询远端当前 `manifest.json`（记为 `R_now`，计算规范哈希 `R_now_hash`）**：
     - **分支 A：Pull-only（`remoteCommit === false`）或远端精确命中目标状态（`R_now_hash === targetManifestHash`）**：
       - 重扫当前本地工作区 `L_now`（只存哈希），逐路径与 `preApplyLocalHashes` 和 `targetManifest` 比对：
         - `L_now[p] === targetManifest[p]`：崩溃前已写完，跳过；
         - `L_now[p] === preApplyLocalHashes[p]`：崩溃后未被用户改过，安全补写 `targetManifest[p]`；
         - **`L_now[p]` 与两者均不同（崩溃后用户产生了新编辑！）**：**绝不覆盖**！保留用户的新编辑。
       - **同步重建 `.sync-base/`**：在确立 `targetManifest` 为本机 Base 时，必须从已校验的 `.sync-staging/` 暂存内容或远端目标 blob 同步重建 `.sync-base/` 中的 4 个共享 JSON；只有 `.sync-base/`、`.sync-state.json`（`baseRevision = targetRevision`）和本地目标状态全部一致落盘后，才能删除 journal；
       - 若存在崩溃后的新编辑，或检测到 `R_now.revision > targetRevision`（Pull-only 崩溃期间远端已前进），立即以新 `Base` 对最新远端 `R_now` 自动执行一轮标准三方同步收敛。
     - **分支 B：Push 场景下远端已前进（`remoteCommit === true && R_now.revision > targetRevision`）**（必须排在“未提交”判断之前，避免条件重叠）：
       - 此时无法仅凭版本号区分“本次提交已被更高版本覆盖”还是“本次提交曾被 412 拒绝后另一设备推进了版本”。为绝不丢稿：**不盲目覆盖本地**，清理 journal，保留旧 `.sync-state.json` 的 `Base` 及其对应的旧 `.sync-base/` 以及当前本机全部内容（含崩溃后的新编辑），直接对最新远端 `R_now` 执行标准三方同步——若本次修改已存在于 `R_now`，`L == R` 自动对齐，绝不重复创建冲突副本。
     - **分支 C：Push 场景下远端未提交成功（`remoteCommit === true && (R_now.revision < targetRevision || (R_now.revision === targetRevision && R_now_hash !== targetManifestHash))`）**：
       - 确认本次远端提交未生效，清理 journal，保留旧 `.sync-state.json` 与对应的旧 `.sync-base/`，按正常流程重新同步。

**首次连接 / 无基线处理（`baseRevision == null` 且云端已有 `manifest.json`）**：
弹窗提供三选一，不直接盲目合并：
1. **拉取云端覆盖本机（默认推荐）**：适用于新设备 / 新安装插件（自带示例稿件），完整拉取远端并建立 Base。
2. **合并两边数据**：以 `Base = ∅` 按 5.4.3 与 5.4.5 合并（若本地存在位于远端 `tombstones` 中的路径，按“本机显式保留优先”复活并清除对应 tombstone）。
3. **用本机覆盖云端**：以本机工作区发布新 `revision` 的 `manifest.json`，将仅存于远端的路径写入 `tombstones`。

**常规双向增量同步（无全量内存缓存 + 防扫描→写入竞态）**：
1. **锁外准备（流式按文件处理，不把全量工作区装入 JS 堆）**：
   - 检查 `isBusy()`；若为 true 返回 `409`。
   - 拉取远端 `sync/manifest.json`（含 `remoteEtag`）并通过 5.4.2 安全校验。
   - **轻量扫描本地工作区**：逐文件读取计算 `sha256` 后立即释放字节，内存中仅保留 **`scanSnapshot`**（`path → { sha256, size }`，含 `settings.json` Fail-Closed 脱敏后的哈希）。
   - **执行 5.4.3 实体级 + 路径级三方合并计划（纯规划，绝不写入正式工作区）**：仅按需读取 `.sync-base/` 与本地/远端参与归并的 JSON，生成合并计划；涉及稿件/图库/普通文件冲突副本时，仅将副本文件预写入 `.sync-staging/conflicts/`（绝不直接写正式 `/workspace`），待临界区复核通过后由 `txVfs` 统一落盘。
   - **锁外分文件传输 Blobs（有限并发 ≤ 4）**：
     - **上传**：对需要 Push 的新 `sha256`（仅跳过已存在于当前 `remoteManifest.files` 中的活跃引用），逐文件按需读取并 `PUT blobs/<sha256>` 后立即释放内存。
     - **下载**：对需要 Pull 的 `sha256`，先检查本地临时暂存区 `.sync-staging/blobs/<sha256>`（`isHostLocal`，落盘在工作区磁盘目录）是否已存在且哈希有效（支持重试复用）；未命中则下载并校验 `sha256` 后直接写入 `.sync-staging/blobs/<sha256>`，不长期驻留 JS 堆。若遇到远端 `404`，中止同步并抛出 `MISSING_REMOTE_BLOB` 提示。
2. **短临界区提交与应用（`vfs.withLock('workspace-write', async txVfs => { ... })`）**：
   - **获得锁后再次校验 `isBusy()`**；
   - **本地哈希复核（防扫描到写入竞态）**：通过 `txVfs` 快速重扫本机工作区哈希，与第 1 步的 `scanSnapshot` 逐文件比对：
     - 若发现用户在网络传输期间有任意新增/修改/删除，立即释放锁（保留 `.sync-staging/blobs/` 中已校验的暂存文件供复用），基于最新本地状态重新计算合并计划并重跑（最多重试 3 轮；仍持续变化则返回 `409` 提示稍后再试）。
     - 由此保证：冲突副本与合并产物**永远基于复核通过的最新本地内容**，且 `.sync-state.json` 的 Base 与真实本地状态严格一致。
   - 通过 `txVfs` 写入 `.sync-journal.json`（`stage: remoteCommit ? 'committing' : 'applying_local'`，含 `backendIdentity`、`remoteCommit`、`targetRevision`、`targetManifestHash`、`preApplyLocalHashes: scanSnapshot`）。
   - 若 `remoteCommit === true`，带 `ifMatch: remoteEtag` 提交新 `sync/manifest.json`（仅 1 次几 KB 的轻量网络请求；此时同页其他普通 `vfs.*` 写入均被锁阻挡在临界区外）。若返回 `412`（远端并发更新），清理 journal、释放锁并重跑整个流程（最多 3 次）。
   - 远端提交成功后，通过 `txVfs` 更新 `.sync-journal.json`（`stage: 'applying_local'`）。
   - 通过 `txVfs` 从 `.sync-staging/blobs/<sha256>` 逐文件应用所有 Pull 写入、执行删除与冲突副本落盘，更新 `.sync-state.json`，删除 `.sync-journal.json` 并清理 `.sync-staging/`，最后释放锁并触发 `vfs.notifyChange({ synced: true })`。

#### 5.4.5 冲突处理与 4 个共享 JSON 的真实 Schema 归并（`src/cloud-merge.js`）

全部基于 **Local / Base / Remote 三方比对**，不依赖不可靠的设备本地时钟 `updatedAt`：

1. **4 个全局共享 JSON —— 按真实 Schema 语义归并**：
   - **`index.json`**（真实结构 `{ format: 2, order: string[], currentId, deleting?, ...top }`，见 `src/store.js`）：
     - 忽略并清理 `deleting` 临时墓碑；
     - `currentId` 始终保留本机值（若指向已删稿件，则回退为合并后 `order[0] ?? null`）；
     - `order` 从**合并后的有效稿件 ID 集合**确定性重建：以远端 `order` 为基准，保留仍存在的 ID，将仅本机新增的稿件 ID 及新生成的冲突副本 ID 按本机原相对顺序插入，剔除已确认删除的 ID；
     - 其余顶层字段做 Base 三方比对（单边改取改侧，双边不同修改取远端）。
   - **`images/index.json`**（真实结构 `{ v: 1, assets: [{ id, format, width, height, bytes, origin, title, prompt, provider, model, parentRef, chainKey, annotations, baseAssetId, bindings, createdAt }] }`，无 `updatedAt`）：
     - 按 `asset.id` 结合 5.4.3 图库实体规则与 Base 做三方比对：单边新增保留；单边删除且另一端未改则同时删条目和图片文件；一端删另一端改则同时保留条目和图片文件。
     - 双端均修改同一 `asset`：逐字段与 Base 做三方比对；其中 `bindings` 按绑定目标做三方集合归并（新增取并集，单边移除生效）；若同一标量/复合字段（如 `annotations`、`title`）双端改成了不同值，则原 `asset` 采用远端版本，同时为本机修改版本**生成新 UUID 并复制对应的图片实体文件 `images/<newId>.<format>`**，正确设置新条目的 `id`、`chainKey`（若为链首则设为 `asset:<newId>`，否则沿用链或按 `parentRef` 归属）、`parentRef`、`baseAssetId` 及 `（冲突副本）` 标题，确保图库可直接读取渲染。
   - **`prep.json`**（真实结构 `{ v: 1, bags: [...], notes: [...] }`）：
     - `bags` 按 `bag.id`、`notes` 按 `note.id` 与 Base 做逐条目、逐字段三方比对：单边改自动合入；一端删另一端改则保留修改侧；双端修改同一条目的同一字段为不同值时，保留远端条目，同时将本机版本复制为一条新 ID 的冲突副本（标题/正文前缀标注 `【冲突副本】`）。
   - **`insights.json`**（真实结构 `{ v: 1, tendency, growth, matches, hooks, details, experiments }`，`experiments` 无 `updatedAt`）：
     - `experiments` 按 `id` 与 Base 做三方比对；同 `id` 双端不同修改时，保留远端并把本机版本复制为新 `id` 的实验条目。
     - `matches`、`hooks` 按 key 做三方比对（单边改生效）；若双端对同一 key 改了不同值，主文件采用远端值，并将本机完整 `insights.json` 持久化另存为 `insights.conflict-<deviceShortId>-<YYYYMMDD-HHmm>.json`（不只留在临时摘要里，确保本机值随时可找回）。
     - `details` 按 `detail.key` 区分导入指标与用户手工字段（`topic`、`articleKey`）：手工字段逐字段三方比对；若双端均导入了不同的整体复盘报表（`tendency` / `growth` / `details` 指标均变化），主文件采用远端最新导入结果，同样将本机版本持久化另存为 `insights.conflict-<deviceShortId>-<YYYYMMDD-HHmm>.json`。

2. **单篇稿件冲突（`articles/<id>/article.json` 等）—— 完整独立副本**：
   - 必须抽出一份**零 `node:` 依赖的 VFS 版稿件复制函数**（与 `src/duplicate-article.js` 共享纯函数重映射逻辑），严格执行完整复制语义：
     - 复制并生成新 UUID 的 `covers/` 封面与 `inline-images/` 正文插图资源；
     - 重映射 `article.id`、`block.id`、`coverRuns[].id` / `images[].id`、`cover.id`、`inlineDiagrams[].id` / `anchorId` / `insertedBlockId` / `assetId` / `history[].assetId`；
     - 清理状态与关联字段（`archivedAt`、`scheduledFor`、`publishedAt`、`publishMarkedAt`、`xhsRuns` 等）；
     - 标题追加 `（冲突副本 · <deviceName> <MM-DD HH:mm>）`，写入新 `articles/<newId>/` 并注册进合并后的 `index.json` `order`。
   - 原 `articles/<id>/` 采用远端版本，副本与原稿资源完全独立，后续编辑或删除互不影响。

3. **其他普通文件（自定义风格、参考图、二进制附件等）冲突**：
   - 同样严守「不静默覆盖」：原路径采用远端版本，**本机版本另存为同目录带后缀的冲突副本**（`<stem>.conflict-<deviceShortId>-<YYYYMMDD-HHmm><ext>`）并随本次同步一起 Push，同步结果摘要中明确列出所有冲突副本路径供用户核对。

#### 5.4.6 孤儿 Blob 垃圾回收（GC）与缺失对象兜底协议

单靠“重新引用时 PUT 刷新 `LastModified`”只能缩小窗口，无法从根本上消除「GC 先列出旧 blob → 另一设备 PUT 刷新 → GC 按旧列表删掉 → 另一设备提交 manifest」的 TOCTOU 竞争。因此采用**租约 + 二次校验 + 缺失自愈**两层机制：

1. **GC 租约与二次校验（尽量压缩竞争窗口）**：
   - 不在每次同步时立刻删旧 blob；提供手动「清理云端冗余缓存」按钮（及每累计 20 次同步后温和提示）。
   - 执行 GC 前通过 `If-None-Match: '*'` 抢占短租约 `sync/gc.lock.json`（TTL 5 分钟，过期可接管）；同步提交 `manifest.json` 前若检测到活跃 GC 租约则短等待或提示稍后重试。
   - GC 读取 `sync/manifest.json`（记 `rev1`）并列出 `blobs/` 中既未被引用、且 `LastModified` 早于 7 天前的候选对象；执行删除前再次校验 `sync/manifest.json` 的 `revision === rev1`（若已变则中止本轮 GC），删除完成后释放租约。
2. **兜底存在性恢复协议（已接受的剩余风险与测试要求）**：
   - 明确接受租约无法在无条件删除语义的对象存储上提供绝对互斥这一剩余风险；测试不得假设租约绝对互斥，必须显式覆盖**“同步检查无租约后 GC 才启动”的交错场景**以及以下修复路径：
   - 任意设备在 Pull 阶段若发现 `manifest.json` 引用了 `404` 的 `blobs/<sha256>`，不静默跳过也不破坏本地，而是报错 `MISSING_REMOTE_BLOB` 并列出缺失路径；
   - 提供「修复云端缺失对象」入口：在仍持有对应本地文件（SHA-256 匹配）的设备上点击，自动重新上传缺失的 `blobs/<sha256>` 即可恢复云端完整性（或从阶段一云端快照恢复）。

---

### 5.5 可选 API 密钥端到端加密同步（`src/cloud-secrets.js`）

- **默认关闭**：不开启或未设置同步口令时，绝不创建或读取 `sync/secrets.enc.json`。
- **开启与加密（Web Crypto 原生）**：
  1. 用户设置同步口令（≥ 8 位），口令仅驻留当前会话内存（绝不写入云端或普通配置文件）。
  2. 生成 16 字节随机 `salt` + 12 字节随机 `iv`，`PBKDF2`（SHA-256，`600,000` 次迭代）派生 256-bit AES-GCM 密钥。
  3. 载荷结构（含 `ENDPOINT_OF` 配对端点，显式 `null` 表达删除，**不依赖设备时钟**）：
     ```json
     {
       "v": 1,
       "settingsSecrets": {
         "zhuque.key": { "value": "...", "endpoints": { "zhuque.endpoint": "..." } },
         "mp.appSecret": { "value": null }
       },
       "secretFiles": {
         "chatgpt-sub-auth.json": { "base64": "..." }
       }
     }
     ```
     - **配对端点随 Key 同行**：复用 `src/backup.js` 的 `ENDPOINT_OF` 映射（`zhuque.endpoint`、`geminiBaseUrl`、`openaiBaseUrl`、`compatBaseUrl`、图床 `r2.accountId`/`accessKeyId`、`image.<id>.baseUrl`）。
     - **范围边界**：`.sync-config.json`（同步后端凭证）保持 `isHostLocal`，不进入密钥信封。
  4. **信封版本与 `generationId`（防重置版本倒退）**：
     ```json
     {
       "format": "dsh-xiaoyue-write-flow-secrets",
       "schemaVersion": 1,
       "generationId": "gen_8b1c9d...",
       "revision": 3,
       "updatedAt": "...",
       "kdf": { "name": "PBKDF2", "hash": "SHA-256", "iterations": 600000, "salt": "<base64>" },
       "cipher": { "name": "AES-GCM", "iv": "<base64>" },
       "ciphertext": "<base64>"
     }
     ```
     - 更新带 `If-Match` 乐观锁。
     - **忘记口令重置**：点击「重置云端加密密钥」时生成全新 `generationId`（`revision` 置为 1）并覆盖上传。其他设备检测到 `remote.generationId !== local.lastSecretsGenerationId` 或同 generation 下 `remote.revision > local.lastSecretsRevision`，即识别到更新并提示输入新口令，**彻底消除重置后的版本倒退问题，且全程不锁死稿件正文**。
  5. **无时钟依赖的三方密钥合并**：
     - `.sync-state.json` 仅保存上次同步时各密钥字段的 SHA-256 摘要（`lastSecretsFieldHashes`，不存明文）。
     - 解密后逐字段比对（Local hash vs Base hash vs Remote hash）：单边修改或显式清空（`value: null`）确定性生效；双边同时改了同一把 Key 的不同值时采用远端并在同步摘要中明确提示。

---

### 5.6 触发体验与 UI 交互

1. **打开应用时自动检查提示（轻量、非侵入）**：
   - 应用启动且已配置 `.sync-config.json` 时，后台发起一次只读请求 `GET sync/manifest.json`（以及可选的 `sync/secrets.enc.json` 头部检查），不下载 blob、不写入本地。
   - 满足以下任一条件即在顶栏/设置入口展示轻提示条：
     - `backendIdentity` 未变且 `remote.revision > local.baseRevision`；
     - `backendIdentity` 变更或 `baseRevision == null` 且云端已有数据；
     - 启用密钥同步时 `remoteSecrets.generationId !== local.lastSecretsGenerationId` 或 `remoteSecrets.revision > local.lastSecretsRevision`。
   - 离线或超时时静默降级，不弹红错打扰写作。
2. **设置 → 工作区备份与同步（扩展 `client/backup-card.jsx`）**：
   - 保留现有「本地导出 / 导入 `.zip`」区块；
   - 新增「云端同步与快照」区块：后端选择（未启用 / Cloudflare R2 私有桶 / Google Drive）、风险确认勾选框、上次同步状态与「立即同步」主按钮、端到端密钥加密开关与重置按钮、云端快照列表（含恢复与删除）以及「清理云端冗余缓存」。
3. **宿主路由**：
   - 在 `src/host.js` 新增 `/dsh-xiaoyue-write-flow/cloud/*` 端点（`config` / `status` / `check` / `sync` / `snapshots` / `snapshot/create` / `snapshot/restore` / `secrets/reset` / `gc`），底层调用同一份 `src/cloud-*.js` + `createDiskVfs`。

---

## 6. 里程碑划分

1. **M1：基础安全改造 + 可插拔后端契约 + R2 私有桶 + 阶段一（云端快照）**
   - 改造 `src/backup-disk.js`：`replaceTree` 支持 `keep` 保留 host-local；`withLock('workspace-write', fn)` 显式传入绑定锁所有权的 `txVfs`（普通公开 `vfs.*` 仍走锁门控）；修正 `isHostLocal` 正则与 `keepInPlace` 纳入 `.sync-*`；补齐“锁内等待网络期间同上下文普通写入被阻塞 + `txVfs` 写入不死锁”及“恢复保留 `.sync-config.json`”单测
   - 实现 `src/cloud-backend.js`、`src/cloud-r2.js`（Web Crypto SigV4 + Multipart Upload）、`src/cloud-snapshots.js`（含锁前后双次 `isBusy()` 检查、DSH 端 512 MB 上限）
   - 设置页 R2 私有桶配置（含风险确认）、连通性测试、云端快照创建/列表/**本机恢复**与 10 份轮转（M1 不依赖 M2 的增量同步引擎）
2. **M2：阶段二（文件级增量同步 + 实体级/真实 Schema 归并 + 独立稿件与图库冲突复制 + 密钥加密信封 + 启动检查提示）**
   - 抽出零 `node:` 依赖的 VFS 版 `duplicateArticleInVfs`（共享 `src/duplicate-article.js` 纯重映射逻辑）
   - 实现 `src/cloud-sync.js`（含流式分文件扫描、`.sync-staging/blobs/` 落盘暂存、`scanSnapshot` 锁内复核、覆盖 Pull-only/Push 的 `.sync-journal.json` 崩溃恢复、远端 manifest 安全校验、`backendIdentity` 绑定）、`src/cloud-merge.js`（稿件/图库/备稿实体级归并 + 4 个共享 JSON）、`src/cloud-secrets.js`（`generationId` + 哈希三方合并）
   - 在快照恢复弹窗解锁「同时将此快照发布为云端最新状态」勾选项；实现启动自动检查提示条、首次连接三选一弹窗、带租约与缺失恢复协议的孤儿 blob GC 与完整单测矩阵（含“检查无租约后 GC 才启动”的交错测试与 `MISSING_REMOTE_BLOB` 修复测试）
3. **M3：接入 Google Drive 后端**
   - 实现 `src/cloud-gdrive.js`（`drive.file` + 3 顶层固定目录 + Resumable Upload）
   - DSH 桌面端 OAuth 2.0 PKCE 回环授权

---

## 7. 留给实现阶段的决策（Left to the Builder）

以下细节由实现阶段按项目现有规范自行决定，无需再次确认：
- `src/cloud-*.js` 内部模块拆分粒度与辅助函数命名；
- 具体 CSS 样式细节、图标选型与同步进度条动效；
- `snapshots/index.json` 与 `manifest.json` 的精确字段缩进与内部错误码字符串；
- 单测中内存版 `MemoryCloudBackend` 的组织方式。

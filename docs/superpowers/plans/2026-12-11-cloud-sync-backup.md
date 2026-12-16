# 工作区云端备份与多设备增量同步实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在本地备份底座之上，分三个里程碑（M1 R2 云端快照 → M2 文件级增量同步与密钥端到端加密 → M3 Google Drive 后端）实现可插拔云端备份与多设备增量同步，严格保证绝不静默丢稿、不破坏本机连接、各设备均可安全恢复。

**Architecture:** 底层抽象零 `node:` 依赖的扁平对象契约 `CloudBackend`（`snapshots/`、`blobs/<sha256>`、`sync/`），先以 Web Crypto SigV4 实现 Cloudflare R2 私有桶，再接 Google Drive（`drive.file`）；同步层通过 VFS 显式独占事务句柄 `txVfs`、`.sync-staging/blobs/` 分文件暂存、实体级+真实 Schema 三方归并、持久化 `.sync-journal.json` 崩溃恢复与独立的 `sync/secrets.enc.json` 加密信封，让 DSH 与 CLI 共用同一套同步能力。

**Tech Stack:** ESM JavaScript (Node >= 20), Web Crypto API (`globalThis.crypto.subtle`), React 18, `node:test`, esbuild.

**Spec:** [2026-12-11-cloud-sync-backup-design.md](file:///Users/xiaoyue/workspace/practice/dsh-xiaoyue-write-flow/docs/superpowers/specs/2026-12-11-cloud-sync-backup-design.md)

## Global Constraints

- 核心模块（`src/cloud-*.js`、`src/article-duplicate-core.js`、`src/backup.js`）必须零 `node:` 依赖，仅使用标准 Web API（`fetch`、`globalThis.crypto.subtle`、`TextEncoder`/`TextDecoder`），兼容 Node 20+。
- 所有宿主机本地状态文件（`.sync-config.json`、`.sync-state.json`、`.sync-journal.json`、`.sync-base/`、`.sync-staging/`）归入 `isHostLocal`（正则 `/^\.(?:jobs|restore-[^/]*|sync-[^/]*|DS_Store)(?:\/|$)/` 及嵌套 `/.DS_Store`），整体恢复均保留它们。
- 独占临界区内所有 VFS 写入一律通过 `withLock('workspace-write', async txVfs => ...)` 传入的 `txVfs` 执行；公开 `vfs.*` 写入保持走锁门控，严禁使用全局计数绕锁。
- 单文件上限 `64 MB`，总文件数 `≤ 20,000`；云端整包快照上限 **DSH 端 512 MB**；增量同步禁止将全量工作区装入 JS 堆。
- `settings.json` 解析或脱敏失败时必须 Fail-Closed 中止同步；明文密钥永不进入 `blobs/` 或 `.zip`。
- 运行测试命令：`node --test <file>`（单文件）与 `npm test`（全套）；构建：`npm run build`。

## Review Focus

- **同页/同上下文锁竞争**：`withLock('workspace-write', async txVfs => ...)` 等待远端 CAS 网络响应期间，同页面发起普通 `vfs.writeFile` 必须被阻塞在锁外，绝不能混入临界区（覆盖于 Task 1）。
- **崩溃后新编辑防覆盖**：在 Pull-only 或 Push 的 `applying_local` 阶段中断后，用户重开应用修改了某文件再触发恢复，恢复流程必须保留该新编辑并转入三方同步，而不是被旧 `targetManifest` 覆盖（覆盖于 Task 8）。
- **多文件复合实体「删除 vs 修改」**：一端删除整篇稿件或图库素材、另一端只修改了 `history.json` 或 `images/index.json` 元数据时，必须完整保留修改侧整套实体文件，不能产生缺 `article.json` 或缺图片文件的半残实体（覆盖于 Task 7）。
- **大工作区暂存与重试复用**：首次拉取或重跑合并时，已下载并校验通过的 `.sync-staging/blobs/<sha256>` 必须按哈希复用且不长期驻留 JS 堆（覆盖于 Task 8）。
- **GC 与同步交错竞争**：在“同步检查无租约 → GC 随即启动并删掉旧 blob → 同步提交引用”的交错下，Pull 端必须报 `MISSING_REMOTE_BLOB` 并可通过持图设备一键补传自愈（覆盖于 Task 10）。

---

## File Structure

- **Modify**: `test/helpers/host-compat/vfs.js`（内存 VFS 夹具：`withLock` 传入绑定所有权的 `txVfs`；`replaceTree` 支持 `{ keep }` 回调）
- **Modify**: `src/backup-disk.js`（`keepInPlace` 纳入 `.sync-*`；`withLock` 对称传入 `txVfs`）
- **Modify**: `src/backup.js`（修正 `isHostLocal` 正则；导出 `isHostLocal`、`isSidecar`、`SECRET_FILES`、`ENDPOINT_OF`、`stripSecrets`、`keepLocalSecrets`、`secretPaths` 供同步与密钥模块复用；`restoreWorkspaceBackup` 向 `replaceTree` 传 `{ keep: isHostLocal }`）
- **Create**: `src/cloud-backend.js`（`CloudBackend` 统一错误码、`MemoryCloudBackend` 测试替身、后端工厂）
- **Create**: `src/cloud-config.js`（`.sync-config.json`、`.sync-state.json` 与 `.sync-base/` 读写、R2 私有桶校验、Base/密钥基线与 `.sync-base/` 重置）
- **Create**: `src/cloud-r2.js`（Web Crypto AWS SigV4：`test`/`list`/`get`/`put`/`putMultipart`/`delete`）
- **Create**: `src/cloud-snapshots.js`（阶段一：云端快照创建/列表/轮转/恢复，含锁前后双次 `isBusy()` 与端侧上限）
- **Create**: `src/article-duplicate-core.js`（零 `node:` 依赖的纯稿件重映射逻辑与 `duplicateArticleInVfs`）
- **Modify**: `src/duplicate-article.js`（复用 `src/article-duplicate-core.js`）
- **Create**: `src/cloud-manifest.js`（远端 manifest 路径规范化、黑名单、配额与哈希安全校验）
- **Create**: `src/cloud-merge.js`（稿件/图库/备稿实体级归并、4 个共享 JSON 真实 Schema 三方合并、普通文件与图库冲突副本生成）
- **Create**: `src/cloud-sync.js`（流式分文件扫描、`.sync-staging/blobs/` 暂存、锁内哈希复核、`.sync-journal.json` 崩溃恢复、首次连接三选一、启动检查）
- **Create**: `src/cloud-secrets.js`（PBKDF2 60万次 + AES-256-GCM 密钥信封、`ENDPOINT_OF` 打包、`generationId` 与哈希三方合并）
- **Create**: `src/cloud-gc.js`（`sync/gc.lock.json` 短租约、二次校验 7 天 GC、`MISSING_REMOTE_BLOB` 缺失对象补传修复）
- **Create**: `src/cloud-gdrive.js` & `src/cloud-gdrive-oauth.js`（M3 Google Drive `drive.file` 3 固定目录后端 + 桌面 OAuth）
- **Modify**: `src/host.js`、`client/backup-card.jsx`、`client/app.jsx`
- **Create**: `client/cloud-sync-card.jsx`（云端配置、同步状态、快照列表、密钥加密与恢复弹窗 UI）

---

## Milestone 1: 基础安全改造 + R2 私有桶 + 阶段一（云端快照）

### Task 1: VFS 独占事务句柄 `txVfs`、`replaceTree({ keep })` 与 `isHostLocal` 修正

**Files:**
- Modify: `test/helpers/host-compat/vfs.js`
- Modify: `src/backup-disk.js:9-35`
- Modify: `src/backup.js:28-38,220-227`
- Test: `test/vfs-lock-isolation.test.js`

**Interfaces:**
- Produces:
  - `vfs.withLock(key, async txVfs => result)`（内存 VFS 夹具与 `createDiskVfs` 均向回调传入 `txVfs`，临界区内读写删改经 `txVfs` 执行且绕过锁门控；公开 `vfs.*` 仍走门控）
  - `vfs.replaceTree(from, to, { keep } = {})`（`keep(rel)` 返回 `true` 的现有路径在替换时保留不删）
  - `src/backup.js` 导出 `isHostLocal`, `isSidecar`, `SECRET_FILES`, `ENDPOINT_OF`, `secretPaths`, `stripSecrets`, `keepLocalSecrets`

- [ ] **Step 1: Write the failing tests in `test/vfs-lock-isolation.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryIdbBackend, createVfs } from './helpers/host-compat/vfs.js'
import { exportWorkspaceBackup, isHostLocal, restoreWorkspaceBackup } from '../src/backup.js'

test('isHostLocal matches .DS_Store, nested .DS_Store, and .sync-* but not ..DS_Store', () => {
  assert.equal(isHostLocal('.DS_Store'), true)
  assert.equal(isHostLocal('articles/.DS_Store'), true)
  assert.equal(isHostLocal('.sync-config.json'), true)
  assert.equal(isHostLocal('.sync-staging/blobs/abc'), true)
  assert.equal(isHostLocal('..DS_Store'), false)
})

test('memory withLock passes txVfs without deadlock while blocking concurrent public writes', async () => {
  const vfs = createVfs({ channel: null, backend: createMemoryIdbBackend() })
  const events = []
  let releaseNet
  const netDelay = new Promise(r => { releaseNet = r })

  const lockTask = vfs.withLock('workspace-write', async txVfs => {
    await txVfs.writeFile('/workspace/.sync-journal.json', new TextEncoder().encode('{"stage":"committing"}'))
    events.push('tx-before-net')
    await netDelay
    await txVfs.writeFile('/workspace/a.txt', new TextEncoder().encode('from-sync'))
    events.push('tx-after-net')
  })

  await new Promise(r => setTimeout(r, 20))
  const publicWrite = vfs.writeFile('/workspace/a.txt', new TextEncoder().encode('from-user')).then(() => {
    events.push('public-write')
  })
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(events, ['tx-before-net']) // 同页普通写入必须被阻塞在临界区外

  releaseNet()
  await Promise.all([lockTask, publicWrite])
  assert.deepEqual(events, ['tx-before-net', 'tx-after-net', 'public-write'])
  assert.equal(new TextDecoder().decode(await vfs.readFile('/workspace/a.txt')), 'from-user')
})

test('restoreWorkspaceBackup preserves .sync-config.json and .sync-state.json', async () => {
  const vfs = createVfs({ channel: null, backend: createMemoryIdbBackend() })
  await vfs.writeFile('/workspace/index.json', new TextEncoder().encode('{"format":2,"order":[]}'))
  const { bytes } = await exportWorkspaceBackup({ vfs, host: 'dsh' })
  await vfs.writeFile('/workspace/.sync-config.json', new TextEncoder().encode('{"backendKind":"r2"}'))
  await vfs.writeFile('/workspace/.sync-state.json', new TextEncoder().encode('{"baseRevision":5}'))

  await restoreWorkspaceBackup(bytes, { vfs })
  assert.equal(new TextDecoder().decode(await vfs.readFile('/workspace/.sync-config.json')), '{"backendKind":"r2"}')
  assert.equal(new TextDecoder().decode(await vfs.readFile('/workspace/.sync-state.json')), '{"baseRevision":5}')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/vfs-lock-isolation.test.js`
Expected: FAIL (`isHostLocal` not exported / `txVfs` undefined / `.sync-config.json` deleted after restore).

- [ ] **Step 3: Implement `txVfs` & `replaceTree({ keep })` in `test/helpers/host-compat/vfs.js`, `src/backup-disk.js`, and `src/backup.js`**

1. `test/helpers/host-compat/vfs.js`: 抽出未包裹锁门控的内部操作对象 `rawVfs`（含 `readFile`/`writeFile`/`mkdir`/`rm`/`unlink`/`rename`/`listFiles`/`replaceTree`）；`withLock(key, fn)` 在获得 Web Lock 后调用 `fn(key === 'workspace-write' ? rawVfs : vfs)`；`replaceTree(from, to, { keep } = {})` 在构造 `del` 集合时过滤掉满足 `keep(path.slice(dst.length + 1))` 的条目。
2. `src/backup-disk.js`: `keepInPlace` 改为 `/^\.(?:jobs|restore-|sync-)/`（保留 `.lock`）；`withLock(_key, fn)` 调用 `fn(diskVfs)` 保持签名对称。
3. `src/backup.js`: 修正 `isHostLocal` 为 `/^\.(?:jobs|restore-[^/]*|sync-[^/]*|DS_Store)(?:\/|$)/`（保留 `|| rel.endsWith('/.DS_Store')`）；导出 `isHostLocal`、`isSidecar`、`SECRET_FILES`、`ENDPOINT_OF`、`secretPaths`、`stripSecrets`、`keepLocalSecrets`；`restoreWorkspaceBackup` 调用 `await vfs.replaceTree(staging, WS, { keep: isHostLocal })`。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/vfs-lock-isolation.test.js test/backup-cross-host.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/backup-disk.js src/backup.js test/vfs-lock-isolation.test.js
git commit -m "feat(vfs): add txVfs exclusive handle and preserve host-local files on restore"
```

---

### Task 2: 可插拔后端契约 `CloudBackend`、内存测试替身与 `.sync-config.json` / `.sync-state.json` 存储

**Files:**
- Create: `src/cloud-backend.js`
- Create: `src/cloud-config.js`
- Test: `test/cloud-config.test.js`

**Interfaces:**
- Consumes: `src/backup.js` (`isHostLocal`)
- Produces:
  - `src/cloud-backend.js`: `CloudError(code, message, status)`, `CLOUD_ERROR_CODES` (`CLOUD_AUTH_ERROR`, `CLOUD_CONFLICT_ERROR`, `CLOUD_NETWORK_ERROR`, `MISSING_REMOTE_BLOB`), `createMemoryBackend(identity)`
  - `src/cloud-config.js`: `SYNC_CONFIG_PATH = '/workspace/.sync-config.json'`, `SYNC_STATE_PATH = '/workspace/.sync-state.json'`, `SYNC_JOURNAL_PATH = '/workspace/.sync-journal.json'`, `SYNC_BASE_DIR = '/workspace/.sync-base'`, `readSyncConfig(vfs)`, `writeSyncConfig(vfs, config, { imageR2Bucket })`, `readSyncState(vfs)`, `writeSyncState(vfs, state)`, `readSyncBaseJson(vfs, relPath)`, `writeSyncBaseJson(vfs, relPath, value)`, `resetSyncBase(vfs, state, nextIdentity)`（同时清空 `.sync-base/`）

- [ ] **Step 1: Write the failing test in `test/cloud-config.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryIdbBackend, createVfs } from './helpers/host-compat/vfs.js'
import { createMemoryBackend } from '../src/cloud-backend.js'
import { readSyncConfig, resetSyncBase, writeSyncConfig } from '../src/cloud-config.js'

test('writeSyncConfig rejects R2 bucket matching public image host bucket or missing private confirmation', async () => {
  const vfs = createVfs({ channel: null, backend: createMemoryIdbBackend() })
  const base = { backendKind: 'r2', r2: { accountId: 'a', accessKeyId: 'k', secretAccessKey: 's', bucket: 'pub', prefix: 'p' } }
  await assert.rejects(() => writeSyncConfig(vfs, { ...base, r2: { ...base.r2, privateConfirmed: true } }, { imageR2Bucket: 'pub' }), /公网图床/)
  await assert.rejects(() => writeSyncConfig(vfs, base, { imageR2Bucket: 'other' }), /确认.*私有/)
  await writeSyncConfig(vfs, { ...base, r2: { ...base.r2, privateConfirmed: true } }, { imageR2Bucket: 'other' })
  assert.equal((await readSyncConfig(vfs)).r2.bucket, 'pub')
})

test('resetSyncBase clears baseRevision, baseFiles, secrets baselines, and .sync-base/', async () => {
  const vfs = createVfs({ channel: null, backend: createMemoryIdbBackend() })
  await vfs.mkdir('/workspace/.sync-base', { recursive: true })
  await vfs.writeFile('/workspace/.sync-base/prep.json', new TextEncoder().encode('{"v":1}'))
  const next = await resetSyncBase(vfs, {
    deviceId: 'd1', deviceName: 'Mac', backendIdentity: 'r2:a:b:p',
    baseRevision: 10, baseFiles: { 'a': { sha256: 'x', size: 1 } },
    lastSecretsGenerationId: 'g1', lastSecretsRevision: 2, lastSecretsFieldHashes: { 'zhuque.key': 'h' },
  }, 'r2:a:b2:p')
  assert.equal(next.backendIdentity, 'r2:a:b2:p')
  assert.equal(next.baseRevision, null)
  assert.deepEqual(next.baseFiles, {})
  assert.equal(next.lastSecretsGenerationId, null)
  assert.equal(next.lastSecretsRevision, 0)
  assert.deepEqual(next.lastSecretsFieldHashes, {})
  await assert.rejects(() => vfs.readFile('/workspace/.sync-base/prep.json'))
})

test('MemoryCloudBackend enforces ifMatch and ifNoneMatch preconditions', async () => {
  const b = createMemoryBackend('mem:test')
  const { etag } = await b.put('sync/manifest.json', new TextEncoder().encode('{}'), { ifNoneMatch: '*' })
  await assert.rejects(() => b.put('sync/manifest.json', new Uint8Array(), { ifNoneMatch: '*' }), err => err.code === 'CLOUD_CONFLICT_ERROR')
  await assert.rejects(() => b.put('sync/manifest.json', new Uint8Array(), { ifMatch: 'stale' }), err => err.code === 'CLOUD_CONFLICT_ERROR')
  const r2 = await b.put('sync/manifest.json', new TextEncoder().encode('{"v":2}'), { ifMatch: etag })
  assert.notEqual(r2.etag, etag)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/cloud-config.test.js`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `src/cloud-backend.js` and `src/cloud-config.js`**

- `src/cloud-backend.js`: 定义标准 `CloudError`、4 个错误码常量、以及支持 `ifMatch`/`ifNoneMatch`/`putMultipart`/`updatedAt` 模拟（供 GC 和并发单测）的 `createMemoryBackend`。
- `src/cloud-config.js`: 零 `node:` 依赖，使用 `vfs.readFile`/`vfs.writeFile` 读写 `.sync-config.json` 与 `.sync-state.json`；校验 R2 私有桶不与 `imageR2Bucket` 同名且 `privateConfirmed === true`；`resetSyncBase` 清空 `baseRevision`/`baseFiles` 与密钥基线三字段。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/cloud-config.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/cloud-backend.js src/cloud-config.js test/cloud-config.test.js
git commit -m "feat(cloud): add CloudBackend contract, MemoryCloudBackend, and isolated sync config store"
```

---

### Task 3: Cloudflare R2 私有桶后端（Web Crypto SigV4 + Multipart Upload）

**Files:**
- Create: `src/cloud-r2.js`
- Test: `test/cloud-r2.test.js`

**Interfaces:**
- Consumes: `src/cloud-backend.js` (`CloudError`, `CLOUD_ERROR_CODES`)
- Produces: `createR2Backend({ accountId, accessKeyId, secretAccessKey, bucket, prefix = 'dsh-xiaoyue-write-flow-sync' }, fetchImpl = fetch) -> CloudBackend`

- [ ] **Step 1: Write the failing test in `test/cloud-r2.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { createR2Backend } from '../src/cloud-r2.js'

test('R2 backend signs requests with Web Crypto SigV4, exposes identity, and maps 401/404/412', async () => {
  const seen = []
  const fakeFetch = async (url, init) => {
    seen.push({ url, method: init.method, headers: init.headers })
    if (init.method === 'GET' && url.includes('missing')) return new Response('', { status: 404 })
    if (init.method === 'PUT' && init.headers['if-match'] === '"bad"') return new Response('', { status: 412 })
    if (init.method === 'PUT') return new Response('', { status: 200, headers: { etag: '"e1"' } })
    return new Response('unauthorized', { status: 403 })
  }
  const r2 = createR2Backend({ accountId: 'acc1', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'priv', prefix: 'ws' }, fakeFetch)
  assert.equal(r2.identity, 'r2:acc1:priv:ws')
  assert.equal(await r2.get('missing'), null)
  const putRes = await r2.put('sync/manifest.json', new TextEncoder().encode('{}'), { ifNoneMatch: '*' })
  assert.equal(putRes.etag, '"e1"')
  assert.match(seen.at(-1).headers.authorization, /^AWS4-HMAC-SHA256 Credential=ak\//)
  await assert.rejects(() => r2.put('sync/manifest.json', new Uint8Array(), { ifMatch: '"bad"' }), err => err.code === 'CLOUD_CONFLICT_ERROR')
  await assert.rejects(() => r2.get('forbidden'), err => err.code === 'CLOUD_AUTH_ERROR')
})

test('R2 putMultipart splits payload into 8MB parts and aborts upload on part failure', async () => {
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push({ url, method: init.method })
    if (init.method === 'POST' && url.includes('uploads')) return new Response('<InitiateMultipartUploadResult><UploadId>u1</UploadId></InitiateMultipartUploadResult>', { status: 200 })
    if (init.method === 'PUT' && url.includes('partNumber=2')) return new Response('err', { status: 500 })
    if (init.method === 'PUT') return new Response('', { status: 200, headers: { etag: '"p1"' } })
    if (init.method === 'DELETE' && url.includes('uploadId=u1')) return new Response('', { status: 204 })
    return new Response('', { status: 200 })
  }
  const r2 = createR2Backend({ accountId: 'acc1', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'priv' }, fakeFetch)
  await assert.rejects(() => r2.putMultipart('snapshots/big.zip', new Uint8Array(100), { partSize: 60 }))
  assert.ok(calls.some(c => c.method === 'DELETE' && c.url.includes('uploadId=u1')))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/cloud-r2.test.js`
Expected: FAIL (`src/cloud-r2.js` not found).

- [ ] **Step 3: Implement `src/cloud-r2.js`**

使用 `globalThis.crypto.subtle`（`SHA-256` 与 `HMAC-SHA256`）实现 AWS SigV4；实现 `test`（`ListObjectsV2` `max-keys=1`）、`list`（分页解析 XML `<Contents>` 与 `<IsTruncated>`）、`get`、`put`（支持 `ifMatch`/`ifNoneMatch`）、`putMultipart`（默认单片 8 MB，失败必调 `AbortMultipartUpload`）、`delete`；`key` 统一拼接 `${prefix}/${key}` 并做 URI 编码。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/cloud-r2.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/cloud-r2.js test/cloud-r2.test.js
git commit -m "feat(cloud): add Web Crypto Cloudflare R2 private bucket backend with multipart upload"
```

---

### Task 4: 阶段一云端整包快照服务（`src/cloud-snapshots.js`）

**Files:**
- Create: `src/cloud-snapshots.js`
- Test: `test/cloud-snapshots.test.js`

**Interfaces:**
- Consumes: `src/backup.js` (`exportWorkspaceBackup`, `inspectWorkspaceBackup`, `restoreWorkspaceBackup`), `src/cloud-backend.js`
- Produces:
  - `SNAPSHOT_LIMITS` (`desktop: 512 * 1024 * 1024`, `maxKeep: 10`)
  - `createCloudSnapshot({ vfs, backend, host, version, deviceId, deviceName, isBusy })`
  - `listCloudSnapshots(backend)`
  - `inspectCloudSnapshot({ backend, key })`
  - `restoreCloudSnapshot({ vfs, backend, key, isBusy })`
  - `deleteCloudSnapshot({ backend, key })`

- [ ] **Step 1: Write the failing test in `test/cloud-snapshots.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryIdbBackend, createVfs } from './helpers/host-compat/vfs.js'
import { createMemoryBackend } from '../src/cloud-backend.js'
import { createCloudSnapshot, listCloudSnapshots, restoreCloudSnapshot } from '../src/cloud-snapshots.js'

test('createCloudSnapshot checks isBusy before and inside lock, exports via txVfs, and rotates to 10 snapshots', async () => {
  const vfs = createVfs({ channel: null, backend: createMemoryIdbBackend() })
  const backend = createMemoryBackend('mem:snap')
  await vfs.writeFile('/workspace/index.json', new TextEncoder().encode('{"format":2,"order":[]}'))

  let busyChecks = 0
  await assert.rejects(
    () => createCloudSnapshot({ vfs, backend, host: 'dsh', deviceId: 'd1', isBusy: () => (++busyChecks === 2) }),
    err => err.status === 409,
  )
  assert.equal(busyChecks, 2) // 锁外与获锁后均检查

  for (let i = 0; i < 12; i++) {
    await createCloudSnapshot({ vfs, backend, host: 'dsh', deviceId: 'd1', isBusy: () => false })
  }
  const list = await listCloudSnapshots(backend)
  assert.equal(list.length, 10)
})

test('restoreCloudSnapshot restores workspace while preserving .sync-config.json', async () => {
  const vfs = createVfs({ channel: null, backend: createMemoryIdbBackend() })
  const backend = createMemoryBackend('mem:snap2')
  await vfs.writeFile('/workspace/index.json', new TextEncoder().encode('{"format":2,"order":["a1"]}'))
  await vfs.writeFile('/workspace/.sync-config.json', new TextEncoder().encode('{"backendKind":"r2"}'))
  const snap = await createCloudSnapshot({ vfs, backend, host: 'dsh', deviceId: 'd1', isBusy: () => false })

  await vfs.writeFile('/workspace/index.json', new TextEncoder().encode('{"format":2,"order":["a2"]}'))
  await restoreCloudSnapshot({ vfs, backend, key: snap.key, isBusy: () => false })
  assert.equal(new TextDecoder().decode(await vfs.readFile('/workspace/index.json')), '{"format":2,"order":["a1"]}')
  assert.equal(new TextDecoder().decode(await vfs.readFile('/workspace/.sync-config.json')), '{"backendKind":"r2"}')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/cloud-snapshots.test.js`
Expected: FAIL (`src/cloud-snapshots.js` not found).

- [ ] **Step 3: Implement `src/cloud-snapshots.js`**

- `createCloudSnapshot`：锁外检查 `isBusy()` → `vfs.withLock('workspace-write', async txVfs => { ... })` 内再次检查 `isBusy()` → 使用 `vfs: txVfs` 调用 `exportWorkspaceBackup({ includeSecrets: false, limits: { ...BACKUP_LIMITS, maxTotalBytes } })`（DSH 端 512 MB）→ 锁外上传到 `snapshots/<timestamp>-<host>-<deviceShortId>-<rand4>.zip`（含随机短 ID 并支持注入 `now`/`randomId`，防止同秒连续创建互相覆盖；> 8 MB 走 `putMultipart`）→ 乐观锁更新 `snapshots/index.json`（412 重试最多 3 次）→ 超过 `maxKeep (10)` 删除最旧 `.zip`。
- `restoreCloudSnapshot`：下载 `.zip` 调用 `restoreWorkspaceBackup({ allowSecrets: false, vfs, isBusy })`（M1 仅本机恢复，不依赖 M2 引擎）。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/cloud-snapshots.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/cloud-snapshots.js test/cloud-snapshots.test.js
git commit -m "feat(cloud): add M1 cloud snapshot service with double isBusy check and 10-version rotation"
```

---

### Task 5: M1 宿主路由对接与设置页云端快照 UI

**Files:**
- Modify: `src/host.js`（新增 `/dsh-xiaoyue-write-flow/cloud/{config,test,snapshots,snapshot/create,snapshot/inspect,snapshot/restore,snapshot/delete}`）
- Create: `client/cloud-sync-card.jsx`
- Modify: `client/backup-card.jsx`（内嵌 `CloudSyncCard`）
- Test: `test/cloud-host-m1.test.js`

**Interfaces:**
- Consumes: `src/cloud-config.js`, `src/cloud-r2.js`, `src/cloud-snapshots.js`
- Produces: 宿主侧统一的 `cloudApi`（`/dsh-xiaoyue-write-flow/cloud/*`）

- [ ] **Step 1: Write the failing test in `test/cloud-host-m1.test.js`**

测试桌面端 `src/host.js` 的 `GET/POST /dsh-xiaoyue-write-flow/cloud/config`（隐藏明文 `secretAccessKey` 回传掩码、拒绝与图床同桶名）、`POST /dsh-xiaoyue-write-flow/cloud/snapshot/create`、`GET /dsh-xiaoyue-write-flow/cloud/snapshots`、`POST /dsh-xiaoyue-write-flow/cloud/snapshot/restore`（使用注入的 `MemoryCloudBackend`）。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/cloud-host-m1.test.js`
Expected: FAIL (404 routes not implemented).

- [ ] **Step 3: Wire routes in `src/host.js` and build `client/cloud-sync-card.jsx`**

- `src/host.js`：复用 `createDiskVfs(store.root)`；`GET cloud/config` 掩码 `secretAccessKey`；`POST cloud/config` 校验私有桶确认勾选与图床桶名隔离。
- `client/cloud-sync-card.jsx`：提供后端选择（未启用 / Cloudflare R2 私有桶）、快捷复用图床 R2 Account/Key 按钮、私有桶风险确认勾选框、连通性测试、云端快照列表（时间/来源端/文件数/大小 + 一键恢复/删除）。

- [ ] **Step 4: Run tests and build**

Run: `node --test test/cloud-host-m1.test.js && npm run build`
Expected: PASS, 0 build errors.

- [ ] **Step 5: Commit & M1 Live Acceptance**

```bash
git add src/host.js client/cloud-sync-card.jsx client/backup-card.jsx test/cloud-host-m1.test.js
git commit -m "feat(cloud): wire M1 cloud config and snapshot UI"
```

**M1 实际环境验收（合入前必跑）：**
- 用两套本地工作区（DSH 端与 CLI）连接真实私有 Cloudflare R2 桶，完成：快照创建 → 列表拉取 → 恢复（确认本机 `.sync-config.json` 保留）→ 连续创建超过上限验证自动轮转。

---

## Milestone 2: 阶段二（文件级增量同步 + 实体级合并 + 崩溃恢复 + 密钥加密 + GC）

### Task 6: 零 `node:` 依赖的独立稿件复制 `duplicateArticleInVfs`

**Files:**
- Create: `src/article-duplicate-core.js`
- Modify: `src/duplicate-article.js:82-150`
- Test: `test/article-duplicate-vfs.test.js`

**Interfaces:**
- Produces:
  - `remapDuplicatedArticle(source, { coverIdMap, diagramIdMap, title, now, newId, newUuid }) -> article`
  - `stageDuplicatedArticle(sourceVfs, stagingVfs, sourceArticle, { stagingRoot = '/workspace/.sync-staging/conflicts', titleSuffix, existingTitles }) -> { article, stagedFiles: Array<{ relPath: string, stagedPath: string }> }`（只向 `.sync-staging/` 写入副本，**绝不直接写入正式 `/workspace`**；正式落盘统一由 Task 8 在临界区内经 `txVfs` 执行）

- [ ] **Step 1: Write the failing test in `test/article-duplicate-vfs.test.js`**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryIdbBackend, createVfs } from './helpers/host-compat/vfs.js'
import { stageDuplicatedArticle } from '../src/article-duplicate-core.js'

test('stageDuplicatedArticle clones covers and inline-images into .sync-staging without mutating workspace', async () => {
  const vfs = createVfs({ channel: null, backend: createMemoryIdbBackend() })
  const coverId = '11111111-1111-4111-8111-111111111111'
  const diagId = '22222222-2222-4222-8222-222222222222'
  await vfs.mkdir('/workspace/covers', { recursive: true })
  await vfs.mkdir('/workspace/inline-images', { recursive: true })
  await vfs.writeFile(`/workspace/covers/${coverId}.png`, new Uint8Array([1, 2, 3]))
  await vfs.writeFile(`/workspace/inline-images/${diagId}.png`, new Uint8Array([4, 5, 6]))

  const src = {
    id: 'a_orig', title: '原稿', blocks: [{ id: 'b1', text: 'hi' }],
    cover: { id: coverId }, coverRuns: [{ id: 'r1', format: 'png', images: [{ id: coverId }] }],
    inlineDiagrams: [{ id: 'd1', anchorId: 'b1', assetId: diagId, format: 'png', history: [] }],
    publishedAt: '2026-12-01T00:00:00Z',
  }
  const { article, stagedFiles } = await stageDuplicatedArticle(vfs, vfs, src, { titleSuffix: '（冲突副本 · Mac）' })
  assert.notEqual(article.id, 'a_orig')
  assert.notEqual(article.cover.id, coverId)
  assert.notEqual(article.inlineDiagrams[0].assetId, diagId)
  assert.equal(article.publishedAt, undefined)
  // 正式工作区尚未被写入，副本全部落在 .sync-staging/
  await assert.rejects(() => vfs.readFile(`/workspace/articles/${article.id}/article.json`))
  const coverStaged = stagedFiles.find(f => f.relPath === `covers/${article.cover.id}.png`)
  const diagStaged = stagedFiles.find(f => f.relPath === `inline-images/${article.inlineDiagrams[0].assetId}.png`)
  assert.deepEqual(Uint8Array.from(await vfs.readFile(coverStaged.stagedPath)), new Uint8Array([1, 2, 3]))
  assert.deepEqual(Uint8Array.from(await vfs.readFile(diagStaged.stagedPath)), new Uint8Array([4, 5, 6]))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/article-duplicate-vfs.test.js`
Expected: FAIL (`src/article-duplicate-core.js` not found).

- [ ] **Step 3: Implement `src/article-duplicate-core.js` and refactor `src/duplicate-article.js`**

- 提取 `src/duplicate-article.js:111-149` 的纯对象重映射到 `remapDuplicatedArticle`；`stageDuplicatedArticle` 用 `globalThis.crypto.randomUUID()` 从 `sourceVfs` 读取资源、只向 `stagingRoot`（`.sync-staging/conflicts/`）写入副本文件与新 `article.json`/`history.json`，返回 `stagedFiles` 清单，绝不修改正式工作区。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/article-duplicate-vfs.test.js test/duplicate-article.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/article-duplicate-core.js src/duplicate-article.js test/article-duplicate-vfs.test.js
git commit -m "feat(cloud): add VFS article duplication core"
```

---

### Task 7: 远端 Manifest 安全校验与实体级 / 4 个共享 JSON 三方归并引擎

**Files:**
- Create: `src/cloud-manifest.js`
- Create: `src/cloud-merge.js`
- Test: `test/cloud-merge.test.js`

**Interfaces:**
- Consumes: `src/backup.js` (`isHostLocal`, `isSidecar`, `SECRET_FILES`, `BACKUP_LIMITS`), `src/cloud-config.js` (`readSyncBaseJson`)
- Produces:
  - `validateRemoteManifest(manifest)`（校验 `format`/`schemaVersion`/`revision`、路径防穿越、拦截 host-local/sidecar/`SECRET_FILES`、校验 64 位 hex `sha256` 与配额上限）
  - `canonicalManifestHash(manifest) -> Promise<string>`
  - `planThreeWayMerge({ baseFiles, localFiles, remoteFiles, remoteTombstones, readBaseJson, readLocalJson, readRemoteJson, deviceShortId, deviceName, now }) -> MergePlan`（**纯规划、不写任何正式工作区**；含实体级稿件/图库/备稿判定、基于 `readBaseJson` 的 4 个共享 JSON 字段级三方归并、独立文件三方矩阵、以及待暂存的冲突副本描述列表 `pendingConflicts`）

- [ ] **Step 1: Write the failing test in `test/cloud-merge.test.js`**

覆盖以下核心场景（逐条断言）：
1. `validateRemoteManifest` 拒绝 `../evil.json`、`/abs/path`、`.sync-config.json`、`chatgpt-sub-auth.json`、非法 `sha256` 及超 64 MB 单文件。
2. **基于 `.sync-base/` 的双端不同字段自动合并**：针对 `prep.json` / `images/index.json` / `insights.json`（如 Base `{ title: 'A', body: 'x' }`、Local 改 `title: 'B'`、Remote 改 `body: 'y'`），证明 `readBaseJson` 生效并自动合并为 `{ title: 'B', body: 'y' }`，不产生无谓冲突副本。
3. **稿件实体「删除 vs 修改」**：本地删整篇 `articles/a1/*`，远端只修改了 `articles/a1/history.json` → 合并结果必须完整保留远端的 `articles/a1/article.json`、`history.json` 及引用的 `covers/` 与 `inline-images/`。
4. **图库实体「删除 vs 修改」与冲突复制**：一端删图库资产、另一端改 `annotations` → 条目与 `images/<id>.png` 均保留；双端改同一 `asset` 的 `annotations` → 原条目用远端，本机版本生成新 UUID 条目并在 `pendingConflicts` 中标记需复制 `images/<newId>.png` 且重设 `chainKey`。
5. **4 个共享 JSON 真实 Schema**：`index.json` 保留本机 `currentId`、清理 `deleting` 并从合并后稿件集重建 `order`；`prep.json` 保留双端新增且保留被引用的 `prep-assets/`；`insights.json` 中 `experiments` 双端改同 ID 时复制新 ID，`matches`/`hooks` 双端冲突时持久化写入 `insights.conflict-<dev>-<ts>.json`。
6. **普通静态/二进制文件冲突**：双端不同修改保留远端，本机另存 `<stem>.conflict-<dev>-<ts><ext>`，不静默覆盖；且整个 `planThreeWayMerge` 过程不写入任何正式工作区文件。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/cloud-merge.test.js`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `src/cloud-manifest.js` and `src/cloud-merge.js`**

严格按 Spec §5.4.2、§5.4.3、§5.4.5 实现，全部基于 Base 哈希与字段级三方比对，不依赖 `updatedAt`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/cloud-merge.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/cloud-manifest.js src/cloud-merge.js test/cloud-merge.test.js
git commit -m "feat(cloud): add remote manifest validator and entity-level 3-way merge engine"
```

---

### Task 8: 增量同步主引擎（流式扫描 + 暂存区 + 锁内复核 + Journal 崩溃恢复）

**Files:**
- Create: `src/cloud-sync.js`
- Test: `test/cloud-sync.test.js`

**Interfaces:**
- Consumes: `src/cloud-backend.js`, `src/cloud-config.js`, `src/cloud-manifest.js`, `src/cloud-merge.js`, `src/article-duplicate-core.js`, `src/backup.js`
- Produces:
  - `checkCloudUpdates({ vfs, backend }) -> { hasUpdate, needsFirstSync, hasPendingJournal, remoteRevision, remoteUpdatedBy, ... }`
  - `runCloudSync({ vfs, backend, host, deviceName, isBusy, firstSyncStrategy, onProgress }) -> SyncResult`
  - `recoverSyncJournal({ vfs, backend, host, deviceName, isBusy }) -> SyncResult`
  - `publishWorkspaceAsLatest({ vfs, backend, host, deviceName, isBusy })`（供 M2 快照恢复勾选发布使用）

- [ ] **Step 1: Write the failing test in `test/cloud-sync.test.js`**

必须包含用户点名的全部关键安全测试：
1. **流式扫描与 `.sync-staging/blobs/` 暂存复用**：模拟工作区变更触发重跑时，已下载并校验的 blob 直接命中 `.sync-staging/blobs/<sha256>`，不重复调用 `backend.get`；同步成功后清理 `.sync-staging/`。
2. **扫描→写入竞态锁内复核**：在 `backend.put` blob 期间修改本地文件 → 锁内哈希复核检测到漂移，自动重算合并计划，不覆盖新编辑；若持续变更超过 3 轮返回 `409`。
3. **密钥泄露防线与 Fail-Closed `settings.json`**：
   - 本地 `settings.json` 含 API Key（如 `zhuque.key`、`mp.appSecret`、`r2.secretAccessKey`）时，同步完成后扫描远端所有 `blobs/*` 与 `manifest.json` 断言**不包含任何明文密钥**；
   - 下载远端脱敏 `settings.json` 后，经 `keepLocalSecrets()` 完整保留本机密钥及配对端点（`ENDPOINT_OF`）；
   - `SECRET_FILES`（如 `chatgpt-sub-auth.json`）不进入普通增量同步；
   - 本地 `settings.json` 损坏不可解析时中止同步（Fail-Closed），不上传任何字节。
4. **Journal 崩溃恢复全分支（Push + Pull-only + 崩溃后新编辑 + 远端已前进 + 后端身份不匹配）**：
   - Pull-only 在 `applying_local` 崩溃后，用户编辑了 `articles/a1/article.json`，再恢复 → 保留新编辑并收敛到最新远端；
   - Push 在 `committing` 崩溃且远端已精确等于 `targetManifestHash` → 幂等补完，不重复建冲突副本；
   - Push 崩溃且远端已前进（`R_now.revision > targetRevision`）→ 不盲目覆盖，清 journal 保留旧 Base 与对应的旧 `.sync-base/`，对最新远端三方合并；
   - **恢复后 `.sync-base/` 一致性验证**：共享 JSON（如 `prep.json`）变化后在 `applying_local` 崩溃 → 恢复分支 A 同步从暂存/远端重建 `.sync-base/` 后才删 journal → 随后双端分别修改该共享 JSON 的不同字段 → 断言自动归并使用的是**恢复后的新 Base**（而非崩溃前的旧 JSON）；
   - `journal.backendIdentity !== backend.identity` → 拒绝重放旧 journal，走首次连接策略。
5. **首次连接三选一**（`pull-overwrite` / `merge` / `push-overwrite`）与 **`backendIdentity` 变更自动重置全部 Base**。
6. **快照恢复勾选“发布为云端最新状态”**：恢复旧快照并发布新 revision，清理已恢复路径 tombstones，其他设备同步一致回滚。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/cloud-sync.test.js`
Expected: FAIL (`src/cloud-sync.js` not found).

- [ ] **Step 3: Implement `src/cloud-sync.js`**

严格按 Spec §5.4.4 实现：
- 扫描仅留 `{ sha256, size }`；`planThreeWayMerge` 传入 `readBaseJson`（读 `.sync-base/`），且冲突副本通过 `stageDuplicatedArticle` 仅写入 `.sync-staging/conflicts/`，绝不锁外修改正式工作区；上传按文件有限并发 ≤ 4 读取后释放；下载逐文件校验 `sha256` 落 `.sync-staging/blobs/<sha256>`；
- 临界区 `vfs.withLock('workspace-write', async txVfs => { ... })` 内再次检查 `isBusy()`、通过 `txVfs` 复核 `scanSnapshot`、写 `.sync-journal.json`、必要时带 `ifMatch` 提交 `sync/manifest.json`（412 重试最多 3 次）、更新 journal 为 `applying_local`、从暂存区经 `txVfs` 应用 Pull 与冲突副本、更新 `.sync-state.json` 与 `.sync-base/`（保存本次 4 个共享 JSON）、删 journal 与 staging。
- `recoverSyncJournal`：恢复分支 A 在确立 `targetManifest` 为本机 Base 时，必须从已校验的 `.sync-staging/` 或远端目标 blob 同步重建 `.sync-base/` 中的 4 个共享 JSON，待 `.sync-base/`、`.sync-state.json` 与本地目标状态全部一致后再删除 journal；分支 B/C 保留旧 Base 时必须保留与其对应的旧 `.sync-base/`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/cloud-sync.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/cloud-sync.js test/cloud-sync.test.js
git commit -m "feat(cloud): add M2 incremental sync engine with staging, lock recheck, and crash recovery journal"
```

---

### Task 9: 可选 API 密钥端到端加密信封（`src/cloud-secrets.js`）

**Files:**
- Create: `src/cloud-secrets.js`
- Test: `test/cloud-secrets.test.js`

**Interfaces:**
- Consumes: `src/backup.js` (`secretPaths`, `ENDPOINT_OF`, `SECRET_FILES`), `src/cloud-backend.js`, `src/cloud-config.js`
- Produces:
  - `encryptSecretsEnvelope(payload, passphrase, { generationId, revision }) -> Envelope`
  - `decryptSecretsEnvelope(envelope, passphrase) -> payload`
  - `syncEncryptedSecrets({ vfs, backend, passphrase })`
  - `resetEncryptedSecrets({ vfs, backend, newPassphrase })`（生成新 `generationId`，`revision = 1`）

- [ ] **Step 1: Write the failing test in `test/cloud-secrets.test.js`**

覆盖：PBKDF2 600,000 次迭代 + AES-256-GCM 往返；错口令抛 `400` 且不污染本机；`ENDPOINT_OF` 随对应 Key 打包；`.sync-config.json` 严格排除；无时钟哈希三方合并（单边修改/显式 `value: null` 清空生效、缺失字段不误删）；`resetEncryptedSecrets` 生成新 `generationId` 后，旧设备（即便 `lastSecretsRevision = 10 > 1`）也能准确检测到新信封。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/cloud-secrets.test.js`
Expected: FAIL (`src/cloud-secrets.js` not found).

- [ ] **Step 3: Implement `src/cloud-secrets.js`**

使用 `globalThis.crypto.subtle`（`importKey` → `deriveKey` PBKDF2-SHA256 600,000 次 → `AES-GCM` 12B IV + 16B Salt）；读写 `sync/secrets.enc.json` 带 `ifMatch` 乐观锁；`.sync-state.json` 仅存每字段 SHA-256 摘要 `lastSecretsFieldHashes`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/cloud-secrets.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/cloud-secrets.js test/cloud-secrets.test.js
git commit -m "feat(cloud): add optional PBKDF2+AES-GCM encrypted secrets sync with generationId"
```

---

### Task 10: 孤儿 Blob GC（短租约 + 二次校验）与 `MISSING_REMOTE_BLOB` 缺失修复协议

**Files:**
- Create: `src/cloud-gc.js`
- Test: `test/cloud-gc.test.js`

**Interfaces:**
- Consumes: `src/cloud-backend.js`, `src/cloud-manifest.js`
- Produces:
  - `runCloudGc({ backend, graceMs = 7 * 86400_000, leaseTtlMs = 5 * 60_000, now }) -> { deleted, skipped, aborted }`
  - `repairMissingRemoteBlobs({ vfs, backend }) -> { repaired, stillMissing }`

- [ ] **Step 1: Write the failing test in `test/cloud-gc.test.js`**

覆盖：
1. 仅删除不在 `manifest.files` 且 `updatedAt` 早于 7 天前的 blob；删除前若 `manifest.revision` 变化则中止本轮 GC。
2. 过期租约（> 5 分钟）可被接管。
3. **交错竞争与自愈场景**：模拟“同步检查无租约后，GC 随即启动删掉旧 blob，同步提交引用” → 另一设备 Pull 触发 `MISSING_REMOTE_BLOB` → 持有本地文件的设备调用 `repairMissingRemoteBlobs` 补传缺失 blob 后 Pull 恢复成功。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/cloud-gc.test.js`
Expected: FAIL (`src/cloud-gc.js` not found).

- [ ] **Step 3: Implement `src/cloud-gc.js`**

实现 `sync/gc.lock.json` 短租约（`ifNoneMatch: '*'`，过期检测后覆盖）、二次校验 `manifest.revision`、以及扫描本地文件 SHA-256 补传远端缺失 blob 的 `repairMissingRemoteBlobs`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/cloud-gc.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/cloud-gc.js test/cloud-gc.test.js
git commit -m "feat(cloud): add leased orphan blob GC and missing-blob repair protocol"
```

---

### Task 11: M2 宿主路由接入 + 启动检查提示条 + 完整同步 UI

**Files:**
- Modify: `src/host.js`（新增 `/dsh-xiaoyue-write-flow/cloud/{check,sync,recover,gc,repair,secrets/sync,secrets/reset}`；快照恢复支持 `publishLatest`）
- Modify: `client/cloud-sync-card.jsx`（立即同步、首次连接三选一弹窗、冲突副本摘要、密钥口令加密/解锁/重置、清理冗余缓存、修复缺失对象、快照恢复勾选“同时发布为云端最新状态”）
- Modify: `client/app.jsx`（启动时调用 `cloud.check`，有更新或残留 journal 时在顶栏显示轻提示条，离线静默降级）
- Test: `test/cloud-host-m2.test.js`

- [ ] **Step 1: Write the failing test in `test/cloud-host-m2.test.js`**

测试桌面端 `/dsh-xiaoyue-write-flow/cloud/check`、`/dsh-xiaoyue-write-flow/cloud/sync`（含首次连接策略与冲突副本返回）、`/dsh-xiaoyue-write-flow/cloud/recover`、`/dsh-xiaoyue-write-flow/cloud/gc` 与 `/dsh-xiaoyue-write-flow/cloud/secrets/reset`。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/cloud-host-m2.test.js`
Expected: FAIL (404).

- [ ] **Step 3: Wire M2 routes in `src/host.js`, `client/cloud-sync-card.jsx`, and `client/app.jsx`**

保持离线检查静默降级（不弹红错）；同步口令仅存当前页面会话内存，不落盘不上传。

- [ ] **Step 4: Run full test suite and build**

Run: `npm test && npm run build`
Expected: All tests PASS, build succeeds.

- [ ] **Step 5: Commit & M2 Live Acceptance**

```bash
git add src/host.js client/cloud-sync-card.jsx client/app.jsx test/cloud-host-m2.test.js
git commit -m "feat(cloud): wire M2 incremental sync, startup update banner, and encrypted secrets UI"
```

**M2 实际环境验收（合入前必跑）：**
- 用两套独立本地工作区（DSH 与 CLI）连接真实私有 Cloudflare R2 桶，实测：新增/修改/删除同步、双端改同篇稿件生成独立冲突副本、模拟中断后重启恢复、开启口令加密同步密钥，并直接在 R2 桶中核查 `blobs/` 与 `manifest.json` 确认无明文 API 密钥。

---

## Milestone 3: 接入 Google Drive 后端

### Task 12: Google Drive 后端（`drive.file` 3 固定目录）与桌面 OAuth

**Files:**
- Create: `src/cloud-gdrive.js`
- Create: `src/cloud-gdrive-oauth.js`（桌面端 OAuth 2.0 PKCE 本地回环授权）
- Modify: `src/host.js`, `client/cloud-sync-card.jsx`（解锁 Google Drive 后端选项与折叠的“自定义 OAuth Client ID”高级项）
- Test: `test/cloud-gdrive.test.js`

**Interfaces:**
- Consumes: `src/cloud-backend.js`, `src/cloud-sync.js`, `src/cloud-snapshots.js`
- Produces: `createGDriveBackend({ getAccessToken, rootFolderName = 'Xiaoyue Write Flow Sync' }, fetchImpl = fetch) -> Promise<CloudBackend>`

- [ ] **Step 1: Write the failing test in `test/cloud-gdrive.test.js`**

用 mock Drive v3 `fetchImpl` 验证：
1. 自动定位/创建 `Xiaoyue Write Flow Sync/` 及 3 个固定子目录 `snapshots/`、`blobs/`、`sync/`，生成 `identity = gdrive:<accountSub>:<rootFolderId>`；
2. `get`/`put`/`list`/`delete`/`putMultipart`（Resumable Upload 8 MB 分片）与 `ifMatch`（校验 `headRevisionId` / `appProperties.revision`，冲突抛 `CLOUD_CONFLICT_ERROR`）；
3. 直接把 `createGDriveBackend` 喂给 `runCloudSync` 与 `createCloudSnapshot` 跑通完整同步与快照闭环。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/cloud-gdrive.test.js`
Expected: FAIL (`src/cloud-gdrive.js` not found).

- [ ] **Step 3: Implement `src/cloud-gdrive.js`, `src/cloud-gdrive-oauth.js`, and wire OAuth + UI**

- Scope 严格限定为 `https://www.googleapis.com/auth/drive.file`。
- Refresh Token 存入本机 `.sync-config.json`（`isHostLocal`，不参与同步）。

- [ ] **Step 4: Run full test suite and build**

Run: `npm test && npm run build`
Expected: All tests PASS, build succeeds.

- [ ] **Step 5: Commit & M3 Live Acceptance**

```bash
git add src/cloud-gdrive.js src/cloud-gdrive-oauth.js src/host.js client/cloud-sync-card.jsx test/cloud-gdrive.test.js
git commit -m "feat(cloud): add M3 Google Drive backend with drive.file scope and desktop OAuth"
```

**M3 实际环境验收（合入前必跑）：**
- 使用真实 Google OAuth + Google Drive（`drive.file` scope）在两套本地工作区之间完成同步验收，并实测真实 Drive API 下的并发更新乐观锁（确认旧 `headRevisionId`/`revision` 提交会被拦截并触发重试，而非只在 mock 中成立）。

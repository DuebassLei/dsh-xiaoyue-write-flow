# 小红书一键直推公众号「小绿书（newspic）」Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 让小红书画布（DSH）与 Node CLI 支持一键将 `1080×1440` 高清卡片组、标题与带 `#话题` 标签的纯文本直推为微信公众号「小绿书（`article_type: "newspic"`）」草稿，具备 SHA-256 永久素材复用、`40007` 失效自愈、按版本原地更新与四道工序悬浮「付梓送印单」。

**Architecture:** 画布端在浏览器内通过 `renderCardDownload` 完成 2× 高清逐卡光栅化，用内置零依赖 `src/zip.js` 打包 `manifest.json` 与图片字节为单个二进制 `Blob` 提交至 `POST dsh-xiaoyue-write-flow/wechat/newspic/start`；服务端用 `src/zip-reader.js` 解包并在独立 `newspicJob` 中调用 `pushWechatNewspicDraft`。CLI 端通过 `exportXhsDeckToDir` 无头渲染卡片后调用同一 `pushWechatNewspicDraft` 内核与同一份 `wechat-media-cache.json` 缓存。

**Tech Stack:** Node.js >= 20 (`fetch`, `FormData`, `crypto`, `node:test`), React 18, esbuild, 内置零依赖 `src/zip.js` / `src/zip-reader.js` / `dist/image-ops.mjs`。

---

### Task 1: 小绿书文案组装纯函数与版本记录 `wechatNewspic` 持久化

**Files:**
- Modify: `src/derive-shared.js`
- Modify: `src/derive.js`
- Test: `test/wechat.test.js`

**Step 1: Write the failing test**

在 `test/wechat.test.js` 新增测试：
- `xhsNewspicContent` 拼接 `body` 与归一化后的 `#话题` 标签，不重复拼入 `title`；正文与标签均为空时回退至 `fallbackTitle`。
- `recordXhsNewspicPush` 将 `{ mediaId, appId, pushedAt }` 写入指定 `runId`（及活动 `derivatives.xhs`），随后调用 `updateDerivative` 修改卡片文案或指定 `runId` 保存时仍保留 `wechatNewspic` 元数据。

**Step 2: Run test to verify it fails**

Run: `node --test test/wechat.test.js`
Expected: FAIL (`xhsNewspicContent` / `recordXhsNewspicPush` 未导出)

**Step 3: Write minimal implementation**

- 在 `src/derive-shared.js` 导出 `xhsNewspicContent({ body = '', tags = [], fallbackTitle = '' } = {})`。
- 在 `src/derive.js`：
  - 新增 `normalizeWechatNewspicMeta(raw)` 并在 `buildXhsRunRecord` 中保留合法的 `wechatNewspic`。
  - 扩展 `updateDerivative(store, { id, platform, payload, runId = '', root })` 支持按指定 `runId` 更新非当前活动版本并保留 `wechatNewspic`。
  - 导出 `recordXhsNewspicPush(store, { id, runId = '', mediaId, appId, pushedAt })`。

**Step 4: Run test to verify it passes**

Run: `node --test test/wechat.test.js`
Expected: PASS

**Step 5: Commit**

```bash
git add src/derive-shared.js src/derive.js test/wechat.test.js
git commit -m "feat(derive): add xhs newspic content formatter and per-run push receipt"
```

---

### Task 2: 微信 `newspic` 协议层、永久素材哈希复用、`40007` 自愈与原地更新

**Files:**
- Modify: `src/wechat.js`
- Test: `test/wechat.test.js`

**Step 1: Write the failing test**

在 `test/wechat.test.js` 新增 `pushWechatNewspicDraft` 单测：
- 校验凭证缺失、空卡片、超 20 张卡片时返回 400。
- 正常推送：上传永久图片素材（`/cgi-bin/material/add_material?type=image`），以 `article_type: "newspic"` + `image_info.image_list` 调用 `/cgi-bin/draft/add` 并发出 `auth` -> `images` -> `draft` -> `done` 进度事件。
- SHA-256 永久素材缓存命中时跳过重复 `add_material` 上传；当 `draft/add` 或 `draft/update` 返回 `errcode: 40007` 时自动剔除失效缓存、重传素材并重试草稿写入。
- 传入 `existingMediaId` 时优先走 `/cgi-bin/draft/update`，若返回原草稿不存在等错误则自动降级 `/cgi-bin/draft/add`。
- 单张卡片上传最终失败时中止草稿写入并抛错，已成功的其余卡片保留在 `uploadedMaterialCache` 中。

**Step 2: Run test to verify it fails**

Run: `node --test test/wechat.test.js`
Expected: FAIL (`pushWechatNewspicDraft` 未定义)

**Step 3: Write minimal implementation**

在 `src/wechat.js` 实现并导出 `pushWechatNewspicDraft`（复用 `fetchAccessToken`、`withTransientRetry`、`shrinkToJpeg(buffer, maxBytes)`、`sliceUtf16Safe`、`sliceWechatAuthor`）。

**Step 4: Run test to verify it passes**

Run: `node --test test/wechat.test.js`
Expected: PASS

**Step 5: Commit**

```bash
git add src/wechat.js test/wechat.test.js
git commit -m "feat(wechat): implement pushWechatNewspicDraft with sha256 cache and 40007 self-heal"
```

---

### Task 3: 服务端 `wechat/newspic/start` 二进制 ZIP 接口与任务状态隔离

**Files:**
- Modify: `src/host.js`
- Test: `test/draft-push.test.js`

**Step 1: Write the failing test**

在 `test/draft-push.test.js` 新增测试：
- `POST /dsh-xiaoyue-write-flow/wechat/newspic/start` 接收由 `createZip` 构建的二进制 ZIP（含 `manifest.json` + `card-01.png`、`card-02.png`），异步推进 `article.newspicJob` 直至 `succeeded`，不干扰 `article.draftJob`，并将 `wechatNewspic` 持久化写入目标 `runId`。
- 同一版本再次推送自动携带该版本已存的 `mediaId` 执行 `draft/update` 且命中 `wechat-media-cache.json` SHA-256 缓存。
- `POST /dsh-xiaoyue-write-flow/wechat/newspic/dismiss` 可收起已结束的 `newspicJob`。
- `state.mp` 返回 `appId` 与 `ready` 布尔值且不泄露 `appSecret`。

**Step 2: Run test to verify it fails**

Run: `node --test test/draft-push.test.js`
Expected: FAIL (404 / 未实现 `wechat/newspic/start`)

**Step 3: Write minimal implementation**

在 `src/host.js`：
- 引入 `readZipEntries`、`pushWechatNewspicDraft`、`recordXhsNewspicPush`。
- 新增 `newspicJobs` WeakMap、`activeNewspicJob`、`startWechatNewspicJob` 与 `parseNewspicZipPayload`（`MAX_NEWSPIC_ZIP = 40_000_000`）。
- 在 `articleView` 增加 `newspicJob: activeNewspic`，在 `snap()` 的 `mp` 增加 `appId` 与 `ready`。
- 处理二进制路由 `path === 'wechat/newspic/start'` 与 JSON 动作 `case 'wechat/newspic/dismiss'`，并在 `case 'derive/update'` 透传 `runId: body.runId`。

**Step 4: Run test to verify it passes**

Run: `node --test test/draft-push.test.js`
Expected: PASS

**Step 5: Commit**

```bash
git add src/host.js test/draft-push.test.js
git commit -m "feat(host): add binary zip wechat/newspic/start endpoint and isolated newspicJob"
```

---

### Task 4: 「付梓送印单」状态模型扩展支持 `newspic` 四道工序与客户端 API

**Files:**
- Modify: `client/draft-push-model.js`
- Modify: `client/state.js`
- Test: `test/draft-push.test.js`

**Step 1: Write the failing test**

在 `test/draft-push.test.js` 新增测试：
- `resolveDraftPushView(rawJob, { kind: 'newspic', clientRender, previewUrls })`：
  - 前端制版阶段（`rawJob = null, clientRender = { active: true, done: 2, total: 6 }`）渲染 `render -> auth -> images -> draft` 四步骤、单调递增进度百分比与本地预览底片格。
  - 服务端 `auth` / `images` / `draft` / `succeeded` / `failed` 阶段叠加 `previewUrls`、小绿书专属标题微文案（`已入公众号小绿书草稿箱` / `已更新公众号小绿书草稿`）与回执签（`小绿书 · 6 张`、`复用 K 张`）。

**Step 2: Run test to verify it fails**

Run: `node --test test/draft-push.test.js`
Expected: FAIL (`kind: 'newspic'` 分支尚未实现)

**Step 3: Write minimal implementation**

- 在 `client/draft-push-model.js` 扩展 `NEWSPIC_STAGES`、进度权重、微文案与 `previewUrls` 叠加。
- 在 `client/state.js`：
  - 导出 `startWechatNewspicDraft(zipBlob)` 与 `dismissWechatNewspicDraft({ id, jobId })`。
  - 在 `accept()` 轮询条件中纳入 `current?.newspicJob?.status === 'running'`（280ms 轮询）。

**Step 4: Run test to verify it passes**

Run: `node --test test/draft-push.test.js`
Expected: PASS

**Step 5: Commit**

```bash
git add client/draft-push-model.js client/state.js test/draft-push.test.js
git commit -m "feat(client): extend draft push ledger model and state transport for newspic"
```

---

### Task 5: 小红书画布 UI 接入（「导出 ▾」菜单、对比视图与悬浮送印单）

**Files:**
- Modify: `client/derive.jsx`
- Modify: `client/styles.css`
- Test: `test/xhs-editor.test.js`

**Step 1: Write the failing test**

在 `test/xhs-editor.test.js`（或新增 UI 逻辑测试）验证小绿书导出菜单项文案（首次推送 vs 同账号已推送更新）以及画布悬浮送印单挂载与样式构建。

**Step 2: Run test to verify it fails**

Run: `node --test test/xhs-editor.test.js`
Expected: FAIL

**Step 3: Write minimal implementation**

- 在 `client/derive.jsx`：
  - 引入 `DraftPushLedger`、`useDraftElapsedClock`、`resolveDraftPushView`、`xhsNewspicContent`、`startWechatNewspicDraft`、`dismissWechatNewspicDraft`。
  - 实现 `pushRunToNewspic(targetRun, targetPayload)`：前置校验 `mpReady`（未配置时提示并可一键打开「设置 → 公众号凭证」），自动保存当前 `dirty` 草稿，3 路并发调用 `renderCardDownload` 实时更新 `clientRender` 进度与 `blob:` 预览 URL（在 `dismiss` / 切换稿件 / 卸载时统一 `URL.revokeObjectURL`），打包 `createZip` 并调用 `startWechatNewspicDraft`。
  - 在顶栏「导出 ▾」菜单与对比视图每套版本操作区加入「推送公众号小绿书草稿 / 更新公众号小绿书草稿」。
  - 在 `.ws-cd-canvas-notices` 顶部挂载悬浮 `DraftPushLedger`。
- 在 `client/styles.css` 为 `.ws-cd-canvas-notices .ws-dp-ledger` 及 3:4 底片比例补充适配样式。

**Step 4: Run test & build to verify it passes**

Run: `npm run build && node --test test/xhs-editor.test.js test/draft-push.test.js`
Expected: PASS

**Step 5: Commit**

```bash
git add client/derive.jsx client/styles.css test/xhs-editor.test.js
git commit -m "feat(xhs-ui): add one-click push to wechat newspic draft with floating ledger"
```

---

### Task 6: CLI 子命令 `dsh-xiaoyue-write-flow derive xhs push` 与全端构建回归测试

**Files:**
- Modify: `src/cli.js`
- Test: `test/xhs-cli-export.test.js`

**Step 1: Write the failing test**

在 `test/xhs-cli-export.test.js` 新增 CLI `derive xhs push` 测试：
- `--dry-run --json` 输出标题、带 `#话题` 纯文本正文、卡片数量与渲染文件摘要且不请求微信接口。
- 正式推送调用模拟 `fetchImpl` 完成 `token` -> `add_material` -> `draft/add` 并将 `wechatNewspic` 持久化回稿件版本；二次推送默认走 `draft/update` 且命中本地永久素材缓存，`--new` 强制走 `draft/add`。

**Step 2: Run test to verify it fails**

Run: `node --test test/xhs-cli-export.test.js`
Expected: FAIL (`derive xhs push` 未识别)

**Step 3: Write minimal implementation**

在 `src/cli.js`：
- 更新 `SUB_HELP.derive` 用法说明。
- 在 `handleDeriveXhs` 新增 `positionals[0] === 'push'` 分支：支持 `--run`、`--theme`、`--decor`、`--decor-scope`、`--out-dir`、`--app-id`、`--app-secret`、`--author`、`--new`、`--dry-run`、`--json`，复用 `exportXhsDeckToDir`、`wechat-media-cache.json`、`pushWechatNewspicDraft` 与 `recordXhsNewspicPush`。

**Step 4: Run full builds and test suite**

Run: `npm run build && npm test`
Expected: ALL PASS

**Step 5: Commit**

```bash
git add src/cli.js test/xhs-cli-export.test.js
git commit -m "feat(cli): add derive xhs push subcommand for wechat newspic drafts"
```

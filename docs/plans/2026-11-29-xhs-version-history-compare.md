# 小红书图文多版本历史与无限画布同屏比对实施计划

## 目标与背景

此前同一篇母稿的小红书图文派生（`article.derivatives.xhs`）采用单槽位覆盖模型：无论在画布点击「重新生成」还是通过 CLI 执行 `derive xhs` / `derive xhs apply`，阶段 1 骨架落盘即会覆盖上一套卡片的自由 HTML/CSS、文案与单页精修结果。由于每次生成包含多轮模型调用且不同视觉风格（如瑞士山岳海报、红笔手账、纽约客报纸、黑胶 Zine）各具特色，单槽位覆盖会导致历史生成结果丢失、无法横向选优。

本方案按 **版本历史管理 + 无限画布上下多行同屏比对（方案 A）** 设计与落地：
1. **分片持久化与无损生成**：按稿件独立分片存储 `articles/<id>/xhs-runs.json`（上限保留 12 套），自动为旧版单槽位数据做零配置兼容迁移；生成新风格改为**新增一套版本**并设为当前工作版本，彻底告别覆盖丢失与手改覆盖拦截警告。
2. **版本独立精修与秒切**：每套历史版本独立保存自身的配色微调（`tweaks`）、文案修改、单页重设计与本地未保存草稿（按 `runId` 隔离）；支持一键切换当前版本、删除废稿或清空全部记录。
3. **无限画布「上下多行同屏比对」+ 大图跨版本秒切**：在自由缩放画布新增 `对比` 视图模式，将选中的 1–4 套不同风格按「一行一套」上下并排铺开，纵向比对封面与同页位视觉张力、横向审视整套叙事节奏，并在大图预览（Lightbox）中支持 `↑` / `↓` 秒切不同版本的同一页。

```mermaid
flowchart LR
  subgraph Storage["本地分片存储 (<DSH_HOME>/dsh-xiaoyue-write-flow/articles/<id>/)"]
    A["article.json\nderivatives.xhs (当前激活版本投影)"]
    B["xhs-runs.json\n最多 12 套完整风格快照"]
  end

  subgraph Actions["写入与管理动作"]
    G["Web「+ 再生成一套」/\nCLI derive xhs / apply"] -->|"追加新 Run + 设为激活"| B
    B -->|"同步当前激活项"| A
    E["保存修改 / 单页重设计 / Tweaks"] -->|"更新当前激活 Run"| B
    S["切换当前版本 / 删除单版"] --> B
  end

  subgraph Canvas["小红书自由画布 (client/derive.jsx)"]
    M1["单行 / 网格 / 单页模式\n渲染当前激活 Run + 右侧检查器精修"]
    M2["对比模式 (最多 4 套同屏)\n每套一行上下并排 + 独立主题变量渲染"]
    LB["大图预览 Lightbox\n← → 翻页 | ↑ ↓ 跨风格切同页"]
  end

  A --> M1
  B --> M2
  M2 --> LB
```

## 关键设计取舍

> [!IMPORTANT]
> **生成新风格时的交互变化（从「覆盖拦截」改为「无损新增版本」）**
> - **已保存版本**：引入历史记录后，旧版本连同手改内容完整保留在 `xhs-runs.json` 中，点击 **「+ 再生成一套」** 直接无损新增版本，不再弹覆盖拦截框（串推 `thread` 仍保持原有单槽位覆盖确认逻辑不变）。
> - **未保存本地草稿**：若当前激活版本在浏览器中有尚未点击「保存」的本地修改（`dirty === true`），点击生成新风格时会提示 **「保存当前版本并生成新风格」/「放弃未保存修改并生成」**。
> - **旧后台升级防呆**：若浏览器已加载新版前端而 DSH 后台进程尚未重启（服务端未透出 `article.xhsRuns`），画布顶部与确认弹窗直接提示按 `⌘Q` 完全退出 DSH 后重开，避免旧后台单槽位逻辑误覆盖当前版本。

> [!NOTE]
> **容量上限与同屏性能边界**
> - **单篇保留上限**：每篇稿件最多保留 **12 套**小红书生成记录（足以覆盖全部 10 套内置视觉风格 + 自定义风格）。超出 12 套时自动淘汰最早的一套非当前激活且未手改版本（若均手改则淘汰最早的非激活版本）。
> - **同屏比对上限**：无限画布「对比」模式最多同时挂载 **4 套**，默认勾选包含当前激活版本在内的最新 4 套，可在对比顶栏自由勾选切换参比版本；非当前激活行以只读轻量模式渲染（不挂载 DOM 选区标注与图层树计算），保证缩放拖拽流畅。

---

## 改动清单

### 1. 存储分片与副本清理层

#### [MODIFY] `src/store.js`
- 在 `Store.hashes(article)` 中解构 `{ history = [], xhsRuns, ...body } = article`，单独计算 `xhsRunsHash`。
- 在 `Store.load()` 中通过 `readJsonSafe` 读取 `articles/<id>/xhs-runs.json`：损坏或回退 `.bak` 时按 `history.json` 规范记入 `this.problems`；仅在非空数组时挂载 `article.xhsRuns`，保持无小红书记录稿件对象结构零变化。
- 在 `Store.persist(state)` 中按需原子写入 `xhs-runs.json`；删空时自动清理 `xhs-runs.json` 与 `xhs-runs.json.bak`。

#### [MODIFY] `src/duplicate-article.js`
- 在 `duplicateArticle()` 清理列表加入 `'xhsRuns'` 与 `'xhsError'`，确保创建稿件副本重置 `derivatives: {}` 时同步清空原稿的小红书历史记录。

---

### 2. 小红书历史模型、派生核心逻辑与服务端路由

#### [MODIFY] `src/xhs-style-kits.js`
- 新增 `resolveXhsRunStyleMeta({ designPrompt, artDirection })`：按预设精确匹配 → 内置 Style Kit 正则匹配 → 自定义提示词摘要 → `AI 定制 · genre` / `自由发挥` 顺序推断 `{ styleId, styleLabel }`。

#### [MODIFY] `src/derive-shared.js`
- 在 `DERIVE_LIMITS.xhs` 新增 `maxRuns: 12` 与 `maxCompareRuns: 4`。

#### [MODIFY] `src/derive.js`
- 新增 `xhsRunsOf(article)`、`ensureXhsRuns(article)`、`pruneXhsRuns(...)`、`upsertXhsRun(...)`、`syncActiveXhsRun(article)` 与 `xhsRunsView(article)`，自动兼容升级前仅存在 `article.derivatives.xhs` 的老稿件。
- `generateDerivative`（`platform === 'xhs'`）与 `applyXhsDerivative` 改为无损追加带唯一 `id`（`newId('xr')`）的版本并激活；Stage 1 报错不触碰既有历史。
- `updateDerivative`（`platform === 'xhs'`）与 `redesignXhsCard` 同步回写 `article.xhsRuns` 中对应激活版本。
- 新增 `selectXhsRun(store, { id, runId })` 与 `deleteXhsRun(store, { id, runId })`（删除激活版自动回退至最新剩余版，删空则清空 `derivatives.xhs` 与 `xhsRuns`）；`deleteDerivative`（`xhs`）清空全部版本。

#### [MODIFY] `src/host.js`
- `view(article, ...)` 新增透出 `xhsRuns: xhsRunsView(article)`。
- `derive/generate` 放行小红书已手改版本的无损生成（保留串推 `thread` 的 409 `edited` 保护）。
- 新增 `POST derive/xhs/select` 与 `POST derive/xhs/delete-run`（含 `deriveJobs` 409 并发互斥锁），`derive/delete` 对小红书同步加并发锁保护。

#### [MODIFY] `src/cli.js`
- 新增 `dsh-xiaoyue-write-flow derive xhs history <articleId>`、`dsh-xiaoyue-write-flow derive xhs use <articleId> <runId>` 与 `derive xhs render <articleId> --run <runId>`。
- `derive xhs` 与 `derive xhs apply` 的 `--json` 输出保持 `id` 为稿件 ID，新增 `runId` 字段标识本次生成的版本 ID。

---

### 3. 前端草稿模型、状态动作与无限画布比对界面

#### [MODIFY] `client/derive-draft-model.js`
- `deriveDraftKey(articleId, platform, runId)` 对小红书按 `articleId:xhs:runId` 隔离本地草稿；新增 `hasUnsavedPlatformDraft` 与 `resolveComparedXhsRuns`。
- `shouldConfirmDeriveAction` 对 `platform === 'xhs'` 的生成操作仅在本地 `dirty === true` 时触发 `unsaved-before-new-run` 保存询问。

#### [MODIFY] `client/state.js`
- `setDeriveDraft` / `clearDeriveDraft` / `saveDerivative` / `redesignXhsCard` / `generateDerivative` 支持按 `runId` 定位草稿；新增 `clearPlatformDeriveDrafts`、`selectXhsRun` 与 `deleteXhsRun`。

#### [MODIFY] `client/derive.jsx` & `client/styles.css`
- 顶栏新增 `对比 (N)` 视图模式、`版本 X/N · 风格名` 历史管理浮层、`+ 再生成一套` 无损生成按钮，以及多版本场景下的「仅删除当前版本 / 清空全部 N 套」分流弹窗。
- 无限画布 `compare` 模式按「每套一行」上下并排渲染最多 4 套风格，每行使用各自独立的主题配色变量与背景氛围装饰，支持行内快捷切换、复制文案、打包 `.zip`、单张下载与 `0` 键适配居中。
- Lightbox 大图预览新增版本切换胶囊与 `↑` / `↓` 快捷键，支持保持页码不变跨风格秒切同页。
- 针对旧后台未重启场景（`!Array.isArray(article.xhsRuns)`）增加画布横幅与弹窗防呆提示。

---

## 边界场景与验证要点

1. **Stage 1 生成失败不污染历史**：已有版本 1 时生成版本 2 若 Stage 1 报错 502，`derivatives.xhs` 与 `xhsRuns` 保持版本 1 原封不动。
2. **存量单槽位零感升级**：升级前已存在手改 `derivatives.xhs` 但无 `xhs-runs.json` 的老稿件自动归档为第 1 版；从未生成过小红书的稿件不产生 `xhs-runs.json`。
3. **多主题同屏样式隔离**：对比模式各行独立计算 `themeVars` 与 Shadow DOM 样式，修改当前版本配色不串染其他行。
4. **删除激活版自动回退与删空清理**：删除非激活版不改当前指针；删除激活版回退到最新剩余版；删空时清除 `derivatives.xhs` 并移除 `xhs-runs.json`。
5. **异步精绘期间 409 并发保护**：`xhsJob` 运行期间调用 `select` / `delete-run` / `delete` 返回 409。

### 自动化测试与构建命令
```bash
node --test test/store.test.js test/duplicate-article.test.js test/derive.test.js test/derive-routes.test.js test/derive-draft-model.test.js test/cli.test.js
npm test
npm run build
```

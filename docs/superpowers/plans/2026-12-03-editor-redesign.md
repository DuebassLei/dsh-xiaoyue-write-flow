# 稿面重设计 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把稿面改成和其他五页一致的现代极简风格：一行顶栏、一张白纸、纸边一行小字的批注、没有蓝色和卡片的右栏。三栏结构和全部功能不变。

**Architecture:** 纯前端，分五步做：

1. 在新文件 `client/paper-model.js` 写纯函数（状态按钮、下一处跳转、模型标签、批注状态文字），配单测。
2. 顶栏、三栏外壳、对话栏、横幅。
3. 稿纸和纸边批注。
4. 右栏通用规则、文章页、配图页。
5. 质检页，然后清理死 CSS、整体检查。

**Tech Stack:** React 18、esbuild、纯 CSS（`client/styles.css`）、`node:test`。

**Spec:** `docs/superpowers/specs/2026-12-03-editor-redesign-design.md`（原型 https://claude.ai/artifact/5ayByrqxNHGjS7Ho3tsqzx ）。§9 是审读后补的决定，和正文冲突时以 §9 为准。

## Global Constraints

- **只改前端**：不改 `src/`、host 路由、CLI、数据结构。不改段落编辑器、插入组件和任何弹窗的内部。不改稿纸里正文的排版样式（`is-neo` 主题）。正文列宽 460px 不变。
- **颜色**：稿面外壳只用 `--bg --ink --ink2 --line --card --hover --bad --ok --primary --on-primary` 和 `--calm-*`。稿面范围内不用 `--accent` / `--accent-soft`。稿纸用 `--paper*`，深色主题下保持浅色。
- **衬线** `var(--dh-serif)`：只用于稿纸标题和质检页的一句话结论。
- **按钮只有三种**：黑底主按钮、文字按钮（`--ink` 或 `--ink2`）、36×36 图标按钮（圆角 10px）。右栏每页黑底按钮按 spec §9.1。
- **类名**：新类名用 `ws-pp-` 前缀。改的是现有组件时可以沿用旧类名，只改规则。
- **全站共用类**（`ws-btn`、`ws-link`、`ws-pane-title`、`ws-sec`、`ws-tabs`、`ws-banner`）只能在稿面祖先下覆盖（`.ws-top`、`.ws-body`、`.ws-side`、`.ws-chat`），不能改全局规则。
- **`MoreMenu`** 从 `client/style-row.jsx` 导入，不改它，也不复制一份。
- **删 CSS**：用精确类名匹配确认没人引用再删。`-` 也算类名的一部分，不能用 `grep -w`；要检查 `client/` 下所有 `.jsx`/`.js`，包括拼接出来的类名（如 `` `is-${x}` ``）。
- **功能**：不加新功能；spec §6.4 的清单一项不少。
- **打包**：每个改 UI 的任务都要跑 `npm run build`，并把 `dist/client.js` 一起提交。
- **测试**：`npm test` 全过。当前基线是 720 pass / 0 fail / 1 skipped（721 个）。
- **提交信息**：结尾加 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。
- **浏览器检查**：用预览 http://localhost:4180（launch 名 `dsh-xiaoyue-write-flow-editor`）。
  - worktree 的 `.dev` 有测试数据（文章「Cursor 2.0 实测：多文件重构到底快了多少」有 2 段 `flag`），不提交 `.dev`。
  - 改动 `.dev` 前先备份，检查完逐字节还原。需要假数据时，优先在页面里临时拦截 `fetch`，不改 `.dev`。
  - 检查宽度用 1440×900、1080、375。页面没有 viewport meta：做 375px 检查时，用 JS 临时插入 `<meta name="viewport" content="width=device-width,initial-scale=1">`。

## Review Focus

1. **窄宽度下的顶栏**：1080 和 375 宽时，顶栏有状态按钮、模型告警、未保存菜单、`···` 一起出现，标题又很长。应当换行而不是横向滚动，标题省略号截断，`···` 菜单不出视口。由 T2 的浏览器检查覆盖（临时拦截 `fetch` 造出模型告警）。
2. **DSH 宿主**：模型标签、提示文字逐字照旧，`data.model` 为空告警，`modelOk === false` 告警。由 T1 的单测覆盖。
3. **跳下一处到底**：当前位置在最后一个待处理段之后、当前位置不在任何段上、没有待处理段。应当从头绕回或什么都不做，不报错。由 T1 的 `nextFlaggedId` 单测覆盖。
4. **深色主题**：外壳跟着变暗，稿纸和纸里的段号、批注仍可读，跳转暖色底不变成脏灰。由 T3 的浏览器检查覆盖（在根元素上临时切深色 token）。
5. **任务进行中**：正在写正文（没有段落）、批量处理中、单段改写中。状态按钮不出现或照常可点；批注显示「正在改写这一段…」；「一键处理」显示进度和停止。由 T1 单测（没有正文返回 `null`）和 T5 浏览器检查覆盖。

---

### Task 1: `paper-model.js` 纯函数

**Files:**
- Create: `client/paper-model.js`
- Test: `test/paper-model.test.js`

**Interfaces:**
- Produces（后面的任务都从这里导入）:
  - `paperStatus(article) => { tone: 'bad'|'muted'|'ok', text: string, label: string, action: 'next'|'quality'|'article' } | null`
  - `nextFlaggedId(blocks, fromId) => string | null`
  - `modelLabel(data, host) => { label: string, title: string, warn: boolean, warnText: string }`。`host` 形状是 `{ kind: 'dsh' }`。
  - `noteLabel(check) => string`

- [ ] **Step 1: 写失败的测试** `test/paper-model.test.js`（`node:test` + `node:assert/strict`，写法同 `test/skills-model.test.js`）

  `paperStatus`：按 spec §4.1.1 表格顺序，每行一个用例。造数据用小工厂：

  ```js
  const blk = (status, extra = {}) => ({ id: Math.random().toString(36).slice(2), text: 'x', check: status ? { status, ...extra } : undefined })
  const art = (o = {}) => ({ title: 'T', blocks: [blk()], zhuque: { round: 1 }, preflight: { counts: { blocking: 0 } }, ...o })
  ```

  断言（`text` 和 `label` 逐字）：
  - `art({ blocks: [] })` → `null`
  - 2 段 `flag`，另有 1 段 `fixed`、阻断 1、没标题 → `{ tone: 'bad', text: '2 段待处理', label: '2 段待处理，跳到下一处', action: 'next' }`
  - 没有 `flag`，阻断 1 → `{ tone: 'bad', text: '1 处发布阻断', label: '1 处发布阻断，打开质检', action: 'quality' }`
  - 没有 `flag` 和阻断，1 段 `fixed` → `{ tone: 'muted', text: '1 段待复测', label: '1 段待复测，打开质检', action: 'quality' }`
  - 以上都没有，`title: ''` → `{ tone: 'muted', text: '还没有标题', label: '还没有标题，打开文章信息', action: 'article' }`
  - 以上都没有，`zhuque: { round: 0 }` → `{ tone: 'muted', text: '还没质检', label: '还没质检，打开质检', action: 'quality' }`
  - `zhuque` 缺失时按 `round: 0` 处理 → 同上
  - `preflight` 缺失时阻断按 0 处理
  - 都没有 → `{ tone: 'ok', text: '质检通过', label: '质检通过，打开质检', action: 'quality' }`

  `nextFlaggedId`：段落 `a b c d e`，其中 `b`、`d` 是 `flag`。
  - `fromId = null` → `'b'`；`fromId = 'a'` → `'b'`；`fromId = 'b'` → `'d'`；`fromId = 'c'` → `'d'`
  - `fromId = 'd'` → `'b'`；`fromId = 'e'` → `'b'`（绕回）
  - `fromId = '不存在'` → `'b'`
  - 没有 `flag` 段 → `null`

  `modelLabel`：DSH 宿主（`{ kind: 'dsh' }`）：
  - `{ model: 'deepseek-v4-pro' }` → `label: 'deepseek-v4-pro'`，`title: '跟随 DeepSeek Harness 默认模型，点击切换'`，`warn: false`
  - `{ model: 'x', modelPinned: true }` → `title: '插件指定的模型，点击切换'`
  - `{ model: 'x', modelError: 'boom' }` → `title: '上次调用失败：boom'`
  - `{ model: '' }` → `label: '选择模型'`，`warn: true`，`warnText: '选择模型'`
  - `{ model: 'x', modelOk: false }` → `warn: true`，`warnText: '模型不可用'`
  - `{ model: '', modelOk: false }` → `warn: true`，`warnText: '模型不可用'`

  `title` 的原文从 `client/app.jsx` 的 `ModelButton` 逐字复制进测试。

  `noteLabel`：
  - `{ status: 'flag', level: 'suspect', source: 'api', score: 0.8 }` → `'疑似 AI · 80%'`
  - `{ status: 'flag', level: 'ai', source: 'api', score: 0.876 }` → `'AI 特征 · 88%'`
  - `{ status: 'flag', level: 'suspect', source: 'pdf', score: 0.72 }` → `'疑似 AI · 报告 0.72'`

- [ ] **Step 2: 跑测试，确认失败**

  Run: `node --test test/paper-model.test.js`
  Expected: FAIL（找不到模块 `../client/paper-model.js`）

- [ ] **Step 3: 实现 `client/paper-model.js`**

  纯 ES module，不 import React，也不 import `state.js` / `runtime.js`。`modelLabel` 的分支和文案从 `ModelButton` 原样搬过来，宿主信息走参数（当前为 `{ kind: 'dsh' }`）。`nextFlaggedId` 和 `PaperNavigation` 现在的 `next` 算法等价：按段序找 `fromId` 之后第一个 `flag`，找不到就取第一个 `flag`。

- [ ] **Step 4: 跑测试，确认通过；再跑全量**

  Run: `node --test test/paper-model.test.js && npm test`
  Expected: 新文件全过；全量 0 fail。

- [ ] **Step 5: 提交**

  ```bash
  git add client/paper-model.js test/paper-model.test.js
  git commit -m "feat(paper): status, next-pending, model label and note helpers"
  ```

---

### Task 2: 顶栏、三栏外壳、对话栏、横幅

**Files:**
- Modify: `client/app.jsx`（`PaperModule`、`PaperNavigation`、`Steps`、`ModelButton`、`ChatPane`、`ICONS`）
- Modify: `client/styles.css`
- Rebuild: `dist/client.js`

**Interfaces:**
- Consumes: T1 的 `paperStatus`、`nextFlaggedId`、`modelLabel`；`client/style-row.jsx` 的 `MoreMenu({ label, items, triggerRef })`，`items` 是 `{ label, disabled?, onSelect }[]`。
- Produces: 无（后续任务不依赖这里的新组件）。

- [ ] **Step 1: 改顶栏 JSX**（spec §4.1、§9.2、§9.3、§9.8）
  - 删除 `Steps` 组件和它的调用。
  - **状态按钮**：写在 `PaperModule` 里（或拆成小组件，自定），渲染在 `Switcher` 之后。
    - 用 `paperStatus(article)` 渲染：`<button className="ws-pp-status" aria-label={label}>` 里一个 `ws-pp-dot is-{tone}` 加文字。
    - 点击：`action === 'next'` 时，先算 `nextFlaggedId(article.blocks, reviewTarget ?? editing ?? lastParagraph(article.id))`；不在稿面视图就先 `openArticleView(article, 'paper')`；再 `jumpToReview(id, true)`。
      - 从其他视图切回来时，稿纸要下一帧才渲染。所以跳转要放进 `requestAnimationFrame`，否则找不到段落 DOM。
      - T2 的浏览器检查要覆盖这一点。
    - `action === 'quality'` 时，复用现在的 `openQuality`；`action === 'article'` 时，同样的写法，切到 `'article'` 标签。
  - **`PaperNavigation`**：
    - 删掉「下一处待处理」按钮。
    - 「正文目录」的 `<summary>` 改成图标按钮，`aria-label` 和 `title` 都是「正文目录」，图标是新加的 `ICONS.list`：`'M6 4h7.5M6 8h7.5M6 12h7.5M2.5 4h.01M2.5 8h.01M2.5 12h.01'`。
    - 「接着改第 N 段」保留，改成文字按钮（`ws-pp-text-btn`）。
    - 目录图标要排进右侧图标组（查找左边），「接着改」留在状态按钮后面。若一个组件放不进两处，就拆成两个组件，行为不变。
  - **`UnsavedParagraphs`**：触发按钮换成文字按钮类，菜单不变。
  - **右侧**依次是：视图切换（不变）、目录、查找、撤销、对话开关、模型告警、`···`。
    - 删掉 `ModelButton` 组件、设置齿轮、「改稿对比」文字按钮。
    - `···` 是 `<MoreMenu label="稿面更多操作" items={…} />`。
      - `items`：`canUndo` 时第一项「改稿对比」（`disabled: Boolean(article.job)`，打开 `dialog: 'revisions'`）；然后 `改稿模型 · ${label}`（打开 `dialog: 'model'`）；最后「设置」（打开 `dialog: 'settings'`）。
      - `label` 来自 `modelLabel(data, { kind: 'dsh' })`。
  - **模型告警**：`warn` 时渲染 `<button className="ws-pp-warn" title={title}>{warnText}</button>`，点了打开模型弹窗。
  - **`ICONS`** 加 `list` 和 `up: 'M4 10l4-4 4 4'`（T5 用）。

- [ ] **Step 2: 改对话栏 JSX**（spec §4.5）：只在必要时改类名，文案和逻辑不动。回执里的「撤销」保持 `ws-link`，由 CSS 改成正文色。

- [ ] **Step 3: 写 CSS**
  - **`.ws-top`**：背景 `--bg`，最小高 56px，左右内边距 20px / 16px（左边仍保留 `--dsh-frame-leading-clearance` 的 `max()` 计算），`flex-wrap: wrap`。
  - **`.ws-pp-status`**：高 32px，内边距 0 10px，字号 13px，`--ink2`，悬停 `--hover`，圆角 8px，间距 8px。
  - **`.ws-pp-dot`**：6px 圆点。`is-bad` 用 `--bad`，`is-muted` 用 `--ink2`，`is-ok` 用 `--ok`。
  - **`.ws-pp-text-btn`**：同状态按钮，不带圆点。
  - **`.ws-pp-warn`**：同 `.ws-pp-text-btn`，颜色 `--bad`。
  - **图标按钮**：`.ws-top .ws-icon-btn` 36×36、圆角 10px，按下态（`aria-pressed=true`）用 `--hover` 底。`.ws-sk-more` 在 `.ws-top` 下同尺寸。
  - **三栏**：
    - `.ws-body` 列宽 300px / 1fr / 340px。收起、`no-chat`、`:has(.ws-layout)` 等组合里的 296 和 300 全部同步。
    - `.ws-chat-shell > .ws-chat` 宽度改 300px。
    - `.ws-chat`、`.ws-side` 背景透明。
  - **对话栏**：
    - `.ws-chat-chip`：无边框、高 32px、12px、`--ink2`、悬停 `--hover`。
    - `.ws-composer`：圆角 `--r-md`，`:focus-within` 时边框 `--ink2`。
    - `.ws-send`：36px 圆形。
    - `.ws-reply`：去边框和底色。
    - `.ws-chat .ws-link`：`--ink`、字重 500、悬停下划线。
  - **横幅**：`.ws-banner`、`.ws-transfer-banner`、协作监听条在稿面范围内的底色改 `--hover`。错误态不动。
  - 删除 `ws-stepper` 的全部规则（按 Global Constraints 的删法确认没人用）。`.ws-model*` 只在确认没有别处引用后删。

- [ ] **Step 4: 验证**
  - `npm test` 全过。
  - `npm run build` 成功。
  - 浏览器 1440×900 打开测试稿：
    - 顶栏一行，状态显示「2 段待处理」。点一次跳到第 1 段，再点跳到第 2 段，再点回到第 1 段。
    - `···` 三项都能打开对应弹窗。
    - 切到排版预览：状态按钮仍在，点它回到稿面并跳转。
  - 临时拦截 `fetch`，让 `modelOk` 为 `false`：告警按钮出现，点它打开模型弹窗。
  - 1080 和 375 宽：顶栏换行、无横向滚动（`document.documentElement.scrollWidth === clientWidth`），`···` 菜单在视口内。

- [ ] **Step 5: 提交**

  ```bash
  git add client/app.jsx client/styles.css dist/client.js
  git commit -m "feat(paper): one-line top bar with a single pending status and a more menu"
  ```

---

### Task 3: 稿纸和纸边批注

**Files:**
- Modify: `client/app.jsx`（`PaperModule` → `Paper` 传字数、`PaperTitle`、`Annotation`）
- Modify: `client/styles.css`
- Rebuild: 两个包

**Interfaces:**
- Consumes: T1 的 `noteLabel(check)`；`draft-home-model.js` 的 `readMinutes(chars)`（`app.jsx` 已导入）。
- Produces: 新类 `ws-note-btn`（T5 不依赖）。

- [ ] **Step 1: 改 JSX**（spec §4.3、§4.4、§9.6、§9.7）
  - **字数**：`PaperModule` 从 `data.articles.find(item => item.id === article.id)?.chars` 取字数，经 `Paper` 传给 `PaperTitle`。这和首页是同一个来源。
  - **`PaperTitle`**：标题下加一行 `<span className="ws-pp-paper-meta">{chars} 字 · 约 {readMinutes(chars)} 分钟读完</span>`。`chars` 取不到时不渲染这一行。编辑标题时也不渲染。
  - **`Annotation`**，各状态的状态行：
    - `flag`：`<p className="ws-note-title">{noteLabel(check)}</p>`，删掉 `ws-score` 那段。
    - `fixed`：「已改写，等下一轮检测」。
    - `pass`：对勾加「已通过」。
    - `kept`：「保留原样」。
    - 改写中：shimmer，不变。
  - **`Annotation` 的按钮**一律改成 `<button className="ws-note-btn">`；主动作再加 `is-main`：
    - `flag`：主动作是「改这段」；`worse && hasPrev` 时是「退回上一版」。
    - `fixed`：「退回上一版」是次动作，不加 `is-main`。
    - 「看改动」在 `previousText != null` 时于所有状态出现，与现在一致。
    - 禁用条件不变。

- [ ] **Step 2: 写 CSS**
  - **稿纸**：
    - `.ws-sheet.is-first` 和 `.is-last` 的圆角改成 `var(--calm-r-card)`，`is-first.is-last` 四角都改。
    - 删除 `.ws-sheet.is-flag` 的红竖线规则。`.ws-sheet.is-flag .ws-no` 用 `--bad`。
    - `.ws-row.is-review-target > .ws-sheet`：去掉蓝色 inset 阴影，背景 `color-mix(in srgb, var(--bad) 6%, #fff)`。`is-review-pulse` 的规则保留；若它依赖被删的阴影，改成同色背景闪一下。
  - **标题和字数**：标题元素（读 `PaperTitle` 确认类名）用 `font-family: var(--dh-serif)`、26px、字重 600。`.ws-pp-paper-meta`：12px，`--ink2`。
  - **批注**：
    - `.ws-note`：去掉边框、底色、内边距，`gap: 2px`。
    - `.ws-note.is-flag .ws-note-title` 用 `--bad`；`.ws-note-title` 12px，字重 400。
    - `.ws-note-text`：12px，`--ink2`。
    - `.ws-note-actions`：`gap: 12px`。
    - `.ws-note-btn`：最小高 32px，无边框，透明底，13px，`--ink2`，悬停下划线（offset 3px）。`.is-main` 用 `--ink`、字重 500。`:disabled` 透明度 .5。
  - **续写一段**：`.ws-paper-append` 改成无边框文字按钮，`--ink2`，悬停 `--hover`。
  - **触屏**：`@media (hover: none)` 下 `.ws-edge-edit span + span` 常显（opacity 1、transform none），段号数字隐藏。
  - **620px 以下**：批注落到段落下方时，左边与正文对齐（左内边距等于 `.ws-sheet` 的左内边距 34px）。

- [ ] **Step 3: 验证**
  - `npm test` 全过；两个包打包成功。
  - 1440 宽打开测试稿：
    - 两段批注是「疑似 AI · 80%」加「改这段 / 保留」文字按钮，段号红色。
    - 标题是衬线字，下面一行字数，且与首页卡片上的字数一致。
    - 点状态按钮跳到第 1 段：整片纸有淡暖色，闪一下。
  - 375 宽：批注在段落下方，左对齐，无横向滚动。
  - **深色主题**：在 `.ws-root` 上临时设 `--dsw-alias-bg-base: #1b1b1a; --dsw-alias-label-primary: #eee; --dsw-alias-label-secondary: #aaa; --dsw-alias-border-l2: #333`。确认：
    - 稿纸仍是白底深字。
    - 纸外的批注文字可读（`--bad` 在深底上对比度 ≥ 3:1；不够时只在深色下把批注状态色提亮，记进报告）。
    - 验完撤掉临时样式。

- [ ] **Step 4: 提交**

  ```bash
  git add client/app.jsx client/styles.css dist/client.js
  git commit -m "feat(paper): one quiet sheet with text-only margin notes"
  ```

---

### Task 4: 右栏通用规则、文章页、配图页

**Files:**
- Modify: `client/app.jsx`（`SidePane`、`ArticleInfoPane`、`ArticleSummaryEditor`）
- Modify: `client/insights-context.jsx`（`InsightsContextCard`）
- Modify: `client/styles.css`
- Rebuild: 两个包

**Interfaces:**
- Consumes: 无。
- Produces: 右栏范围的通用 CSS 覆盖（`.ws-side .ws-link`、`.ws-side .ws-btn`、`.ws-side .ws-pane-title`）。T5 依赖它们，不再重复写。

- [ ] **Step 1: 改 JSX**（spec §4.6、§4.6.1、§9.1）
  - **`SidePane`**：质检数量改成 `<span className="ws-pp-tab-count">`，计算方式不变。
  - **`ArticleInfoPane`** 的渲染顺序：
    1. 标题区块：标题改成「标题」，加一行字数 `{article.title.length} 字`；没有标题时不显示字数。
    2. 摘要。
    3. 小节英文副标题。
    4. `SourceBagCard`。
    5. `InsightsContextCard`。
    6. 「更多操作」。

    摘要从标题区块里拿出来，成为独立区块（外层包一个 `ws-sec`）。为了让「更多操作」在最后，它要从标题区块里移出来，放在最后单独一个区块。
  - **`ArticleSummaryEditor`**：标签「文章摘要」改为「摘要」。编辑态的「保存」保持 `is-primary`。
  - **`InsightsContextCard`**：
    - 「这篇要试」：每条正文加 `ws-pp-clamp` 类（3 行截断）。正文超出时（自定判断方法，spec §8）在动作行最前面加「展开」/「收起」文字按钮（`aria-expanded`），只控制这一条。
    - 「之前的结论」和「同题材读得最好的开头」合并成一个两列网格 `ws-pp-ctx-grid`：
      - 每条结论：左列是 `EXPERIMENT_RESULTS[item.result]`，右列是做法加来源。
      - 「读得最好」：左列写「读得最好」，右列是《标题》、`同题材 · 发表后 7 天阅读 N` 和引用段（`ws-pp-clamp`）。
      - 网格前保留小标题「之前的结论」；只有开头、没有结论时，小标题写「参考」。
    - `ws-ctx-result` 的彩色样式不再使用。
  - **配图页**：JSX 不改，全部靠 CSS（spec §4.6.2）。封面区块里如有 `is-primary` 的按钮（不算弹窗内），去掉 `is-primary`（spec §9.1）。

- [ ] **Step 2: 写 CSS**（只在 `.ws-side` 下）
  - **容器**：
    - `.ws-side-tabs`：内边距 14px 20px 0，去掉下边线。
    - `.ws-side-content`：内边距 0，`gap: 0`。
    - 每个直接子区块：内边距 20px，`border-bottom: 1px solid var(--line)`，最后一个不要。
  - **标题与数量**：
    - `.ws-side .ws-pane-title`：12px，字重 500，`--ink2`。
    - `.ws-pp-tab-count`：`--bad`，无底色，紧跟文字。
  - **按钮**：
    - `.ws-side .ws-link`：`--ink`，字重 500，13px，悬停下划线（offset 3px）。
    - `.ws-side .ws-btn:not(.is-primary)`：无边框，透明底，悬停 `--hover`，`--ink`。
    - `.ws-side .ws-btn.is-primary`：保持黑底。
  - **截断**：`.ws-pp-clamp`：`display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden`。展开时去掉这个类。
  - **两列网格**：`.ws-pp-ctx-grid`：`grid-template-columns: 64px minmax(0, 1fr)`，`gap: 12px`，上方 1px 细线（`#ececea` 换成 `--line`），左列 12px `--ink2`。
  - 删除不再使用的 `ws-ctx-result*`、`ws-side-count` 规则（按删法确认）。

- [ ] **Step 3: 验证**
  - `npm test` 全过；两个包打包成功。
  - 1440 宽，文章页：
    - 顺序是标题、摘要、本篇带着什么。
    - 「这篇要试」3 行加「展开」，点开全文，再点收起。
    - 右栏里没有任何蓝字（`getComputedStyle` 扫 `.ws-side` 下所有元素的 `color`，不能等于 `--accent` 的计算值）。
    - 摘要能编辑、保存、Esc 取消。
  - 配图页：三个区块用细线分隔，只有「生成一张卡片」是黑底。
  - 375 宽无横向滚动。

- [ ] **Step 4: 提交**

  ```bash
  git add client/app.jsx client/insights-context.jsx client/styles.css dist/client.js
  git commit -m "feat(paper): calm side pane with article facts first"
  ```

---

### Task 5: 质检页、清理、整体检查

**Files:**
- Modify: `client/app.jsx`（`QualityPane`、`FixAll`、`ReviewQueue`、`PreflightPane`）
- Modify: `client/styles.css`
- Rebuild: 两个包

**Interfaces:**
- Consumes: T4 的右栏通用 CSS；T2 加的 `ICONS.up`、`ICONS.down`。
- Produces: 无。

- [ ] **Step 1: 改 JSX**（spec §4.6.3、§9.1、§9.5）
  - **`QualityPane`**：先渲染 AI 检测区块，再渲染 `PreflightPane`。
  - **AI 检测区块**，从上到下：
    1. 标题：`AI 味检测 · 朱雀第 N 轮` / `AI 味检测 · 朱雀`。
    2. **一句话结论** `<p className="ws-pp-verdict">`，文案按 spec §4.6.3。
    3. **按钮**：
       - `article.fixPlan?.count` 时，`FixAll` 的「一键处理 N 段」加 `is-primary is-wide`，检测按钮（`ready` 时）去掉 `is-primary`，放在 `FixAll` 后面。
       - 否则检测按钮保持 `is-primary is-wide`。
       - 批量进行中，`FixAll` 的进度和停止不变。
    4. 总体占比和口径说明。
    5. `ReviewQueue`。
    6. 没配 Key 的一行提示：「还没设朱雀 API Key，现在要手动上传报告。」加「去设置」。
    7. 手动上传 `<details>`：去掉 `open={!ready}`，默认折叠。
    8. 「不保证具体分数，结果以朱雀为准。」
  - **`ReviewQueue`**：
    - 标题「待处理」，不显示数量。
    - 上一处、下一处改成 `ws-icon-btn`：`<Icon name="up" />`、`<Icon name="down" />`，`aria-label` 分别是「上一处」「下一处」，32×32。
    - 每行一个按钮：
      - `aria-label` 和 `title` 是 `第 N 段，{状态}`。
      - 里面两列：`第 N 段`（类 `is-retest` 或 `is-flag`）和单行摘录。
      - 状态文字不再单独渲染。
  - **`PreflightPane`**：
    - 标题「发布体检 · 本地检查」，去掉 `ws-preflight-badge`。右上角「提醒词」（`ws-link`，打开原来的设置页）。
    - 通过时：对勾加「没发现明显的发布风险」，下一行 `标题 N 字 · 正文 N 字。仅供人工复核，不代表微信审核结论。`
    - 有问题时：计数改成一行文字，例如 `阻断 1 · 提醒 2 · 提示 1`，只列大于 0 的项。阻断数字包在 `ws-pp-bad` 里。条目列表不变。
    - 原来底部的免责声明在通过时并进上面那行；有问题时单独保留一行。
    - 未保存提示保留。

- [ ] **Step 2: 写 CSS**（在 `.ws-side` 下）
  - `.ws-pp-verdict`：`var(--dh-serif)`，20px，字重 500，行高 1.4。
  - `.ws-review-item`：
    - 两列网格 `44px minmax(0, 1fr)`，内边距 10px，左右外边距 -10px，圆角 10px，无边框，透明底，悬停 `--hover`。
    - `[aria-current=true]` 用 `--hover`。
    - 摘录单行省略。
    - `.is-flag` 用 `--bad`，`.is-retest` 用 `--ink2`，字号 12px。
  - **体检条目**：
    - `.ws-preflight-item`：去掉左侧色条和底色，条目之间用 1px `--line` 分隔。
    - 严重程度文字：阻断 `--bad`，其他 `--ink2`。
    - `.ws-pp-bad`：`--bad`。
  - `.ws-round`、`.ws-preflight-badge`、`.ws-preflight-pill*` 等不再使用的类，按删法确认后删除。

- [ ] **Step 3: 全面清理**
  - 本分支改动过的组件里，不再被引用的旧类名，逐个按 Global Constraints 的删法确认后删除：`ws-stepper`、`ws-model`、`ws-score`、`ws-side-count`、`ws-preflight-badge`、`ws-preflight-pill`、`ws-ctx-result` 等（T2–T4 已删的跳过）。
  - 在稿面相关 JSX（`PaperModule` 及其子组件、`insights-context.jsx`）里检查：已不再引用 `--accent`、`--accent-soft`（`grep`）。用这两个变量的 CSS 规则，如果只服务稿面，就改掉。

- [ ] **Step 4: 整体验证**
  - `npm test` 全过；两个包打包成功；两个包在干净重建后与提交的字节一致。
  - **1440 宽，质检页**：
    - 顺序是 AI 检测在上、体检在下。
    - 结论「2 段待处理」。
    - 只有一个黑底按钮。
    - 待处理两行，当前行有灰底；上下箭头能切换，稿纸跟着跳。
    - 手动上传默认折叠，展开后三步都在，能复制检测文本。
  - **临时拦截 `fetch`**，依次造出以下数据，各看一眼文案：
    - 没有 `flag`，1 段 `fixed`
    - 体检有阻断项
    - 朱雀没检测过
  - 1080 和 375 宽无横向滚动。
  - **对照 spec §6.4**：功能清单逐项点一遍，在报告里列出哪些实际点过、哪些只读了代码。

- [ ] **Step 5: 提交**

  ```bash
  git add client/app.jsx client/styles.css dist/client.js
  git commit -m "feat(paper): quality tab leads with what is pending; drop dead paper CSS"
  ```

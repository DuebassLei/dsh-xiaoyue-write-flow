# 排版预览重设计 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 排版预览在小钥写作工作流里只剩「中间预览 + 右边一栏」，全部排版设置和复制推送收进右栏，视觉与稿面一致，复制出的内容逐字节不变。

**Architecture:** 排版引擎生成的页面在小钥写作工作流嵌入时（服务端带 `studioOptions`）输出 `<body class="studio-embedded">`，隐藏自带工具条和右栏，并暴露同步的 `window.studioLayout` 接口。小钥写作工作流的新 React 组件 `LayoutPanel` 通过同源 iframe 调用这个接口读风格、配色、自查，取要复制的 HTML，再用 `state.js` 的复制函数在外层文档写剪贴板。单独打开的页面不变。

**Tech Stack:** React 18 + esbuild，纯 CSS（`client/styles.css`），node:test。

**Spec:** `docs/superpowers/specs/2026-12-03-layout-redesign-design.md`

## Global Constraints

- 视觉 token 只用 `--bg --ink --ink2 --line --card --hover --bad --ok --primary --on-primary` 和 `--calm-*`；稿面范围内（含排版预览外壳）不新增 `--accent` / `--accent-soft`。
- 新样式类以 `ws-lp-` 开头。
- 选中态：`border: 1px solid var(--ink)`，`background: var(--hover)`，`font-weight: 600`；未选：`1px solid var(--line)`，`var(--card)` 底。
- 右栏宽 `340px`，段间 `1px var(--line)`，段内上下 `20px`、左右 `20px`，小标题 `13px / 600`。
- 「复制全文到公众号」是唯一主按钮：高 44px，`--primary` 底，`--on-primary` 字，圆角 10px。
- 嵌入页画布背景 `#f4f4f2`；`.phone` `max-width: 600px`，`border: 1px solid #e6e6e3`，`border-radius: 16px`，`background: #fff`，无阴影，`padding: 36px 30px 44px`。
- 复制出的 HTML、复制的 Markdown 与改动前逐字节一致；单独打开的页面（无 `studioOptions`）外观、交互、文案不变。
- 不改排版引擎正文渲染、信息流卡片本身、一稿多发、窄屏断点（1080 / 620）。
- 每次改动 UI 都重新 `npm run build`，并提交 `dist/client.js`。
- 提交信息末尾：`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。

## Review Focus

1. **复制内容漂移**：同一篇文章，改动前后点「复制全文」「只复制横幅」「只复制正文」「复制 Markdown」，剪贴板内容必须完全相同。Task 1 用源码断言锁住「拼全文只有一处」，Task 4 在浏览器里比对改动前后的 HTML。
2. **重载窗口**：切文末标识、关注卡、配图框、横幅样式会让 iframe 卸载重建；期间右栏不能报错、按钮必须禁用、就绪后恢复。Task 4 在浏览器里逐个切换验证。
3. **拦截顺序**：头像非法且有「复制前确认」时，先出头像提示；「改用默认徽章直接复制」后仍要过确认。Task 4 的模型测试覆盖待执行动作的状态转换。
4. **窄屏和对话栏**：对话栏展开时 1100 宽，预览区不到 600，卡片收窄不出横向滚动；1024 / 375 宽右栏落到预览下方。Task 5 实测。
5. **深色主题**：预览区仍是浅色，右栏文字可读，色点选中圈可辨。Task 5 实测。

---

### Task 1: 排版页嵌入模式与 `studioLayout` 接口

**Files:**
- Modify: `vendor/layout/layout.js`（页面模板 CSS、`<body>`、脚本，约 1430–1700 行；`renderPage` 约 1704 行）
- Modify: `test/layout-golden.test.js`、`test/fixtures/layout-golden/expected.json`（只改 `page.bytes` 与 `page.sha256`）
- Create: `test/layout-embedded.test.js`

**Interfaces:**
- Produces（页面全局，嵌入与单独模式都有，供 Task 3/4 调用）：
  - `window.studioLayout.info()` → `{ styles: {id,name,desc}[], palettes: {id,name,color}[], style: string, theme: string, hasBanner: boolean, review: { before: string[], notes: string[], videos: string[], stats: string } }`
  - `window.studioLayout.select(style, theme)` → `Promise<boolean>`
  - `window.studioLayout.content(part, { fallback } = {})` → `{ html: string } | { error: 'avatar' }`；`part`：`null | 'banner' | 'body'`；同步
  - `window.studioLayout.markdown()` → `string`（`D.md`）；同步
  - `window.studioLayout.avatar()` → `string`；`setAvatar(url: string)` → `void`
  - `window.studioLayout.focusVideo(index: number)` → `void`
  - 页面在风格、配色、头像变化后向 `window.frameElement` 派发 `studio-layout-change`

- [ ] **Step 1: 写失败的测试** `test/layout-embedded.test.js`：
  - `renderPage('# 标题\n\n正文。', { name: 'a.md' }).html` 包含 `id="settings-toggle"`、`id="copy-all"`、`id="review-panel"`，且不匹配 `/<body class="studio-embedded">/`。
  - `renderPage(同上, { name: 'a.md', studioOptions: { banner: { style: 'none', choices: [], ready: false, warnings: [] }, followCard: false, layoutPreferences: null } }).html` 匹配 `/<\/style><\/head><body class="studio-embedded">/` 和 `/window\.studioLayout=/`。
  - 拼全文只有一处：页面源码里 `'<section style="margin:0 0 24px">'` 只出现一次（在 `fullHtml` 函数里），且 `copyAll`、`pushDraft`、`studioLayout.content` 三处都调用 `fullHtml(`（用正则数出现次数 ≥ 3 次调用 + 1 次定义）。
  - 嵌入模式不读写 `lq_layout_panel`、不读 `lq_layout_style` / `lq_layout_theme`：断言页面源码里这三个键的读取都被 `EMBED` 判断包住（用正则匹配 `EMBED?` 或 `!EMBED&&` 形式，按实现选定的写法断言）。

- [ ] **Step 2: 运行确认失败** `node --test test/layout-embedded.test.js`，预期 FAIL。

- [ ] **Step 3: 实现**（`vendor/layout/layout.js`）
  - `renderPage` 有 `studioOptions` 时把模板里的 `</style></head><body>` 换成 `</style></head><body class="studio-embedded">`。
  - 模板 CSS 追加 `body.studio-embedded` 规则：隐藏 `.bar`、`.settings`、`#m`、`#toast`、`#manual`；`.workbench` 单列；`.canvas` 背景 `#f4f4f2`、去掉点阵、`padding: 24px clamp(12px,3vw,32px) 96px`；`.phone` 按 Global Constraints。
  - 脚本：`const EMBED=document.body.classList.contains('studio-embedded')`。嵌入时初始 `style` / `theme` 只用 `D.default_style` / `D.default_theme`，不调 `toggleSettings` 的 localStorage 读写。
  - 抽出 `fullHtml(p)`（横幅包 `<section style="margin:0 0 24px">` + 正文），`copyAll`、`pushDraft` 改用它。
  - 抽出 `contentFor(part, fallback)`：头像校验逻辑同原 `need()`，非法时返回 `null` 并标记原因；原 `need()` 保留其提示行为，内部调用 `contentFor`。
  - 定义 `window.studioLayout`（Interfaces 所列）。`render()` 末尾和 `G` 的 input 事件后派发 `studio-layout-change`。

- [ ] **Step 4: 更新黄金值**：运行 `node --test test/layout-golden.test.js`，第一条用例会因整页 bytes/sha 变化失败；确认横幅用例全部通过后，把新值写进 `expected.json` 的 `page.bytes`、`page.sha256`（只改这两项），再跑一次全绿。

- [ ] **Step 5: 跑全部测试** `npm test`，预期 0 fail。

- [ ] **Step 6: 提交**
```bash
git add vendor/layout/layout.js test/layout-embedded.test.js test/layout-golden.test.js test/fixtures/layout-golden/expected.json
git commit -m "feat(layout): embedded page mode with a studioLayout bridge"
```

### Task 2: 右栏文案模型与复制函数的失败回调

**Files:**
- Create: `client/layout-panel-model.js`, `test/layout-panel-model.test.js`
- Modify: `client/state.js`（`copyText`、`copyRichText`）

**Interfaces:**
- Consumes: Task 1 的 `info().review` 形状。
- Produces:
  - `reviewSummary(review | null)` → `{ text: string, dot: boolean, expandable: boolean, gate: boolean }`
  - `bannerStatus({ style, ready, warnings, making, failed })` → `{ text: string, title?: string, bad?: boolean, action: '生成' | '重新生成' | null }`
  - `subtitleStatus({ total, withSubtitle, generating })` → `{ text: string, action: '生成' | '补全' | '重生成' | null } | null`
  - `nextPending(pending, event)`：待执行动作状态机，`pending` 为 `null | { kind: 'copy' | 'draft', fallback: boolean }`；`event` 为 `{ type: 'request', kind, fallback, gate }` / `{ type: 'confirm' }` / `{ type: 'collapse' }`；返回 `{ pending, run: null | { kind, fallback } }`
  - `copyText(text, done, { onFail } = {})`、`copyRichText(html, done, { onFail } = {})`：传了 `onFail` 时失败调用它、不弹失败 toast

- [ ] **Step 1: 写失败的测试**（`test/layout-panel-model.test.js`），断言精确文案：
  - `reviewSummary(null)` → `{ text: '自查 · 排版好后再看', dot: false, expandable: false, gate: false }`
  - `reviewSummary({ before: ['a','b'], notes: [], videos: [], stats: '' })` → `text: '自查 · 2 处建议先看'`，`dot: true`，`expandable: true`，`gate: true`
  - `reviewSummary({ before: [], notes: [], videos: ['演示'], stats: '' })` → `text: '自查 · 1 处建议先看'`，`dot: true`，`gate: false`
  - `reviewSummary({ before: [], notes: ['x','y','z'], videos: [], stats: '' })` → `text: '自查 · 3 条排版提示'`，`dot: false`，`expandable: true`
  - `reviewSummary({ before: [], notes: [], videos: [], stats: '' })` → `text: '自查 · 没有要处理的'`，`expandable: false`
  - `bannerStatus` 五种：`{style:'none'}` → `{ text: '', action: null }`；making → `'正在生成横幅…'`, `action: null`；failed → `'横幅没做出来'`, `bad: true`, `action: '重新生成'`；ready 且 warnings `['w1','w2']` → `'有 2 处字数提醒'`, `title: 'w1\nw2'`, `action: '重新生成'`；ready 无 warnings → `'已生成'`, `'重新生成'`；未 ready → `'待生成'`, `'生成'`
  - `subtitleStatus({ total: 0 })` → `null`；`{total:3, withSubtitle:0}` → `'3 个小节，还没有副标题'`, `'生成'`；`{3,2}` → `'2 / 3 节有副标题'`, `'补全'`；`{3,3}` → `'3 节都有副标题'`, `'重生成'`；`generating: true` → `'正在生成…'`, `null`
  - `nextPending`：无 gate 的 request 直接 `run`；有 gate 的 request 记下 pending 不 run；confirm 返回 run 并清空；collapse 清空不 run；`fallback: true` 在 pending 中保留到 confirm。

- [ ] **Step 2: 运行确认失败** `node --test test/layout-panel-model.test.js`。

- [ ] **Step 3: 实现** `client/layout-panel-model.js`（纯函数，无 React），并给 `state.js` 两个复制函数加第三个可选参数；现有调用方不传，行为不变。

- [ ] **Step 4: 运行通过** 同上命令，然后 `npm test`。

- [ ] **Step 5: 提交**
```bash
git add client/layout-panel-model.js test/layout-panel-model.test.js client/state.js
git commit -m "feat(layout): panel copy model and copy failure callbacks"
```

### Task 3: 两列布局与右栏设置段

**Files:**
- Create: `client/layout-panel.jsx`
- Modify: `client/app.jsx`（`LayoutView`；删除 `BannerBar` 若无别处使用）、`client/feed-preview.jsx`（新增 `lead` 属性）、`client/styles.css`

**Interfaces:**
- Consumes: Task 1 `studioLayout`；Task 2 `bannerStatus`、`subtitleStatus`。
- Produces: `LayoutPanel({ article, frameRef, info, ready, onSelect })`（Task 4 在其顶部加「发出去」段和自查）；`LayoutView` 持有 `info`（最近一次成功读取）和 `ready`（当前 iframe 是否就绪）。

- [ ] **Step 1: 布局**：`.ws-layout` 改为两列 `minmax(0,1fr) 340px`；预览区顶部一行（600 宽居中）放模式切换（`SlidingTabs`，「正文 / 信息流卡片」）和右侧说明「贴进公众号后就是这样」；删掉 `.ws-layout-modebar` 整条和 `!enhanced` 的 `BannerBar` 分支、旧 `<details>自查报告` 分支。信息流模式下 iframe 只隐藏不卸载，`FeedCardPreview` 收到 `lead={模式切换}`，渲染在它工具条最左。

- [ ] **Step 2: 右栏设置段**（按 spec §4.3 的 2–8 段，文案、列数、尺寸照抄）：正文风格、配色（5 列色点，`role="radio"`，选中外圈 `2px solid var(--ink)` + `inset 0 0 0 2px var(--bg)`）、开头横幅（`bannerStatus` 的文案与动作）、配图框（「跟随风格」/「索引标签卡」）、文末标识（「不加」/ 落日余晖 / 刊尾星印 / 余音终止符）、小节英文副标题（`subtitleStatus`）、文末关注卡开关、公众号头像（输入调 `setAvatar`，初值取 `avatar()`，「怎么拿」展开三步说明）。动作沿用现有 `act` 路径与参数；风格、配色走 `studioLayout.select`。

- [ ] **Step 3: 数据**：iframe `onLoad` 与 `studio-options-ready` 后调 `syncOptions`（保留）并读 `info()`；监听 `studio-layout-change` 重读。`info` 为空时风格、配色两段不渲染；`ready` 为假时这两段不可点。

- [ ] **Step 4: 构建并在浏览器看**：`npm run build`，打开 `dsh-xiaoyue-write-flow-editor` 预览（4180）进排版预览，逐项点风格、配色、横幅、配图框、文末标识、关注卡，确认预览更新、选中态正确。`npm test` 全绿。

- [ ] **Step 5: 提交**（含 `dist/client.js`，先跑 ）
```bash
git commit -m "feat(layout): two-column layout preview with a calm settings pane"
```

### Task 4: 发出去、自查拦截、反馈与重载状态

**Files:**
- Modify: `client/layout-panel.jsx`、`client/app.jsx`（`LayoutView` 的 iframe 事件转发）、`client/styles.css`

**Interfaces:**
- Consumes: Task 1 `content`、`markdown`、`focusVideo`；Task 2 `reviewSummary`、`nextPending`、`copyRichText` / `copyText` 的 `onFail`；Task 3 的 `LayoutPanel`、`info`、`ready`。

- [ ] **Step 1: 发出去段**（spec §4.3.1）：主按钮「复制全文到公众号」、次按钮「推送草稿箱」、`MoreMenu`（只复制横幅（`hasBanner` 为真才有）/ 只复制正文 / 复制 Markdown）。点击处理里不出现 `await` 直到剪贴板写入：先同步 `content()`，再调用复制函数。成功：按钮文字「已复制」1.8 秒 + toast「已复制全文（{风格名} · {配色名}），去公众号编辑器正文里粘贴」（横幅、正文同格式）；Markdown 成功文案「已复制 Markdown（N 字），可以贴到朱雀做检测」。推送：`act('wechat/draft', { id, html })`，按钮「推送中…」禁用，成功 toast「已推送到公众号草稿箱，去后台「草稿箱」查看」。

- [ ] **Step 2: 头像拦截**：`content()` 返回 `{ error: 'avatar' }` 时，头像输入框下出现 `--bad` 文字「头像地址要以 https://mmbiz.qpic.cn/ 开头（公众号图库里的图）」和文字按钮「改用默认徽章直接复制」，输入框聚焦。按钮以 `fallback: true` 重新发起同一动作（仍过自查拦截）。

- [ ] **Step 3: 自查**（spec §4.4）：自查行用 `reviewSummary`；展开为就地列表，三组（复制前确认 / 到公众号编辑器处理 / 排版提示），视频条目带「在预览里看」（信息流模式下先切回正文再 `focusVideo`）；底部 `stats`。拦截用 `nextPending`：待确认时展开列表、底部出现「确认并复制全文」/「确认并推送草稿箱」主按钮并获得焦点，原主按钮临时换次按钮样式，列表 `aria-live="polite"`；收起即清空。

- [ ] **Step 4: 手动复制框**：`onFail` 打开小钥写作工作流风格的弹窗（标题「浏览器没让我写剪贴板，请手动复制」，说明「已全选，按 ⌘C / Ctrl+C。」，只读文本框自动全选，「关闭」）。

- [ ] **Step 5: 重载与转发**（spec §5.5、§5.7）：`layout` 为空 / 加载中 / 失败 / iframe 未就绪时三个发出去按钮禁用，风格配色自查显示上次 `info` 但不可点；没有 `studioLayout` 时只显示发出去段（禁用）和「这份排版是旧版本，重启 DSH 后可用」。每次 iframe 加载后在 `contentDocument` 挂 `pointerdown`、`keydown(Esc)`，向小钥写作工作流 `document` 派发 `pointerdown`；Esc 同时收起自查。删除原来反向调用 `dismissLayoutPopovers` 的监听。切文章时模式回「正文」、自查收起、待执行动作清空。

- [ ] **Step 6: 浏览器验证**（4180）：
  - 改动前后复制内容一致：在 `feat/editor-redesign` 的构建里先用旧页面的 `copyAll` 路径拿全文 HTML（`iframe.contentWindow` 里调用 `parts` 拼接或读剪贴板），再在本分支用 `studioLayout.content(null).html`，两者字符串相等；横幅、正文、Markdown 同样比对。把比对结果写进实现报告。
  - 依次切文末标识、关注卡、配图框、横幅样式：重载期间按钮禁用、无控制台报错、就绪后恢复。
  - 构造一篇有「复制前确认」项、头像填非法地址的文章：先出头像提示，点「改用默认徽章直接复制」后出确认，确认后才复制。
  - 点 iframe 内部能关「···」菜单；焦点在 iframe 内按 Esc 也能关。
  - `npm test` 全绿。

- [ ] **Step 7: 提交**（含构建产物）
```bash
git commit -m "feat(layout): copy, push and review gating in the settings pane"
```

### Task 5: 窄屏、深色、清理

**Files:**
- Modify: `client/styles.css`、`client/app.jsx`（如需）

- [ ] **Step 1: 窄屏**（spec §5.6）：容器 1080 以下右栏落到预览下方，iframe 高 `min(80vh, 900px)`；1080 以上预览区不足 600 时卡片收窄。实测 1440（对话栏开 / 关）、1100（对话栏开）、1024、375：无横向滚动，右栏控件可用，「···」菜单在视口内。
- [ ] **Step 2: 深色**：小钥写作工作流深色主题下预览区保持浅色（iframe 内本来是浅色，外层预览区背景若用了 `--bg` 需确认深色下仍和卡片协调；右栏文字可读、色点选中圈可辨）。
- [ ] **Step 3: 清理**：删除不再使用的样式（`.ws-layout-modebar`、`.ws-endmark-picker`、`.ws-endmark-label`、`.ws-subtitles-btn`、`.ws-layout-report`、`.ws-bannerbar`、`.ws-follow-toggle` 等），先 `grep -rn` 确认 `client/`、`src/` 里没有剩余引用；排版预览范围内 `--accent` 计数为 0。
- [ ] **Step 4: 构建**：`npm run build` 确认产物里含新组件；按现有 `test/host.test.js` 全绿。
- [ ] **Step 5: 单独页面**：`node bin/dsh-xiaoyue-write-flow.js` 的排版命令加 `--out <file.html>`（用法见 `src/cli.js` 帮助文本）产出一份 HTML，在浏览器打开，工具条、右栏、复制、自查与改动前一致。
- [ ] **Step 6: 提交**
```bash
git commit -m "fix(layout): narrow widths, dark theme and dead layout CSS"
```

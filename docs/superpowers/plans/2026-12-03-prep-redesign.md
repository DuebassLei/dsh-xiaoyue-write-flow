# 备稿页重设计 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把备稿页换成和稿面 / 排期 / 复盘一致的现代极简风格：页头 + 一句话概况，左栏按交稿日排的袋子列表，右栏速记框 + 纸条列表，抽屉和弹窗同步换样式，功能一个不少。

**Architecture:** 纯前端。先在 `client/prep-model.js` 加纯函数（概况文案、日期列、摘要、排序）并单测；再把 3400 行的 `client/prep.jsx` 按区块拆成几个文件（行为不变）；然后逐块重做页面、纸条区、抽屉、弹窗的 JSX 和 CSS。

**Tech Stack:** React 18、esbuild、纯 CSS（`client/styles.css`）、`node:test`。

**Spec:** `docs/superpowers/specs/2026-12-03-prep-redesign-design.md`（原型 https://claude.ai/artifact/SAn5rLao9tubCVjU6gHKVb）

## Global Constraints

- 只改前端：不改 `src/prep.js`、host 路由、`prep.json` 结构、CLI。
- 颜色只用 `--bg --ink --ink2 --line --card --bad --hover` 和 `--calm-*`；状态只用红点 + `--bad` 文字，不用彩色底胶囊。阴影用现有 `--shadow-pill / --shadow-pop / --shadow-dialog`，动效用现有 `--ease-* / --dur-*`。
- 衬线只用于页名、概况大字、抽屉标题（`var(--dh-serif)`）。
- 新类名前缀 `ws-prep-`；不复用、不修改 `ws-dh-*` 的 CSS（技能页在用）；`SourceBagCard` 用到的类（如 `ws-prep-stamp`、`ws-prep-brief-pill`）不能删。
- 根元素 container 名 `prep`，唯一断点 `@container prep (max-width: 760px)`。
- 宽屏两栏 grid：`grid-template-columns: minmax(0, 1fr) 340px; column-gap: 56px`，areas `"bags capture" "bags notes"`；窄屏 `"capture" "bags" "notes"`。最大宽度 1120px。
- `app.jsx` 从 `./prep.jsx` 导入的三个名字 `PrepView`、`QuickCaptureModal`、`SourceBagCard` 不变。
- 不加新功能（例如单条纸条「放上稿面」不做）。spec §6.5 的功能清单一项不少。
- 每个改 UI 的任务都要 `npm run build`，并把 `dist/client.js` 一起提交。
- `npm test` 全过（当前基线 705 pass / 0 fail / 1 skipped）。
- 提交信息结尾加 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。
- 浏览器检查用已启动的预览：http://localhost:4178（launch 名 `dsh-xiaoyue-write-flow-prep`，worktree 的 `.dev` 已有 6 袋 10 张纸条的测试数据，不提交 `.dev`）。

## Review Focus

1. **超长标题**（袋子标题、纸条 60+ 字、合作方很长）：概况截到 16 字加「…」；袋子行标题可换行、摘要一行省略；不出现横向滚动。——T1 测概况截断；T3 浏览器检查长标题行。
2. **只有截图没有文字的纸条 / 料**：袋子摘要显示「[截图] 文件名」，纸条行显示缩略图不出现空白正文行。——T1 测 `bagSnippet`；T4 浏览器检查。
3. **坏的交稿日字符串**（`'2026-13-45'`、`''`、`null`）：日期列显示「没定日子」，概况不把它算进过期 / 今天 / 3 天内，不抛错。——T1 测。
4. **投递目标袋子被归档或成稿**：速记框目标自动回到「纸条」（现有 effect 要保留）。——T4 浏览器检查：选中某袋为目标后在抽屉里归档它，下拉回到「纸条」。
5. **760px 以下和触屏**：一栏顺序是速记框 → 袋子 → 纸条；`hover: none` 时纸条操作常显；批量条按钮能换行不溢出。——T3、T4 在 375px 宽下检查。

---

### Task 1: prep-model 纯函数和新排序

**Files:**
- Modify: `client/prep-model.js`（`sortActiveBags` 及新增导出）
- Test: `test/prep-model.test.js`

**Interfaces:**
- Produces（后面任务都用）：
  - `prepDateline(now: number|Date) -> string`，如 `'12 月 3 日 · 星期四'`（本地时区）。
  - `bagDue(targetDate: string|null|undefined, now?: number|Date) -> { primary: string, date: string, tone: 'bad'|'strong'|'normal'|'muted' }`。
  - `briefEmpty(brief: object|null|undefined) -> boolean`：`partner`、`sellingPoints` 去空白后为空，且 `mustInclude`、`taboo` 为空或不是数组时为 true。
  - `bagSnippet(bag) -> { text: string, bad: boolean }`；`bag` 是 `summarizePrep` 输出的活跃袋（带排好序的 `notes`）。
  - `prepOverview(summary, now?) -> { first: string, second: string }`；`summary` 是 `summarizePrep(prep, { now })`（不带 query）的结果。
  - `summarizePrep` 的 `activeBags` / `capsules` 改为新排序，其他字段不变。

- [ ] **Step 1: 改排序测试**

把现有第一个测试的名字改为 `'summarizePrep 按交稿日排序活跃袋子（无日期置后，同日商单在前，再按 updatedAt 降序）且 capsules 上限为 4'`，断言改为：

```js
assert.deepEqual(res.activeBags.map(b => b.id),
  ['sp_soon', 'topic_new', 'sp_later', 'sp_undated_new', 'sp_undated_old', 'topic_old'])
assert.deepEqual(res.capsules.map(b => b.id),
  ['sp_soon', 'topic_new', 'sp_later', 'sp_undated_new'])
```

其余断言不动。

- [ ] **Step 2: 写新函数的测试**

```js
test('prepDateline 输出月日和星期', () => {
  assert.equal(prepDateline(new Date(2026, 11, 3, 9)), '12 月 3 日 · 星期四')
  assert.equal(prepDateline(new Date(2026, 11, 6, 9)), '12 月 6 日 · 星期日')
})

test('bagDue 覆盖过期、今天、3 天内、远期、无日期和坏日期', () => {
  const now = new Date(2026, 11, 3, 9)
  assert.deepEqual(bagDue('2026-12-01', now), { primary: '已过期', date: '12/01 周二', tone: 'bad' })
  assert.deepEqual(bagDue('2026-12-03', now), { primary: '今天交', date: '12/03 周四', tone: 'bad' })
  assert.deepEqual(bagDue('2026-12-06', now), { primary: '剩 3 天', date: '12/06 周日', tone: 'strong' })
  assert.deepEqual(bagDue('2026-12-09', now), { primary: '剩 6 天', date: '12/09 周三', tone: 'normal' })
  for (const bad of [null, undefined, '', '2026-13-45', 'garbage']) {
    assert.deepEqual(bagDue(bad, now), { primary: '没定日子', date: '', tone: 'muted' })
  }
})

test('briefEmpty 只有四项都空才算空', () => {
  assert.equal(briefEmpty(null), true)
  assert.equal(briefEmpty({ partner: ' ', sellingPoints: '', mustInclude: [], taboo: [] }), true)
  assert.equal(briefEmpty({ partner: '飞书' }), false)
  assert.equal(briefEmpty({ taboo: ['不提竞品'] }), false)
})

test('bagSnippet 商单取卖点、选题取第一条料、截图料、空状态', () => {
  assert.deepEqual(bagSnippet({ type: 'sponsored', brief: {}, notes: [] }),
    { text: '要点卡还空着：合作方、卖点、必带信息都没填', bad: true })
  assert.deepEqual(bagSnippet({ type: 'sponsored', brief: { partner: '飞书' }, notes: [] }),
    { text: '还没写卖点', bad: false })
  assert.deepEqual(bagSnippet({ type: 'sponsored', brief: { sellingPoints: '30 秒出纪要' }, notes: [] }),
    { text: '30 秒出纪要', bad: false })
  assert.deepEqual(bagSnippet({ type: 'topic', notes: [{ kind: 'text', text: '置顶那条', pinned: true }] }),
    { text: '置顶那条', bad: false })
  assert.deepEqual(bagSnippet({ type: 'topic', notes: [{ kind: 'image', text: '', image: { name: 'a.png' } }] }),
    { text: '[截图] a.png', bad: false })
  assert.deepEqual(bagSnippet({ type: 'topic', notes: [] }),
    { text: '还没有料，点开加一条，或把右边的纸条拖进来。', bad: false })
})
```

`prepOverview` 的测试：用一个小工具 `bag(id, title, type, targetDate, brief)` 组 `prep`，`summarizePrep(prep, { now })` 后调用 `prepOverview(summary, now)`，`now = new Date(2026, 11, 3, 9)`。用例与期望（逐字）：

| 用例 | 数据 | first | second |
|---|---|---|---|
| 今天交且要点卡空 | 商单「Notion AI 合作稿」12-03 空 brief；另 3 袋（12-09、12-12、无日期）；6 张自由纸条 | `Notion AI 合作稿今天交，要点卡还空着。` | `另有 3 袋在攒料，6 张纸条还没归袋。` |
| 过期 + 今天交 | 选题「旧稿」12-01；商单「新单」12-03 空 brief；选题「其他」无日期；0 纸条 | `旧稿已经过了交稿日。` | `新单今天交，要点卡还空着。另有 1 袋在攒料。` |
| 多袋过期 | 选题「甲」11-30、选题「乙」12-01；0 纸条 | `甲等 2 袋已经过了交稿日。` | `` |
| 多袋今天交 | 选题「甲」「乙」都 12-03（甲 updatedAt 更新）；2 纸条 | `甲等 2 袋今天交。` | `2 张纸条还没归袋。` |
| 3 天内 | 选题「甲」12-05、选题「乙」12-20；0 纸条 | `甲还剩 2 天交。` | `另有 1 袋在攒料。` |
| 只有远期 | 选题「甲」12-20、选题「乙」无日期；3 纸条 | `有 2 袋在攒料。` | `3 张纸条还没归袋。` |
| 只有纸条 | 无袋；3 纸条 | `3 张纸条还没归袋。` | `` |
| 全空 | 无袋无纸条 | `备稿桌还是空的。` | `记一句灵感，或新建一个选题。` |
| 截断 | 选题标题 `'一二三四五六七八九十一二三四五六七八'`（18 字）12-03 | `一二三四五六七八九十一二三四五六…今天交。` | `` |
| 坏日期不算 | 选题「甲」`'2026-13-45'`；0 纸条 | `有 1 袋在攒料。` | `` |

「今天交且要点卡空」只在被点名的那袋（第一行或过期时的第二行）是商单且 `briefEmpty` 时加「，要点卡还空着」；多袋今天交时不加。

- [ ] **Step 3: 跑测试，确认失败**

Run: `node --test test/prep-model.test.js`
Expected: 新测试 FAIL（函数未导出），排序测试 FAIL。

- [ ] **Step 4: 实现**

在 `client/prep-model.js`：
- `sortActiveBags`：有效日期（`formatDueCountdown(d).label` 非空即有效）升序在前；无效 / 无日期在后；同一日期（含都无日期）商单在前；再 `updatedAt` 降序，再 `createdAt` 降序。
- `bagDue` 基于 `formatDueCountdown` 和 `parseDay`；`date` 为 `MM/DD` + 空格 + `['周日','周一','周二','周三','周四','周五','周六']`。
- `prepOverview`：分类时用 `bagDue(...).primary`（已过期 / 今天交 / 剩 1–3 天）；同类多袋时点名的是排序后的第一袋；标题超过 16 字 `slice(0, 16) + '…'`。

- [ ] **Step 5: 跑测试，确认通过**

Run: `npm test`
Expected: 全部 pass，0 fail。

- [ ] **Step 6: Commit**

```bash
git add client/prep-model.js test/prep-model.test.js
git commit -m "feat(prep): overview, due and snippet helpers; sort bags by due date"
```

---

### Task 2: 拆分 prep.jsx（行为不变）

**Files:**
- Create: `client/prep-shared.jsx`、`client/prep-dialogs.jsx`、`client/prep-drawer.jsx`、`client/prep-notes.jsx`、`client/prep-page.jsx`
- Modify: `client/prep.jsx`

**Interfaces:**
- Consumes: 无（纯搬家）。
- Produces：
  - `prep-shared.jsx`：`PrepIcon`、`formatRelativeTime`、`prepAssetUrl`、`readPendingPromotion`、`savePendingPromotion`、`pendingPromotion`（如为模块级变量则一并迁移并保持单例）、`extractImageFromTransfer`、`validateImageFile`、`parseListTokens`、`deriveNoteTitle`、`useFilePreview`、`ImageLightbox`、`quickShortcutLabel`、`isMacPlatform`、`WEEKDAYS`、`NOTE_FILTER_TABS`、`formatDueBadge`、`formatArticleSchedule`、`safeExternalHref`、`copyTextForSourceNote`——即被两个及以上文件用到的 helper，全部 `export`。
  - `prep-dialogs.jsx`：`CreateBagDialog`、`ExtractBriefDialog`、`ClusterNotesDialog`、`BriefTokenField`。
  - `prep-drawer.jsx`：`BagDrawer`（含 `BagDrawerContent`）。
  - `prep-notes.jsx`：`FreeNoteCard`。
  - `prep-page.jsx`：`PrepView`。
  - `prep.jsx`：保留 `QuickCaptureModal`、`SourceBagCard`，并 `export { PrepView } from './prep-page.jsx'`、`export { BagDrawer } from './prep-drawer.jsx'`（若原来有导出）。
- 不允许循环导入：`prep-page.jsx` 不从 `prep.jsx` 导入。

- [ ] **Step 1: 搬代码**：按上面的归属剪切粘贴，只改 import / export，不改任何函数体。
- [ ] **Step 2: 检查没有遗漏或循环**

Run: `npm run build 2>&1 | tail -5 && grep -n "from './prep.jsx'" client/prep-*.jsx`
Expected: build 成功；grep 无输出。

- [ ] **Step 3: 跑全部测试**

Run: `npm test`
Expected: 705+ pass，0 fail。

- [ ] **Step 4: 浏览器冒烟**：在 http://localhost:4178 打开「备稿」，点开一个袋子抽屉、打开「新建选题」弹窗再关闭、按 ⌘J 打开全站速记再关闭；控制台无报错（`read_console_messages` onlyErrors）。
- [ ] **Step 5: 构建并提交**

```bash
npm run build
git add client/prep*.jsx dist/client.js
git commit -m "refactor(prep): split prep.jsx into page, notes, drawer, dialogs and shared modules"
```

---

### Task 3: 页面骨架、概况、袋子列表

**Files:**
- Modify: `client/prep-page.jsx`、`client/styles.css`

**Interfaces:**
- Consumes: Task 1 的 `prepDateline`、`bagDue`、`bagSnippet`、`prepOverview`；Task 2 的 `PrepView` 所在文件。
- Produces（Task 4 用）：`PrepView` 根元素 `<main className="ws-page ws-prep">`，里面 `.ws-prep-body` 为 grid，三个 grid 子元素 class 为 `.ws-prep-capture-area`、`.ws-prep-bags`、`.ws-prep-notes-area`（area 名 `capture` / `bags` / `notes`），DOM 顺序 capture → bags → notes。Task 3 先把现有速记区和纸条区原样放进 capture / notes 两个容器，不改它们的内部。

- [ ] **Step 1: 页头和概况**（spec §4.1、§4.2）：去掉 `ws-dh-*` 的使用；页头左「备稿」、右搜索（占位符「搜索」，`aria-label`、`/` 聚焦照旧）+ 主按钮「新建选题」。概况用 `prepDateline(Date.now())` 和 `prepOverview(fullSummary, Date.now())`（用全量 `fullSummary`，不随搜索变）；`second` 为空时不渲染。读取失败 / 未确认建稿两条横幅移到概况上方，改成一行小字 + 文字按钮（失败 `--bad`），按钮和逻辑不变。
- [ ] **Step 2: 布局**：根元素 `container: prep / inline-size`，padding 与 `.ws-review` 同写法；`.ws-prep-body` 按 Global Constraints 的 grid 与断点。
- [ ] **Step 3: 袋子列表**（spec §4.3）：标题行「在攒的料 {n}」+ 右侧「按交稿日」（拖动时换成「拖到某一袋上松手」）；每袋一个 `<button>` 整行，三列 `76px | minmax(0,1fr) | auto`：日期列用 `bagDue`（`tone` 映射：bad → `--bad` + 6px 红点，strong → 字重 500，normal → 常规，muted → `--ink2`）；中间列类型行（「选题」/「商单」/「商单 · {partner}」）、标题 15px/500、摘要一行省略（`bagSnippet`，`bad` 时 `--bad`）、商单「必带 {a} 项 · 红线 {b} 项」只显非零半；右列「{n} 条」。拖放逻辑原样搬到新行上，放下态：`--hover` 底 + `inset 0 0 0 1px var(--ink)` + 行内右侧「松手放进这袋」。空状态文案按 spec。
- [ ] **Step 4: 已成稿 / 已归档**（spec §4.3 末段）：列表下方文字按钮「已成稿 {a} · 已归档 {b} ›」（只显示非零项），`aria-expanded`；展开内容按 spec，行尾按钮文案和 handler 照旧。
- [ ] **Step 5: 窄屏**（`@container prep (max-width: 760px)`）：一栏 areas；日期列收成一行，`date` 并入类型行。
- [ ] **Step 6: 验证**

Run: `npm test && npm run build`
Expected: 全过，构建成功。
浏览器（4178，1400×900 和 375×812 各看一次）：概况两行与测试数据一致（第一行「Notion AI 合作稿今天交，要点卡还空着。」）；袋子按 12/03 → 12/09 → 12/12 → 没定日子；把一张纸条拖到袋子上能归袋；「已成稿 1 · 已归档 1」能展开并能「恢复」；在 dev 数据里临时把一个袋子标题改成 60 字，行内换行无横向滚动（看完改回）；375 宽下顺序为速记框 → 袋子 → 纸条；控制台无报错。

- [ ] **Step 7: Commit**

```bash
git add client/prep-page.jsx client/styles.css dist/client.js
git commit -m "feat(prep): calm header, overview and due-sorted bag list in a two-column layout"
```

---

### Task 4: 速记框、纸条列表、批量条

**Files:**
- Modify: `client/prep-notes.jsx`、`client/prep-page.jsx`、`client/styles.css`

**Interfaces:**
- Consumes: Task 3 的 `.ws-prep-capture-area` / `.ws-prep-notes-area` 容器；Task 2 的 `FreeNoteCard`。
- Produces: `prep-notes.jsx` 导出 `CaptureBox`、`NotesSection`、`BatchDock`（从 `PrepView` 内联 JSX 抽出，状态仍由 `PrepView` 持有、以 props 传入；props 名由实现者定）。`FreeNoteCard` 可改名为 `NoteRow`，若改名则 Task 6 用新名。

- [ ] **Step 1: 速记框**（spec §4.4）：卡片样式；占位符「记一句灵感、贴个链接或截图」/「记进「{袋名}」」；底行：截图按钮 → 投递目标原生 `<select>`（选项「纸条」+ 全部 `unfilteredActiveBags`，商单前缀「商单 · 」，显示为「放进 {名称} ▾」的文字按钮外观）→ 空白 → 「⏎ 记下」（窄屏隐藏）→ 「记下 / 投递 / 记录中…」。按钮无内容时 `disabled`，样式 `--hover` 底 + `--ink2` 字。删掉胶囊行和「全站随手记」提示。键盘、粘贴、拖入、截图校验、目标失效回退的现有逻辑全部保留。
- [ ] **Step 2: 纸条列表**（spec §4.5）：标题行「纸条 {n}」+ 分段按钮「全部 / 链接 / 截图」（替换 `SlidingTabs` underline 版，写法同复盘 `ws-review` 的分段按钮，32px 高）+ 已选时「取消已选（n）」；每条一行：截图缩略图（高 120px，圆角 8px，点开灯箱）、正文最多 4 行、底行小字（链接：链接图标 + host（`--ink`，外链）· 时间；其他：时间），不再显示「沉淀」标签。操作「放进袋子」（现有归袋菜单）、编辑、删除和行首勾选框：默认隐藏，`:hover` / `:focus-within` / 已有选中 / `@media (hover: none)` 时显示。更早的纸条分组、行内编辑、拖动、⌘/Ctrl/Shift 点选照旧。底部「从纸条里理出可写角度」文字按钮（条件、disabled 和 title 照旧）。空状态文案按 spec。
- [ ] **Step 3: 批量条**（spec §4.6）：深色条 + 浅色浮层（归袋列表、直接放上稿面确认），文案与 handler 照旧，窄屏按钮换行。
- [ ] **Step 4: 验证**

Run: `npm test && npm run build`
Expected: 全过。
浏览器（4178）：记一条文字纸条（Enter）、Shift+Enter 换行、选目标为某袋后投递（toast「已投递至…」）；把目标设为某袋，再在抽屉里归档那袋，下拉回到「纸条」（看完在「已归档」里恢复）；链接 / 截图筛选；⌘ 点选两条 → 批量条出现 → 「归入已有袋子」浮层能打开并关闭；hover 出操作；375 宽下操作常显（用 `resize_window` mobile 预设）且批量条不溢出；控制台无报错。

- [ ] **Step 5: Commit**

```bash
git add client/prep-notes.jsx client/prep-page.jsx client/styles.css dist/client.js
git commit -m "feat(prep): capture box, single-column notes and batch dock in the calm style"
```

---

### Task 5: 袋子详情抽屉

**Files:**
- Modify: `client/prep-drawer.jsx`、`client/styles.css`

**Interfaces:**
- Consumes: Task 1 的 `bagDue`；Task 2 的 `BagDrawer`。
- Produces: 无新导出。

- [ ] **Step 1: 头部**（spec §4.7）：类型分段按钮「选题 | 商单」32px；右侧「···」菜单（归档 / 恢复、删除）+ 关闭；删除确认（含连同纸条勾选）在「···」展开区，文案逻辑照旧；标题输入衬线 24px/500 无边框、聚焦 `--hover` 底；日期行：日历图标 + 「{bagDue.date}交 · {bagDue.primary}」按钮（点开原日期输入）、无日期时「设交稿日」、「已占排期」小字、「清除」照旧。
- [ ] **Step 2: 关联稿件状态**：一行小字 + 文字按钮，「原稿已删除」`--bad`，三态按钮照旧。
- [ ] **Step 3: 甲方要点**：标题 + 「贴原文提炼」文字按钮；`72px | 1fr` 标签 / 值表，行间 1px 细线；输入平时无边框、聚焦 `--hover` 底；词条底 `--bg`，红线词条文字 `--bad`；「n/20」只在该行 `:focus-within` 时显示。
- [ ] **Step 4: 备料**：标题「备料 {n}」+ 小字「勾选的会带上稿面 · {已纳入}/{总}」；加料输入 44px（截图按钮在框内右侧）；料行勾选 | 正文 + 小字 | 置顶标记，悬停 / 聚焦出操作（置顶、编辑、移回纸条、删除）。
- [ ] **Step 5: 底栏**：活跃袋「带着料放上稿面」（主，AI）| 「空白开写」| 「···」（复制备料单、导入 .md 原稿）；已成稿 / 已归档的主按钮照旧三态 / 恢复。
- [ ] **Step 6: 验证**

Run: `npm test && npm run build`
Expected: 全过。
浏览器（4178）：打开「飞书妙记合作」：改合作方后失焦保存、加一个必带词条再删掉、加一条料、勾掉纳入再勾回、置顶切换；「···」里归档后在列表「已归档」看到它再恢复；切换类型选题 / 商单再切回；打开已成稿袋看到关联状态行；控制台无报错。

- [ ] **Step 7: Commit**

```bash
git add client/prep-drawer.jsx client/styles.css dist/client.js
git commit -m "feat(prep): restyle bag drawer — quiet header, brief table, notes list and footer"
```

---

### Task 6: 弹窗、全站速记、清理旧 CSS

**Files:**
- Modify: `client/prep-dialogs.jsx`、`client/prep.jsx`（`QuickCaptureModal`）、`client/styles.css`、`README.md`（若描述了旧备稿外观）

**Interfaces:**
- Consumes: Task 4 的投递下拉写法（同一套 class）。

- [ ] **Step 1: 弹窗换样式**（spec §4.8）：CreateBagDialog、ExtractBriefDialog、ClusterNotesDialog、ImageLightbox 内部按钮 / 输入 / 胶囊换成新样式（主按钮黑底、次按钮文字按钮、输入 1px `--line` 圆角 10px），结构和文案不动。
- [ ] **Step 2: QuickCaptureModal**：投递胶囊换成和速记框同款 `<select>`，选项仍来自 `capsules`（4 个，最近要交的）。
- [ ] **Step 3: 删旧 CSS**：对每个旧 `ws-prep-*` 选择器 grep `client/`（`.jsx`、`.js`），没有引用的删除；`SourceBagCard` 用到的保留。`ws-dh-*` 不动。

Run: `for c in $(grep -o '\.ws-prep-[a-z0-9-]*' client/styles.css | sort -u | sed 's/^\.//'); do grep -rqw "$c" client --include=*.jsx --include=*.js || echo "$c"; done`
Expected: 无输出（剩下的类都有人用）。

- [ ] **Step 4: README**：`grep -n "备稿" README.md`，若有描述旧外观（报纸刊头、卡片墙、胶囊）的句子，改成新结构的一句话描述。
- [ ] **Step 5: 验证**

Run: `npm test && npm run build`
Expected: 全过。
浏览器（4178）：新建选题弹窗、⌘J 全站速记（选目标后投递）、截图灯箱各打开一次；去「技能」页确认页头外观没变；打开一篇稿件确认侧栏备料卡（SourceBagCard）外观没变；控制台无报错。

- [ ] **Step 6: Commit**

```bash
git add client/prep-dialogs.jsx client/prep.jsx client/styles.css README.md dist/client.js
git commit -m "feat(prep): restyle dialogs and quick capture; drop unused prep CSS"
```

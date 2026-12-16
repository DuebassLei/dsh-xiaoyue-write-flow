# 复盘页单篇优先重设计 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把复盘页从「11 块白卡片平铺」改成「概况 + 每日阅读 + 本期文章（偏低就地诊断）+ 写作尝试 + 整体规律 + 右侧补资料栏」，视觉与稿面、排期一致，旧功能全部保留。

**Architecture:** 判定、概况句、补资料、走势标注、写法进度这些纯逻辑放进新文件 `client/review-model.js`，用 `node:test` 测。`client/insights.jsx` 只保留页面骨架、详情弹窗和规则弹窗；文章列表拆到 `client/review-articles.jsx`，每日阅读拆到 `client/review-trend.jsx`，补资料栏拆到 `client/review-gaps.jsx`，整体规律拆到 `client/review-patterns.jsx`。host 端（`src/insights.js`）不改。

**Tech Stack:** React 18、esbuild、`node:test`、纯 CSS（`client/styles.css`，容器查询），内联 SVG 画图，不引图表库。

**Spec:** `docs/superpowers/specs/2026-12-03-review-single-first-design.md`。原型见 https://claude.ai/artifact/XosqMEL8sDsM4v6dX56AZm。

**Branch / worktree:** `feat/review-redesign`，`/Users/mac-thailand/linqxx/.worktrees/review-redesign`（已建好，从 `feat/schedule-redesign` 切出，`node_modules` 是指向主仓库的软链）。预览：`env PORT=4177 npm run dev`（launch 配置名 `dsh-xiaoyue-write-flow-review`），左侧导航点「复盘」。

## Global Constraints

- 颜色只用 `--bg --ink --ink2 --line --card --bad --hover` 和 `--calm-*`，不用 `--muted`。圆角、间距复用 `--calm-r-card`、`--calm-r-row`、`--calm-space`。
- 深色主题 `body[data-ds-dark-theme]` 下要能看。可点目标至少 44px 高（行内小按钮至少 36px，且整行可点时以整行为准）。
- 窄屏断点：根元素 `.ws-review` 上设 `container-type: inline-size; container-name: review`，窄屏规则写成 `@container review (max-width: 760px)`。
- 不改 host API、不改 `src/insights.js`、不改数据结构。`compareArticle`、`articleWindow`、`diagnoseArticle` 的行为不改（`insights-context-model.js`、`today-model.js` 也在用）。
- `insights.jsx` 必须继续导出 `EXPERIMENT_RESULTS`（`insights-context.jsx` 在用）和 `InsightsView`（`app.jsx` 在用）。今日台信标 `insightsOpen`（`{ key, section, experiment }`）仍然打开对应明细的对应栏目。
- 阈值：明显偏低 = 比中位低 30% 及以上；高于中位 = 高 10% 以上；卡在某环 = 该环比中位低 20% 及以上且是三环里最低的；对照池至少 3 篇。
- 文案以 spec §4、§5 原文为准，逐字使用。
- 尊重 `prefers-reduced-motion`：展开过渡、数字滚动在该设置下关闭。
- 每个改 UI 的 task 结束前跑 `npm run build`，把 `dist/client.js` 一起提交。
- 每个 task 结束 `npm test` 全绿。

## Review Focus

1. **单篇明细缺 `daily`、缺 `importedAt`，或 `publishedAt` 是无效日期字符串：** `articleWindow` 会抛错（`new Date('bad' + 'T00:00:00Z').toISOString()` 抛 `RangeError`）。这类明细当作「明细不满 7 天」，也不进对照池，整页照常渲染。由 Task 1 测试覆盖。
2. **同一篇文章导入了两份明细：** 判定和对照池都只用最新导入的一份；列表里这篇只出现一次。由 Task 1 测试覆盖。
3. **有明细但没关联文章（`articleKey` 为空）：** 不进对照池，不会被当成同一篇「空 key 文章」合并；补资料栏出现「没对上趋势里的文章」。由 Task 1 测试覆盖。
4. **只有单篇明细、没有账号统计：** 不显示每日阅读和本期文章，概况第二行写「导入账号统计后，可以看到这期整体和每篇对比。」，明细仍能从「已导入的数据」打开。由 Task 2 的浏览器检查清单覆盖。
5. **范围切换时开着诊断或筛选：** 切换后筛选清掉；展开中的那篇若不在新列表里，展开状态清掉，不残留空展开区。由 Task 2 的浏览器检查清单覆盖。

---

### Task 1: 判定模型 `review-model.js`

**Files:**
- Create: `client/review-model.js`
- Test: `test/review-model.test.js`

**Interfaces:**
- Consumes: `articleWindow(detail, days)`、`diagnoseArticle(detail)`、`median(values)`，来自 `client/article-score.js`。
- Produces（后面的 task 都用这些名字）：
  - `export const LOW = -0.3, HIGH = 0.1, STUCK = -0.2, MIN_POOL = 3`
  - `export const STAGE_LABELS = { open: '打开', read: '读下去', share: '分享' }`
  - `export function latestDetails(details): Map<string, Detail>` —— 键是 `articleKey`，值是该文章最新导入（`importedAt` 最大）的明细；跳过 `articleKey` 为空、`daily` 不是数组、`importedAt` 不是字符串的明细。
  - `export function safeWindow(detail): { reads, shares, shareRate } | null` —— `publishedAt` 不是合法的 `YYYY-MM-DD` 或 `daily` 不是数组时返回 `null`，否则返回 `articleWindow(detail, 7)`。
  - `export function articleVerdicts(rows, details): Map<string, Verdict>` —— 键是 `row.key`。
  - `Verdict = { kind: 'none' | 'partial' | 'unjudged' | 'low' | 'near' | 'high', detail: Detail | null, reads7: number | null, median: number | null, delta: number | null, sameTopic: boolean, stages: Stage[], stuck: 'open' | 'read' | 'share' | null, stuckState: 'stuck' | 'even' | 'thin' | null }`
  - `Stage = { id: 'open' | 'read' | 'share', value: number | null, median: number | null, delta: number | null }`（三项都有，顺序固定 open、read、share）
  - `export function verdictLabel(v): { text: string, bad: boolean }`
  - `export function overviewLine({ count, avgReads, range, verdicts, hasTendency }): { first: string, second: string }`
  - `export function buildGaps({ rows, details, unmatched, range }): Gap[]`
  - `Gap = { type: 'detail-missing', row } | { type: 'detail-unlinked', detail } | { type: 'unmatched', row } | { type: 'topic', items: Detail[] } | { type: 'hook', items: Row[] }`

- [ ] **Step 1: 写失败的测试**

测试数据用小工厂造：`row(key, reads, extra)` 返回 `{ key, title: key, reads, publishedAt: '2026-11-03', hook: null, ...extra }`；`detail(articleKey, reads7, extra)` 造一份从 `publishedAt` 起 7 天、`channel: '全部'`、每天 `reads7 / 7`、`shares: 1` 的 `daily`，`metrics` 含 `完读率`、`阅读`、`分享`，`conversion` 含 `送达人数`、`公众号消息阅读人数`，`importedAt: '2026-11-20T00:00:00Z'`。

```js
test('没有明细的文章是 none，不进任何中位数', ...)
  // rows a,b,c,d；只有 b,c,d 有明细 → a.kind === 'none'
test('7 天数据不完整是 partial', ...)            // daily 只有 5 天 → 'partial'
test('publishedAt 无效或 daily 不是数组：partial，不抛错，也不进池', ...)
  // publishedAt: '2026-13-45' 和 'bad'；daily: undefined → 都是 'partial'，assert.doesNotThrow
test('对照池不足 3 篇是 unjudged', ...)          // 只有 3 份明细（本篇 + 2）→ 'unjudged'
test('比池中位低 30% 及以上是 low，高 10% 以上是 high，其余 near', ...)
  // 池 1000/1000/1000：本篇 700 → low（delta -0.3，含边界）；1101 → high；1050 → near
test('同题材够 3 篇时用同题材中位数，sameTopic 为 true', ...)
  // 本篇 topic 'AI'；同题材 3 篇 2000；其他题材 3 篇 500；本篇 1300 → low，median 2000，sameTopic true
test('同一篇两份明细只取最新导入的一份', ...)
  // articleKey 'b' 两份：旧的 reads7 9000，新的 1000 → b 的 reads7 === 1000，池里 b 也按 1000 算
test('articleKey 为空的明细不进对照池', ...)
  // 3 份空 key 明细 + 本篇 + 1 份有 key → 本篇 unjudged
test('卡点：比中位低 20% 及以上且最低的一环', ...)
  // openRate 中位 0.06、本篇 0.024 → stuck 'open'，stuckState 'stuck'
test('三环都没低到 20%：stuckState even', ...)
test('三环都不足 3 份可比：stuckState thin', ...)
test('verdictLabel 文案', () => {
  assert.deepEqual(verdictLabel({ kind: 'none' }), { text: '缺明细', bad: false })
  assert.deepEqual(verdictLabel({ kind: 'partial' }), { text: '明细不满 7 天', bad: false })
  assert.deepEqual(verdictLabel({ kind: 'unjudged' }), { text: '', bad: false })
  assert.deepEqual(verdictLabel({ kind: 'high', delta: 0.894, sameTopic: false }), { text: '高于中位 +89%', bad: false })
  assert.deepEqual(verdictLabel({ kind: 'high', delta: 0.2, sameTopic: true }), { text: '高于同题材中位 +20%', bad: false })
  assert.deepEqual(verdictLabel({ kind: 'near', sameTopic: false }), { text: '接近中位', bad: false })
  assert.deepEqual(verdictLabel({ kind: 'low', stuck: 'open', stuckState: 'stuck' }), { text: '卡在打开', bad: true })
  assert.deepEqual(verdictLabel({ kind: 'low', stuck: null, stuckState: 'even' }), { text: '偏低 · 各环节接近平时', bad: true })
  assert.deepEqual(verdictLabel({ kind: 'low', stuck: null, stuckState: 'thin' }), { text: '偏低 · 明细不够比较', bad: true })
})
test('overviewLine 第一行跟范围', () => {
  // range '30' → first === '这期发了 6 篇，平均阅读 2,170。'
  // range 'all' → first === '一共发了 6 篇，平均阅读 2,170。'
  // count 0 → first === '这个范围里没有发文。'，second === ''
})
test('overviewLine 第二行按顺序取第一个成立的', () => {
  // 两篇 low 都卡在 open → '有 2 篇明显偏低，都卡在打开。'
  // 一篇 low 卡在 open → '有 1 篇明显偏低，卡在打开。'
  // 两篇 low 卡点不同 → '有 2 篇明显偏低。'
  // 没有 low/near/high → '导入更多单篇明细后，才能看出哪篇偏低。'
  // 3 篇 near/high → '判断过的 3 篇里，没有明显掉队的。'
  // hasTendency false → first === ''，second === '导入账号统计后，可以看到这期整体和每篇对比。'
})
test('buildGaps 类型顺序和排序', () => {
  // 返回顺序：detail-missing（按 reads 从高到低）、detail-unlinked、unmatched、topic（1 项聚合）、hook（1 项聚合）
  // topic 只收 articleKey 非空、没填 topic、publishedAt 在 range 内（range 为 null 时不限）的明细
  // 没有某类时不出现该类；topic/hook 的 items 为空时不出现
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/review-model.test.js`
Expected: FAIL，报 `Cannot find module` 或导出不存在。

- [ ] **Step 3: 实现 `client/review-model.js`**

- 对照池：`latestDetails(details)` 的值里去掉本篇的 `articleKey`，再留 `safeWindow` 非空的。
- 同题材：本篇明细 `topic` 非空，且池里 `topic` 相同的不少于 `MIN_POOL` 篇，就用它们；否则用整个池；池不足 `MIN_POOL` 篇时 `kind: 'unjudged'`。
- `delta = (reads7 - median) / median`；`delta <= LOW` 是 `low`，`delta > HIGH` 是 `high`，其余 `near`。比较前把 `delta` 四舍五入到 4 位小数，避免浮点让 -0.3 落到边界外。
- 三环指标：`open = diagnoseArticle(d).openRate`；`read = .completion`；`share = shares / reads`（两者都是有限数且 `reads > 0`，否则 `null`）。每环的中位数取池里同一指标非空的值，不少于 `MIN_POOL` 个才算，否则该环 `median: null, delta: null`。
- 卡点只在 `kind === 'low'` 时算：有 `delta` 的环里取最小的；都没有 → `thin`；最小的 `<= STUCK` → `stuck` 加该环 id；否则 `even`。非 `low` 的 `stuck`、`stuckState` 都是 `null`，但 `stages` 照算（展开区要显示）。
- 数字格式用 `toLocaleString('zh-CN')`，百分比 `Math.round(delta * 100)`。
- `overviewLine` 的 `verdicts` 只看本期列表里的条目；「判断过的」= `low`、`near`、`high`。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test test/review-model.test.js && npm test`
Expected: 新测试全过，`npm test` 0 fail。

- [ ] **Step 5: 提交**

```bash
git add client/review-model.js test/review-model.test.js
git commit -m "feat(review): verdict model for the single-first review page"
```

---

### Task 2: 页面骨架、概况、本期文章与就地诊断

**Files:**
- Create: `client/review-articles.jsx`
- Modify: `client/insights.jsx`（页头、概况、列表接入；删除 `ReviewHighlights`、`ArticleBars`、`ArticleCard`；`ExperimentCard` 加 `initialAction`）
- Modify: `client/article-score.js`（删除 `reviewHighlights`，已无调用方）
- Modify: `client/styles.css`

**Interfaces:**
- Consumes: Task 1 的 `articleVerdicts`、`verdictLabel`、`overviewLine`、`STAGE_LABELS`。
- Produces:
  - `export function ArticleList({ rows, verdicts, details, drafts, experiments, pending, sort, onSort, filterGroup, onClearFilter, onOpenDetail, onImport })`，在 `client/review-articles.jsx`。
  - `ExperimentCard` 新增可选参数 `initialAction: string`，只在新建（`experiment` 为空）时作为输入框初值。`ExperimentCard` 改为 `export`，供 `review-articles.jsx` 引用。
  - 页面根元素类名 `.ws-review`（带容器查询），主栏 `.ws-review-main`，侧栏占位 `.ws-review-side`（Task 3 填内容）。

- [ ] **Step 1: 页头与概况**

- 页头：左「复盘」（衬线，样式同排期页头），右边是 `RANGES` 分段切换（仅 `tendency` 存在时）和「导入数据」幽灵按钮（导入中禁用、文字「导入中…」）。切换范围时先 `setFilter(null)`、`setOpenKey(null)`，再 `loadInsights(id)`。
- 删掉 `ws-dh-kicker`、`ws-dh-masthead` 的使用和页头说明句。
- 概况：日期线、`overviewLine` 的两行（第二行 `--ink2`）、数字排（沿用 `numCards` 过滤空值，每项 `dt`/`dd`，数字用 `AnimatedNumber`）。没有 `tendency` 时不渲染日期线和数字排。
- 加载、出错、`!hasData` 三种状态按 spec §5.1 重排成新样式；`!hasData` 的引导里放一个「导入数据」主按钮。

- [ ] **Step 2: `ArticleList`**

- 表头：「本期文章」+ 右侧小字「按发表后 7 天和平时比」+「按阅读 / 按日期」`SlidingTabs`；有筛选时表头显示 `{filterGroup.name} ✕` 按钮。
- 行（`<li>`，整行一个 `<button aria-expanded>` 负责展开）：日期（`MM/DD`）、标题、阅读数 + 细条（宽度 = `reads / max(reads)`，`low` 时细条用 `--bad`）、右侧 `verdictLabel`（`bad` 时 `--bad` + 6px 红点）。
- 同时只展开一行（`openKey` 状态放在 `InsightsView`，列表里没有这一篇时视为收起）。展开用 `grid-template-rows: 0fr → 1fr` 过渡。
- 展开区：
  - 有明细且 `kind` 不是 `partial`：三格「1 · 打开 / 2 · 读下去 / 3 · 分享与关注」。每格主数值（百分比两位小数沿用 `formatShare`；分享与关注格显示「分享 / 新增关注」人数），小字「中位 x」（中位数为空就不写）和口径（送达人数、停留时长）。卡住的那格 `box-shadow: inset 0 0 0 1.5px var(--bad)`。缺数据写「这份明细缺少该环节的数据」。
  - 一行「比{同题材}中位{低/高} x%」（`low`/`near`/`high` 才有）。
  - 「下一篇试试：」+ 卡住那环在 `ArticleDiagnosis` 里的 `action` 文案；`sameTopic` 时再接 `Scorecard` 对应的 `feedback` 句。没有卡点或没有文案时整句不显示。把这两处文案提成 `insights.jsx` 里的常量，`ArticleDiagnosis`、`Scorecard` 和列表共用，不复制字符串。
  - 按钮「记成写作尝试」（主）→ 就地渲染 `<ExperimentCard source={detail} initialAction={那句建议} …/>`，保存后收起；「全部数据」（幽灵）→ `onOpenDetail(detail.key)`。
  - 没有明细：「导入这篇的单篇明细后，可以看到卡在哪一步。」+「导入」按钮（`onImport`）。
  - `partial`：「这篇的单篇明细还不满发表后 7 天，满了再导入一次就能比较。」+「全部数据」。
  - 底部一行小字标签：「标题套路」+ `HookSelect`、横幅名（`row.bannerName ?? '横幅未记录'`）、皮肤名（`row.skinName ?? '皮肤未记录'`）；`!row.matched` 时再加「对应稿件」下拉（`matchInsight`，选项沿用 `ArticleCard` 里的写法）。
- `HookSelect` 移到 `review-articles.jsx` 并 `export`（Task 3 补资料栏要用）。

- [ ] **Step 3: 删除旧块**

删除 `ReviewHighlights`、`REVIEW_LABELS`、`ArticleBars`、`ArticleCard` 和 `article-score.js` 里的 `reviewHighlights`。`UnmatchedList`、`CompareBlock`、`WeekdayHeat`、`RulesPanel`、每日趋势、流量来源、写作尝试、用户增长、已导入明细这几块**先保留原样**放在列表下面（Task 3–5 再换）。

- [ ] **Step 4: 样式**

新增 `.ws-review*` 样式：两栏（主栏 `flex: 999 1 600px; min-width: 0`，侧栏 `flex: 1 1 280px; max-width: 320px`，间距 56px），最大宽度 1120px；行高至少 56px；行网格 `52px minmax(0,1fr) 150px 140px`。窄屏（`@container review (max-width: 760px)`）：判定挪到标题下一行，三格竖排。

- [ ] **Step 5: 构建、测试、浏览器检查**

Run: `npm test && npm run build`
Expected: 0 fail，构建成功。

浏览器（端口 4177，复盘页）逐条看：
1. 概况两行和数字排出现，没有英文小标和粗线。
2. 「按阅读 / 按日期」切换生效；在写法对比里点一种写法，表头出现筛选标签，点 ✕ 取消。
3. 点有明细的行展开三格，再点另一行，前一行收起；点「记成写作尝试」，输入框预填建议句，保存后写作尝试区多一条。
4. 点没有明细的行，展开区是导入提示。
5. 展开一行后切到「近 7 天」：筛选被清掉，不残留空展开区。
6. 在 `.dev` 数据里临时只留单篇明细（或在浏览器里对 `insights` 去掉 `tendency`，只用于检查，不提交）：不显示列表，概况第二行是「导入账号统计后…」。
7. 今日台点一条复盘相关待办，仍然打开对应明细弹窗和栏目。

- [ ] **Step 6: 提交**

```bash
git add client/review-articles.jsx client/insights.jsx client/article-score.js client/styles.css dist/client.js
git commit -m "feat(review): overview and article list with inline diagnosis"
```

---

### Task 3: 补资料栏与窄屏

**Files:**
- Create: `client/review-gaps.jsx`
- Modify: `client/insights.jsx`（侧栏接入，删 `UnmatchedList`）
- Modify: `client/styles.css`

**Interfaces:**
- Consumes: Task 1 的 `buildGaps`；Task 2 的 `HookSelect`。
- Produces: `export function GapsPanel({ gaps, drafts, pending, onImport, onOpenDetail })`。

- [ ] **Step 1: `GapsPanel`**

- 标题「补资料 N」（N = 条数，`topic`、`hook` 聚合项各算 1）+ 小字「补齐才能诊断」。
- 每类一行，右侧动作按钮，文案按 spec §4.8 表格逐字：
  - `detail-missing`：标题 +「缺单篇明细」，「导入」→ `onImport`。
  - `detail-unlinked`：明细标题 +「没对上趋势里的文章」，「关联」→ `onOpenDetail(detail.key, 'link')`。
  - `unmatched`：标题 +「没对上稿面里的稿件」，「选稿件」→ 行内展开稿件下拉（`matchInsight(row.key, id)`）和「重新自动匹配」（`matchInsight(row.key, 'auto')`）。
  - `topic`：「x 份明细没填题材」，「去填」→ 展开逐份列表，每份一个题材输入框加「保存」（`setInsightDetailTopic`，`maxLength={40}`）。
  - `hook`：「x 篇没标标题套路」，「去标」→ 展开逐篇列表，每篇一个 `HookSelect`。
- 超过 6 条：先显示 6 条，下面「再看 N 条」，点开显示全部。
- 栏底说明逐字：「单篇明细在公众号后台「内容分析 › 单篇」导出。阅读数是导出窗口内的合计，不是历史总阅读。」
- 一条都没有：只显示「资料齐了」。
- `!hasData` 时不渲染侧栏。

- [ ] **Step 2: 窄屏**

`@container review (max-width: 760px)`：侧栏移到主栏上面，收成一条按钮「补资料 N ›」（`aria-expanded`），点开展开列表（做法同排期待排坞窄屏的 `grid-template-rows` 折叠）。

- [ ] **Step 3: 删除 `UnmatchedList`，构建、测试、浏览器检查**

Run: `npm test && npm run build`
Expected: 0 fail，构建成功。

浏览器：宽屏侧栏五类按顺序出现；「选稿件」能选中并刷新列表；「去填」保存题材后该份从列表消失；「去标」改钩子后计数减一；把容器压到 700px，侧栏变成上方的「补资料 N ›」并能展开。

- [ ] **Step 4: 提交**

```bash
git add client/review-gaps.jsx client/insights.jsx client/styles.css dist/client.js
git commit -m "feat(review): gaps panel replaces scattered fix-up blocks"
```

---

### Task 4: 每日阅读与流量来源

**Files:**
- Create: `client/review-trend.jsx`
- Modify: `client/review-model.js`、`test/review-model.test.js`（加走势辅助函数）
- Modify: `client/insights.jsx`（删旧 `DailyTrend` 在首页的用法和「账号每日趋势」块；`DailyTrend` 仍留给详情弹窗的「阅读趋势」栏目）
- Modify: `client/styles.css`

**Interfaces:**
- Produces（`review-model.js`）：
  - `export function trendSeries(daily, articles): { points: { date, reads, shares }[], max: number, markers: { date, titles: string[] }[] }` —— `points` 只收 `reads` 是有限数的日子，按日期升序；`markers` 是 `articles` 里 `publishedAt` 落在 `points` 首尾日期之间的发文日，同日多篇合并。
  - `export function dayNote(date, markers): string` —— 当天有发文：`发了《A》`（多篇用「、」连接）；否则前一天有发文：`前一天发了《A》`；都没有：`''`。
- Produces（`review-trend.jsx`）：`export function DailyReads({ daily, articles, window })`、`export function SourceBar({ daily })`。

- [ ] **Step 1: 写失败的测试**

```js
test('trendSeries 跳过 reads 为空的日子并按日期排序', ...)
test('trendSeries 只标出图内日期范围里的发文日，同日合并', ...)
test('dayNote 当天优先，其次前一天，都没有返回空串', () => {
  // markers [{ date: '2026-11-24', titles: ['一个人做公众号的发布流程'] }]
  assert.equal(dayNote('2026-11-24', markers), '发了《一个人做公众号的发布流程》')
  assert.equal(dayNote('2026-11-25', markers), '前一天发了《一个人做公众号的发布流程》')
  assert.equal(dayNote('2026-11-27', markers), '')
})
```

Run: `node --test test/review-model.test.js` → Expected: FAIL（函数不存在）。

- [ ] **Step 2: 实现两个函数，测试转绿**

Run: `node --test test/review-model.test.js` → Expected: PASS。

- [ ] **Step 3: `DailyReads`**

- 标题「每日阅读」+ 右侧图例「账号阅读」「发文日」，再加一个「显示分享」开关（`aria-pressed`，默认关；开了以后画第二条 `--ink2` 虚线）。
- 内联 SVG，`viewBox` 固定宽、`width: 100%`；一条 `--ink` 折线；发文日竖虚线（`--line`）加实心点；两三条水平参考线；X 轴标首尾日期和发文日，Y 轴标 2–3 个取整刻度。
- 交互：SVG 外包一个可聚焦元素（`tabIndex={0}`），鼠标移动按最近的日子定位，左右方向键逐日移动，`Escape` 收起；当前日子画空心圆，上方浮一张小卡片：「MM/DD · 周X」「x 阅读」「`dayNote`」（为空就不显示这行）。卡片内容同时放进一个 `aria-live="polite"` 的视觉隐藏节点。
- `role="img"` 的 `aria-label`：「{from} 至 {to} 每日阅读，最高 {MM/DD} 的 {x}；发文日 {日期列表}」。
- 触屏（`hover: none`）：点按定位，点图外收起。
- 没有 `points`：整块只留一行「这个范围没有每日数据」+「导入数据」文字按钮。

- [ ] **Step 4: `SourceBar`**

放在折线图下方：一条横向占比条（各渠道阅读日累计，取法同旧 `TrafficSources`），下面一行渠道名 + 百分比。渠道用 `--ink` 的不同透明度区分，按占比从高到低，占比低于 3% 的合并为「其他」。没有渠道数据时不渲染。删除旧 `TrafficSources`。

- [ ] **Step 5: 构建、测试、浏览器检查**

Run: `npm test && npm run build`
Expected: 0 fail，构建成功。

浏览器：有数据时折线和发文日标记出现，鼠标和方向键都能逐日移动卡片；打开「显示分享」出现第二条线；`.dev` 当前数据「这个范围没有每日数据」那一行正常；详情弹窗「阅读趋势」栏目仍然正常。

- [ ] **Step 6: 提交**

```bash
git add client/review-model.js test/review-model.test.js client/review-trend.jsx client/insights.jsx client/styles.css dist/client.js
git commit -m "feat(review): daily reads chart with publish markers and source bar"
```

---

### Task 5: 写作尝试、整体规律、底部折叠、弹窗换装与收尾

**Files:**
- Create: `client/review-patterns.jsx`
- Modify: `client/review-model.js`、`test/review-model.test.js`（加写法进度函数）
- Modify: `client/insights.jsx`、`client/styles.css`
- Modify: `README.md`（若其中有复盘页的描述，更新一句）

**Interfaces:**
- Produces（`review-model.js`）：`export function patternProgress(rows): { id: 'hook' | 'banner' | 'skin', label: string, unit: string, done: number, total: number }[]` —— 顺序 hook、banner、skin；label 依次「标题套路」「开头横幅」「正文皮肤」；unit 依次「已标」「有记录」「有记录」；`done` 是该字段非空的篇数，`total` 是 `rows.length`。
- Produces（`review-patterns.jsx`）：`export function Patterns({ insights, filter, onPick, onPreviewRule, pending })`、`export function Experiments({ experiments, details, drafts, onOpen })`。

- [ ] **Step 1: 写失败的测试，再实现**

```js
test('patternProgress 计数和顺序', () => {
  // rows: 6 篇，2 篇有 hook，0 篇有 banner，1 篇有 skin
  // → [{ id:'hook', label:'标题套路', unit:'已标', done:2, total:6 }, { id:'banner', ..., done:0 }, { id:'skin', ..., done:1 }]
})
```

Run: `node --test test/review-model.test.js` → 先 FAIL，实现后 PASS。

- [ ] **Step 2: `Experiments`**

标题「写作尝试 N」+ 小字「诊断里记下的改法，下一篇发出后回来看结果」；一条一行：改法单行截断、下一行小字「用在《稿件标题》」或「还没关联稿件」、右侧状态（有 `result` 用 `EXPERIMENT_RESULTS`，否则按 `ExperimentCard` 的口径「待关联新稿 / 可以复盘 / 待补齐前 7 天数据」，把这段判断提成共用函数，不复制）。源明细存在时整行是按钮，点开 `onOpen(sourceKey, 'score', null, id)`；不存在时不可点、无悬停态。没有尝试时不渲染。

- [ ] **Step 3: `Patterns`**

- 标题「整体规律」+ 小字「每种写法攒够 {minSample} 篇才下结论」。
- `rulesInsufficient`：一句灰字「还看不出哪种写法更好。标完下面任意一项，够样本就会出结论。」+ `patternProgress` 三列（细条 + 「{unit} {done} / {total} 篇」）。
- 有规则：逐条整行（维度标签、规则句、「写进写作 skill」按钮或「皮肤对比只作参考，不写进 skill。」）；证据折叠成一行「高的那组 x 篇 · 低的那组 y 篇 ›」，展开显示原 `Evidence` 内容。`RuleDialog` 不变。
- 写法对比：三列小表（原 `CompareBlock` 的数据），每行：名称、篇数、篇均阅读；行是按钮，`aria-pressed` 表示当前筛选，点击 `onPick(dimension, id)`。
- 哪天发更好：七格（原 `WeekdayHeat` 的数据），底色按篇均阅读从 `--hover` 到 `--ink` 分 4 档（最高档文字用 `--bg`），无发文写「—」；窄屏改两行。
- 删除旧 `CompareBlock`、`WeekdayHeat`、`RulesPanel` 的旧外观（数据逻辑挪进新组件）。

- [ ] **Step 4: 底部折叠**

「用户增长」（有 `growth` 才有，展开是原表格）、「已导入的数据」（摘要「账号统计 x 份 · 单篇明细 y 份」，展开列出账号统计和用户增长的文件名、窗口、导入时间，以及每份单篇明细一行按钮 → `openDetail(key)`；明细没有 `window` 时只写文件名和导入时间）。删除 `ws-ins-meta` 那行和旧「已导入的单篇明细」块。

- [ ] **Step 5: 弹窗换装**

`DetailDialog`、`Scorecard`、`ExperimentCard`、`ArticleDiagnosis`、`RuleDialog`：只改 CSS 和按钮类名（圆角 `--calm-r-card`、间距、表格改为细分隔线、按钮与新页面一致），不改结构和逻辑。

- [ ] **Step 6: 清理与无障碍**

- 删除 `styles.css` 里不再被任何 JSX 引用的 `.ws-ins-*` 规则（用 `grep -o 'ws-ins-[a-z-]*' client/*.jsx | sort -u` 对照）。
- `prefers-reduced-motion`：展开过渡和 `AnimatedNumber` 关闭。
- 深色主题：在浏览器里给 `body` 加 `data-ds-dark-theme` 看一遍，文字、细条、红点、折线、七格都清楚。

- [ ] **Step 7: 构建、测试、浏览器检查**

Run: `npm test && npm run build`
Expected: 0 fail，构建成功。

浏览器：写作尝试点开定位到成绩单里那一条；整体规律样本不够时出现三列进度；写法对比点一行筛选文章列表、再点取消；「已导入的数据」能打开明细；详情弹窗六个栏目都能切换、记录尝试和选结论仍可用；规则预览弹窗正常；Tab 键能走遍页面所有操作。

- [ ] **Step 8: 提交**

```bash
git add client/review-patterns.jsx client/review-model.js test/review-model.test.js client/insights.jsx client/styles.css README.md dist/client.js
git commit -m "feat(review): experiments, patterns, folded account data and dialog polish"
```

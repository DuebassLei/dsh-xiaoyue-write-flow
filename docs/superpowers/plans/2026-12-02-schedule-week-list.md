# 排期页周清单重设计 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把排期页从「左坞 + 七列周历 + 今日议程卡」改成「七天竖排周清单 + 右侧待排坞」。拖拽排期、拖拽翻周、旧功能全部保留，视觉与稿面首页一致。

**Architecture:** 周的纯逻辑放进新文件 `client/schedule-week-model.js`，用 `node:test` 测：按天归类、空着判定、标题大句数字、其他周过点、坞排序。`client/schedule.jsx` 只负责渲染和交互。行条目拆到 `client/schedule-week.jsx`，坞拆到 `client/schedule-dock.jsx`。`client/schedule-agenda.jsx` 删除，它的 `countdown` 挪到 model。全时段阅读数的取法从 `DraftHome` 抽成 `useAllTimeReads()`，放进 `client/state.js`，两页共用。

**Tech Stack:** React 18、esbuild、`node:test`、纯 CSS（`client/styles.css`，容器查询）。

**Spec:** `docs/superpowers/specs/2026-12-02-schedule-week-list-design.md`。原型见 https://claude.ai/artifact/R2JHZCmyuxPzZncUbwzpUh。

**Branch:** 从 `feat/home-redesign` 切出 `feat/schedule-redesign`，放在独立 worktree 里。

## Global Constraints

- 颜色只用 `--bg --ink --ink2 --line --card --bad --hover`，不用 `--muted`（未定义）。圆角和间距复用 `--calm-r-card`、`--calm-r-row`、`--calm-space`，行样式尽量复用 `.ws-calm-row`。
- 深色主题 `body[data-ds-dark-theme]` 下要能看。可点目标至少 44px 高。约 480px 宽时不出现横向滚动。
- 时区一律用浏览器本地，即 `src/schedule-time.js` 的 `dayKey` / `mondayOf` / `isOverdue` / `parseDay` / `addDays` / `atOn`。这个文件不改。
- 不改 host API 和数据结构。
- 拖到某天默认 20:00；已排稿件改期保留原时、分；拖回坞取消排期，toast「已移回待排」；拖回原来那天不发请求。
- 翻周：拖到箭头上停 500ms 翻一周，继续停每 700ms 再翻一周；在箭头上松手什么都不做。
- 条目保留 `id="ws-sched-entry-<id>"` 和 `tabIndex={-1}`，焦点返回和定位脉冲依赖它们。
- 窄屏断点：`@container sched (max-width: 760px)`，根元素 `.ws-sched` 上设 `container-type: inline-size; container-name: sched`。
- 尊重 `prefers-reduced-motion`。
- 每个改 UI 的 task 结束前跑 `npm run build`，并把 `dist/client.js` 一起提交。
- 文案以 spec §4 表格和原文为准，逐字使用。

## Review Focus

1. **`scheduledFor` 或 `publishedAt` 是无效字符串：** 这一篇被跳过，整页照常渲染，不抛 `RangeError`。由 Task 1 测试覆盖。
2. **翻周后拖的那行被卸载：** 松手后 `draggingId` 和 `overDay` 被清掉，箭头高亮和计时器都停，下一次拖拽正常。由 Task 4 的浏览器手测清单覆盖。
3. **拖拽中切走标签页或按 Esc：** 不留下高亮的行或箭头，翻周计时器不再触发。由 Task 4 覆盖：`document` 上的 `dragend` 清理加计时器清理。
4. **一天里同时有已发、已排、占位：** 顺序是稿件按时间排在前，占位在后，三种都显示。由 Task 1 测试覆盖。
5. **过点稿分散在多周：** 提示行计数只算不在所看周里的，「去看看」跳到离现在最近的那一周。由 Task 1 测试覆盖。

---

### Task 1: 周模型 `schedule-week-model.js`

**Files:**
- Create: `client/schedule-week-model.js`
- Create: `test/schedule-week-model.test.js`

**Interfaces:**
- Produces（后续 task 都用这些）：
  - `safeDayKey(iso: string|null|undefined) -> string|null`：无效或空返回 `null`，不抛错。
  - `countdown(at: string, now: number) -> string`：从 `client/schedule-agenda.jsx` 原样搬来。
  - `buildWeek({ articles, placeholders, weekKey, now }) -> Week`
    - `Week = { days: Day[7], counts: { scheduled, published, overdue, emptyAhead }, isPast: boolean, isCurrent: boolean }`
    - `Day = { key, date: Date, isToday, isPast, entries: Entry[], placeholders: Placeholder[], empty: boolean, countsAhead: boolean }`
    - `Entry = { kind: 'scheduled'|'published', draft, overdue: boolean }`
    - `articles` 是 `data.articles`，函数内部会先过滤掉已归档的。
    - 稿件归到哪天用 `pubSlot(draft) = scheduledFor ?? publishedAt`，与旧 `byDay` 一致。
    - `entries` 的排序沿用旧 `byDay`：按时间，再按 id。
    - `empty`：没有 entries，也没有 placeholders。
    - `countsAhead`：过去的周恒为 false；本周为 `key >= todayKey`；未来周恒为 true。
    - `counts.emptyAhead`：`empty && countsAhead` 的天数。
    - `counts.scheduled`：本周未发的稿件数，含过点的。
    - `counts.published`：本周已发的稿件数。
    - `counts.overdue`：本周过点的稿件数。
  - `overdueElsewhere({ articles, placeholders, weekKey, now }) -> { count, targetWeekKey, firstId } | null`
    - 过点稿：未归档、未发，`isOverdue(scheduledFor, now)`。
    - 过期占位：`targetDate < 今天`。
    - 只统计不在 `weekKey` 那一周的。没有就返回 `null`。
    - `targetWeekKey`：离现在最近的那个过点项所在的周。
    - `firstId`：那一周里时间最早的一项的 id。
  - `firstOpenDay(week: Week, todayKey: string) -> string`：第一个 `empty && countsAhead` 的日子；没有就返回 `todayKey`。
  - `sortDock(dock: Article[]) -> Article[]`：就绪的在前（`readiness.done === readiness.total`），两组内各自保持原顺序。

- [ ] **Step 1: 写失败的测试** `test/schedule-week-model.test.js`

  数据按需造最小对象：`{ id, title, readiness: { done, total, items: [] }, scheduledFor?, publishedAt?, archivedAt? }`。日期用 `atOn('2026-12-02', 20, 0)` 这类本地构造，避免受时区影响。`now = new Date(atOn('2026-12-02', 21, 20)).getTime()`，周键 `'2026-11-30'`。必须包含这些测试：

  - `safeDayKey 对无效日期返回 null`：`safeDayKey('not-a-date') === null`、`safeDayKey(undefined) === null`、合法 ISO 返回对应 `dayKey`。
  - `buildWeek 跳过发表时间无效的稿件而不抛错`：其中一篇 `publishedAt: 'not-a-date'`、无 `scheduledFor`。不抛错，七天里都没有它。
  - `buildWeek 同一天里稿件按时间排在前，占位在后`：12-03 有已发 09:00、已排 20:00 和一个 `targetDate: '2026-12-03'` 占位。断言 `entries` 的种类依次为 `published`、`scheduled`，`placeholders.length === 1`，`empty === false`。
  - `buildWeek 本周空着只算今天起`：周一、周二空，周三（今天）起只有周四有稿。断言 `counts.emptyAhead === 4`（三、五、六、日）。周一 `countsAhead === false`。
  - `buildWeek 过去的周 emptyAhead 为 0，未来周七天都算`。
  - `buildWeek 过点与计数`：周二 20:00 已排未发，在 `now` 之前，所以 `entries[0].overdue === true`，`counts.overdue === 1`，`counts.scheduled` 也包含它。已归档的稿件不计入。
  - `overdueElsewhere 只算其他周并跳到最近的一周`：过点稿分别在 11-17 那周和 11-24 那周，所看周是 11-30 且本周也有一篇过点。断言 `count === 2`、`targetWeekKey === '2026-11-23'`、`firstId` 为 11-24 那篇的 id。全无过点时返回 `null`。
  - `overdueElsewhere 计入过期占位`：一个 `targetDate: '2026-11-20'` 的占位，计入 count。
  - `firstOpenDay 取今天起第一个空日，没有就今天`。
  - `sortDock 就绪在前且稳定`。
  - `countdown 文案`：差 30 分钟时为「还有 30 分钟」；差 2 小时 10 分时为「还有 2 小时 10 分」；已过时为「现在」。

- [ ] **Step 2:** 运行 `node --test test/schedule-week-model.test.js`。Expected：FAIL，报模块不存在。
- [ ] **Step 3:** 按上面的 Interfaces 实现 `client/schedule-week-model.js`，只从 `../src/schedule-time.js` 和 `./schedule-shared.jsx` 引入 `pubSlot`。若引入 `.jsx` 导致 `node --test` 无法加载，就在 model 里自己定义同样的一行 `pubSlot`，并加注释说明与 schedule-shared 保持一致。
- [ ] **Step 4:** 运行 `node --test test/schedule-week-model.test.js`。Expected：全 PASS。
- [ ] **Step 5: Commit** `feat(schedule): week model for the list layout`

### Task 2: 页头 + 周清单（替换周历和议程卡）

**Files:**
- Create: `client/schedule-week.jsx`：`WeekList`、`DayRow`、`EntryRow`、`PlaceholderRow`。
- Modify: `client/schedule.jsx`：`ScheduleView` 的渲染部分，以及删掉 `ScheduledCard`、`PublishedCard`、`PlaceholderCard`、`DockCard`。对话框组件不动。
- Delete: `client/schedule-agenda.jsx`
- Modify: `client/state.js`：新增 `useAllTimeReads()`。
- Modify: `client/app.jsx`：`DraftHome` 改用 `useAllTimeReads()`，约在 3973–3987 行。
- Modify: `client/styles.css`：新增 `.ws-sched-*` 周清单样式，删掉不再使用的七列周历和议程卡样式。

**Interfaces:**
- Consumes: Task 1 的 `buildWeek`、`overdueElsewhere`、`countdown`、`safeDayKey`。
- Produces:
  - `useAllTimeReads() -> Map<articleId, number>`：搬自 `DraftHome` 的那段 effect + memo，行为不变（`homeInsightsSource`、`fetchInsights('all')`、`readsByDraft`）。
  - `WeekList` 的 props：`{ week, now, reads, draggingId, overDay, onDayDragOver(key), onDayDragLeave(key), onDayDrop(key, id), onPickDay(key), onPublish, onCorrect, onUnpublish, onPick, onUnschedule, onOpenPlaceholder, onReschedulePlaceholder, onClearPlaceholder, onDragStart, onDragEnd, pulseId, pending, touch }`。
    - Task 4 会接上拖拽相关的 props；本 task 先把 `onDayDrop` 接到现有的 `dropOnDay`。

- [ ] **Step 1:** 在 `state.js` 加 `useAllTimeReads()`，`DraftHome` 改为 `const reads = useAllTimeReads()`。运行 `npm test`。Expected：全绿，首页阅读数行为不变。
- [ ] **Step 2: 页头**，按 spec §4.1：
  - 衬线「排期」。
  - `‹ 本周 ›`：箭头 `aria-label` 为「上一周」「下一周」；中间按钮在本周时显示「本周」，并带 `aria-current`；其他周显示「回到本周」。
  - 日期线：`M 月 D 日 – M 月 D 日 · 本周/上周/下周 · zoneLabel`。不相邻的周省略中间那一段。
  - h1 大句：
    - 本周和未来周：「这周排了 {N} 篇，已发 {M} 篇，」换行「还有 {K} 天空着。」。K 为 0 时第二行为「每天都排上了。」。
    - 过去的周：「这周发了 {M} 篇。」；有过点时为「这周发了 {M} 篇，还有 {O} 篇没确认。」。
    - 数字用 `AnimatedNumber`。
    - 「这周」在非本周时改为「那周」（下周就写「下周」）。
  - 删掉 kicker「PUBLISH SCHEDULE · 发布日历」。
- [ ] **Step 3: 其他周过点提示**：`overdueElsewhere` 不为 null 时，在 h1 下显示「另有 {count} 篇过点稿在之前的周 · 去看看」。点击后 `setWeekKey(targetWeekKey)`，并让 `setLocateId(firstId)` 走现有定位脉冲。
- [ ] **Step 4: 周清单**，按 spec §4.2 表格逐字实现每种条目的标记、状态文字和操作：
  - 每天一行 `grid-template-columns: 96px 1fr`。今天的行显示「今天」胶囊，并用 `--hover` 底色。
  - 已排未到点：今天的显示 `countdown`；不就绪的显示「还差 N 项」。
  - 已排过点：常显「标记已发」（主按钮）和「改期」，「更多」里放「取消排期」。状态文字为「已过点，待确认」，前面一个 `--bad` 小圆点。
  - 已发：标题用 `--ink2`，显示对勾和「已发」。有阅读数时为「已发 · 2,100 阅读」，数字用 `toLocaleString('zh-CN')`。计划与实际不在同一天时加「实际 12/3 21:05」。操作是「改发表时间」，打开现有 `PublishDialog` 的更正模式；「更多」里放「撤销标记」。
  - 占位：虚线圆，「商单占位 · 还没开写」或「选题占位 · 还没开写」，商单带合作方，「已攒 N 条想法」。操作是「打开备料」「改日期」；「更多」里放「取消占位」，过期占位写「移除占位」。
  - 空日子：整行是 `<button>`。文案为「空着 · 把待排稿拖过来，或点这里选一篇」；过去的日子或 `touch` 时只写「空着 · 点这里选一篇」。点击 `setPicker({ day: key })`。
  - 非过点条目的操作在 `:hover, :focus-within` 时显示，「去排版复制」「下载封面」放在已排条目的操作里。
- [ ] **Step 5:** 删掉 `ScheduleAgenda` 的引用和 `client/schedule-agenda.jsx`，并删除对应 CSS（`.ws-sched-agenda`、`.ws-sched-task*`、`.ws-sched-next-line`、`.ws-sched-overdue-queue`、`.ws-sched-today-list` 等）和旧周历列样式（`.ws-sched-week`、`.ws-sched-day*` 若不再使用）。用 `grep -n "ws-sched-agenda\|ws-sched-task" client/` 确认没有残留引用。
- [ ] **Step 6:** 修复无效日期崩溃：`ScheduleView` 里所有 `dayKey(new Date(pubSlot(a)))` 改为走 `buildWeek` 的结果，或改用 `safeDayKey`。验证：`grep -n "dayKey(new Date(pubSlot" client/schedule.jsx` 无结果。
- [ ] **Step 7:** 运行 `npm test && npm run build`。Expected：全绿、构建成功。在 dev 预览（`PORT=4175 npm run dev`）里打开排期页，对照原型目测，并核对：今天行、过点行、已发行、占位行、空日子、定位脉冲（从首页点排期稿跳过来）。
- [ ] **Step 8: Commit** `feat(schedule): week list layout replaces the column calendar and agenda`，包含两个 bundle。

### Task 3: 待排坞与窄屏

**Files:**
- Create: `client/schedule-dock.jsx`：`Dock` 组件。
- Modify: `client/schedule.jsx`：坞的渲染换成 `<Dock>`。
- Modify: `client/styles.css`

**Interfaces:**
- Consumes: `sortDock`、`firstOpenDay`（Task 1），`week`（Task 2 已在 `ScheduleView` 里算好）。
- Produces: `Dock` 的 props：`{ dock, readyCount, query, setQuery, filter, setFilter, expanded, setExpanded, draggingId, over, onDragOver, onDragLeave, onDrop(id), onPick(draft), onDragStart, onDragEnd, touch }`。

- [ ] **Step 1:** 按 spec §4.3 实现：
  - 标题「待排 {n}」，旁边小字「就绪 {r}」。
  - 搜索框加 `SlidingTabs` 的「全部 / 就绪」。
  - 列表用 `sortDock`。每行：就绪环 · 标题 · meta。已就绪时 meta 为「已就绪 · {chars} 字」，否则为「还差 N 项」，hover 或 focus 时用 `title` 列出未完成的 `readiness.items[].label`。
  - hover 或 focus 时显示「排到…」，点击 `setPicker({ id, day: firstOpenDay(week, todayKey) })`。
  - 无搜索词时只显示前 5 篇，其余收在「再看 {n} 篇」后面。
  - 底部提示逐字使用 spec 原文。
  - 空状态、无匹配和「清空搜索与筛选」沿用现有文案。
  - 不显示封面缩略图。
  - 标题按钮打开稿件（`openDraft`），行可拖。
- [ ] **Step 2:** 窄屏和触屏，按 spec §5.5：
  - `.ws-sched` 设 `container-type: inline-size; container-name: sched`。
  - 在 `@container sched (max-width: 760px)` 下：
    - 坞收到周清单上方，显示「待排 {n} 篇 · 就绪 {r} ›」的切换条（沿用 `dockExpanded`）。
    - 周清单左列变 56px，周几和日期分两行。
    - 条目操作改成常显的「更多」。
  - `touch` 判定：`window.matchMedia('(pointer: coarse)').matches`，组件挂载时取一次即可。
- [ ] **Step 3:** 运行 `npm test && npm run build`。在预览里把宽度调到 480px 和 1280px，核对：无横向滚动、切换条可开合、「排到…」默认日子正确（本周第一个今天起的空日）。
- [ ] **Step 4: Commit** `feat(schedule): calm dock with ready-first list and narrow layout`

### Task 4: 拖拽（落点预览、同日不动、翻周）

**Files:**
- Modify: `client/schedule.jsx`：拖拽状态和处理函数。
- Modify: `client/schedule-week.jsx`：行的落点样式和预览文案。
- Modify: `client/styles.css`

**Interfaces:**
- Consumes: Task 2 的 `WeekList` 拖拽 props，Task 3 的 `Dock` 拖拽 props。
- Produces: 无（最后一个功能 task）。

- [ ] **Step 1:** 落点预览：`overDay === key` 时整行用虚线 `--ink` 边框，空白处显示「松手排到{周几} {HH:MM}」。时间为被拖稿件原来的时分（来自 `draggingId` 对应稿件的 `scheduledFor`），没有就是 20:00。
- [ ] **Step 2:** 同日不动：`dropOnDay` 在已排稿件的原日 `=== key` 时直接返回，不调用 `act`。
- [ ] **Step 3:** 拖拽翻周：
  - 拖拽中给箭头加 `onDragOver`（`preventDefault`）、`onDragEnter`、`onDragLeave`、`onDrop`。`onDrop` 只做清理，不排期。
  - 进入箭头启动 500ms 计时器，到点后翻一周，然后每 700ms 再翻一周；离开箭头时清除计时器。计时器存在 `useRef` 里，组件卸载时也要清除。
  - 停留时箭头加 `is-drag-hover`，旁边显示「停一下翻到下周」或「停一下翻到上周」。
  - 翻周复用现有 `setWeekKey`，滑动动画照旧。
- [ ] **Step 4:** 兜底清理：`draggingId` 不为 null 时，在 `document` 上监听 `dragend` 和 `drop`。触发时清空 `draggingId`、`overDay`、`dockOver` 和翻周计时器，effect 退出时移除监听。落下时 id 仍从 `dataTransfer.getData('text/plain')` 读。
- [ ] **Step 5:** 运行 `npm test && npm run build`。然后在 Chrome 预览里手测，逐条核对：
  1. 坞拖到周六：排到 20:00。
  2. 周三的已排稿拖到周五：保留原时分。
  3. 拖回周三原地：无请求、无 toast。
  4. 拖回坞：出现「已移回待排」。
  5. 拖到 › 停 0.5s：翻到下周；继续停：再翻。
  6. 在下周的周二松手：排上，并出现跨周通知「查看当周」。
  7. 在箭头上松手：什么都不发生，所有高亮都清掉。
  8. 拖本周已排稿翻到下周再松手：成功改期，再次拖拽正常（Review Focus 第 2 条）。
  9. 拖拽中按 Esc：高亮和计时器都清掉（Review Focus 第 3 条）。
- [ ] **Step 6: Commit** `feat(schedule): drop preview, same-day no-op and drag-to-flip-week`

### Task 5: 收尾（对话框样式、深色、可访问性、README）

**Files:**
- Modify: `client/styles.css`
- Modify: `README.md`：排期页的描述行（若有提到「周历」「今日议程」就改成新的说法）。

- [ ] **Step 1:** 调 `.ws-sched-picker` 等对话框样式，与新页面一致：圆角用 `--calm-r-card`，只用允许的颜色变量。行为不改。
- [ ] **Step 2:** 深色主题：在预览里给 body 加 `data-ds-dark-theme` 属性，逐项看今天行、过点圆点、虚线圆、拖拽虚线框、箭头高亮是否可辨。
- [ ] **Step 3:** 可访问性核对：
  - Tab 能走到每个操作。
  - 空日子行是按钮。
  - 「更多」可用键盘打开。
  - 所有按钮至少 44px 高（窄屏下实际量一次）。
  - `prefers-reduced-motion` 下没有滑动动画和数字滚动。
  - `grep -n "var(--muted)" client/styles.css` 的新增行为 0。
- [ ] **Step 4:** 运行 `npm test && npm run build`。Expected：全绿。
- [ ] **Step 5: Commit** `feat(schedule): dialog polish, dark theme and a11y pass`

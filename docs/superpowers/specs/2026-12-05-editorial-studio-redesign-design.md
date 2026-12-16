# 小钥写作工作流 · 宣纸刊物全站重塑与双皮肤体系设计定稿

> 视觉基准样稿：[docs/mockups/draft-home-toc/](../../mockups/draft-home-toc/index.html)（含 6 页完整静态样稿，右下角「样稿 · 看深色」为样稿专用明暗预览开关，不属于产品界面：`index.html`、`editor.html`、`prep.html`、`schedule.html`、`insights.html`、`skills.html`）。

## 1. 背景与目标（Why）

当前工作台虽克制整洁，但停留在“灰白线框工具”阶段，在首屏体验与日常高频操作上存在结构性硬伤：
1. **首屏焦虑与重复噪音**：稿面顶部用 40px 巨字催办（且硬编码“有一篇”与事实冲突），下方 6 格卡片反复复读「过点待确认」并把同名副本铺满首屏，与下方「已排期」重复且同状态圆点色自相矛盾。
2. **主稿失衡且主按钮错位**：「继续写」白卡右侧大片死白，健身环式 `ReadyRing` 把 5 道离散出版工序揉成模糊百分比，且缺质检时主按钮仍写「继续排版」，动作与真实阻塞点脱节。
3. **列表栅格失守**：每行 18px 小黑圈分辨度极低；副本折叠按钮挤在行外导致右侧时间列呈锯齿错位；标题中偶尔裸露 Markdown 转义符（如 `CLAUDE\.md`）。
4. **人格分裂**：冷数码系统蓝（`#2456b8`）侧栏、人文宋体标题、黑白线框按钮与表单红告警各说各话，未发挥工作室既有的陶土朱砂（`--dh-terracotta`）与稿纸基因。

**目标**：以「个人出版工作室 · 刊物目录页」为贯穿全站的统一设计语言，分四期重塑全站 6 个核心工作面，同时以**双皮肤机制**保留原简约宿主风格供用户按喜好自由切换。

## 2. 目标、非目标与反目标

* **Goals**
  * 一套升级后的信息架构与交互体验，彻底解决复读催办、按钮错位、列对齐崩坏、副本堆积与低对比度问题。
  * 双皮肤实时切换：`editorial`（界面名「刊物」，新默认，明暗跟随宿主：浅色「宣纸」、深色「夜墨」）与 `classic`（界面名「简约」，原宿主风，继续跟随 DSH 宿主语义 token）。
  * 命名纪律：「宣纸 / 夜墨」只指 editorial 皮肤下的明暗两态，「刊物 / 简约」只指皮肤；两组词不得混用，避免用户分不清「宣纸」是皮肤还是浅色。
  * 全站页脚落款动态读取用户设置的公众号名或自定义品牌名；未配置时不渲染。
  * 分 4 个独立可验收阶段推进（Phase 1 → 2 → 3 → 4），每阶段构建、单测与深浅色均独立达标。
* **Non-goals**
  * 不引入任何新第三方运行时依赖或字体 CDN（继续纯系统宋体/无衬线/等宽字栈）。
  * 不更改现有后端核心业务协议、文章存储格式、AI 改稿/质检/生图/排期/复盘业务语义。
  * 不重写排版预览（`LayoutView`）与一稿多发（`DeriveView`）内部功能逻辑，只保证其外壳与双皮肤协调。
* **Anti-goals**
  * 绝不为了“保留旧皮肤”而维护两套平行的 React 页面组件。
  * 绝不放置假装饰（例如标了 `⌘K` 就必须真实响应快捷键；页脚不硬编码作者名）。
  * 深色模式下「正文稿纸（`.ws-sheet`）」不可变成黑底，必须维持温润浅纸以还原公众号真实阅读态。

## 3. 方案对比与最终拍板（Approaches）

| 方案 | 做法 | 取舍 | 结论 |
| :--- | :--- | :--- | :--- |
| **方案 A（采用）** | **一套新信息架构 + `data-ui-skin` 双视觉皮肤层** | 所有体验修复（聚合校样、五印工序、铅垂对齐、真 `⌘K`）全皮肤共享；皮肤仅通过 CSS token + 少量语义修饰切换，维护成本与单测不翻倍。 | **采用** |
| 方案 B（放弃） | 平行保留旧版 JSX 页面组件 + 新增一套新版页面组件 | 5 个模块代码和单测直接翻倍；切回旧版会把已公认的 UX 硬伤（6 格复读、时间列错位、按钮错位）原样带回。 | 放弃 |

## 4. 系统约束（Constraints）

* **运行环境**：Node `>= 20`，ESM，React 18，esbuild 构建；零新增运行时依赖。
* **宿主挂载**：服务 DSH 插件入口（`client/index.jsx`），`.ws-root` 需挂载 `data-ui-skin` 属性。
* **可读性底线（WCAG AA）**：`--ink3` 承载 11–13px 的时间、提示、元信息，必须对页面底与卡片底同时 ≥ 4.5:1。`editorial` 浅色 `--ink3` 固定为 `#716B60`（对 `#F4F1EA` 4.68:1、对 `#FBF9F4` 5.02:1）；深色固定为 `#8E877B`（对 `#171512` 5.12:1、对 `#201D19` 4.72:1）。原定稿 `#7D776C` 实测仅 3.94:1、`#878074` 对卡片仅 4.29:1，均不达标，作废。禁止再对 `--ink3` 文本叠加 `opacity`。
* **Token 命名对齐（实现以代码现有名为准）**：样稿 `shared.css` 的变量名是设计稿简写，落地时一律映射到 `client/styles.css` 现有 token，不得新造同义变量：

  | 样稿 / 本文 | 代码 token | 说明 |
  | :--- | :--- | :--- |
  | `--paper`（样稿）/ `--paper-bg` | `--bg`、`--panel` | 页面底。**注意**：代码里的 `--paper` 是正文稿纸色，与样稿同名不同义 |
  | `--sheet` | `--card` | 卡片、浮层、输入框底 |
  | 稿纸（`.ws-sheet`） | `--paper` / `--paper-ink` / `--paper-line` | 深色下仍为浅纸 `#F6F2E8` |
  | `--cinnabar` | `--dh-terracotta`（`--accent` 指向它） | 朱砂 |
  | 新增 | `--ink3`、`--hair`、`--cinnabar-soft`、`--cinnabar-ring`、`--kraft`、`--kraft-line`、`--rail-on`、`--row-hover` | **`classic` 也必须定义**（由宿主 token `color-mix` 推导），否则共享组件在简约皮肤下取不到值 |

* **视觉纪律（拉高审美天花板的硬规则）**：
  * **朱砂稀缺**：朱砂只标「需要你处理」的事：过点、标红、临期、当前下一步主圆印。进度点的「下一步」用墨色空心环，不用朱砂；同屏朱砂焦点不超过一处大面积 + 若干行内文字。
  * **字号阶梯**：只用 `11 / 12 / 13 / 14 / 15 / 16 / 18 / 20 / 24 / 30 / 38 / 64`（px），禁止 12.5、13.5 这类半号；样稿已按此收敛。
  * **中文标题断行**：动态标题一律 `text-wrap: balance; word-break: keep-all; overflow-wrap: anywhere`，禁止在样稿或实现里写死 `<br>`，也不许把「大模 / 型」拆开。
  * **动效**：统一 150ms，复用现有 `--dur-fast` / `--ease-out`；`prefers-reduced-motion: reduce` 时关闭过渡。
  * **焦点环**：`:focus-visible` 用 `--ink` 而非 `--accent`，避免朱砂焦点环被误读为报错。
  * **数据自洽**：同一份样稿里计数、日期、状态必须互相对得上（见附录「样稿修订记录」）。
* **验证门槛**：每阶段结束须通过 `npm test`、`npm run build`。

## 5. 分期架构设计（Phase 1 → Phase 4）

### Phase 1：全站双皮肤色盘、落款数据源与外壳底座
1. **双皮肤持久化与状态模型（`client/ui-skin.js` + `src/settings.js` + `src/host.js`）**
   * 允许值：`UI_SKINS = ['editorial', 'classic']`，默认 `'editorial'`。
   * 后端 `settings.json` 新增 `uiSkin` 字段（`readSettings` 规范化，非法值回落 `'editorial'`；`POST /settings` 支持保存 `uiSkin`；`snapshotState` 下发 `uiSkin`）。
   * 前端 `client/ui-skin.js` 提供 `normalizeUiSkin`、`readCachedUiSkin`、`writeCachedUiSkin`（`localStorage` 键 `ws-ui-skin` 做首帧防闪烁兜底），`client/state.js` 维护 `uiSkin` 状态与 `setUiSkin(skin)`（即时更新 DOM/缓存并静默 PATCH/POST `settings`）。
   * 入口挂载：`client/index.jsx` 在 `.ws-root` 上绑定 `data-ui-skin={uiSkin}`。
2. **双皮肤切换入口**
   * **只放在设置弹窗**（`SettingsDialog` 的品牌/外观区块，两档分段：`刊物` / `简约`，附一行小字「随时可切回」）。
   * **不进左侧栏**：皮肤是低频偏好，侧栏只放导航与速记 / 模型 / 设置三个工具；侧栏里一个写着「简约」的按钮会被误读成导航项，且每天都在占位。样稿已去掉侧栏里的明暗/皮肤按钮。
3. **动态页脚落款（`colophonName`）**
   * `src/settings.js` 在 `readSettings` 中额外记录 `brandAuthorCustom: Boolean(brandField(saved.brand?.author, 32))`（区分“用户真填过”与“仅命中 `DEFAULT_BRAND` 兜底”）。
   * `src/host.js:snapshotState` 下发 `colophonName`: 优先取 `settings.mp?.name?.trim()`，其次在 `settings.brandAuthorCustom` 为真时取 `settings.brand.author`，否则返回 `''`。
   * 前端新增轻量公共组件 `EditorialColophon`（`client/editorial-chrome.jsx`）：仅在 `colophonName` 非空时渲染 `{colophonName} · 编辑部`；字距靠 CSS `letter-spacing`，文本里不插空格（否则读屏会逐字念、复制会带空格）；`classic` 皮肤下隐藏。
4. **双皮肤 CSS Token 与公共组件（`client/styles.css` + `client/editorial-chrome.jsx`）**
   * `.ws-root[data-ui-skin="editorial"]`：
     * 浅色宣纸：`--paper-bg:#F4F1EA`、`--sheet:#FBF9F4`、`--ink:#1B1A17`、`--ink2:#5D584F`、`--ink3:#7D776C`、`--line:#DED7C8`、`--hair:#E9E3D7`、`--cinnabar:#A84B2C`、`--cinnabar-soft:#F1E3DA`、`--kraft:#EAE0CE`、`--ok:#2D6A4F`，配极轻 SVG 分形宣纸噪点纹理。
     * 深色夜墨（`body[data-ds-dark-theme] .ws-root[data-ui-skin="editorial"]`）：`--paper-bg:#171512`、`--sheet:#201D19`、`--ink:#EDE8DE`、`--ink2:#B3ACA0`、`--ink3:#878074`、`--line:#342F28`、`--hair:#28241E`、`--cinnabar:#E27D59`、`--cinnabar-soft:rgba(226,125,89,.15)`、`--kraft:#2B241C`、`--ok:#75C49B`。
     * 左侧栏选中态去系统蓝，改为暖墨轻底（`rgba(27,26,23,.065)` / 深色 `rgba(237,232,222,.09)`）。
   * `.ws-root[data-ui-skin="classic"]`：保留现有 DSH 宿主语义 token（`--dsw-alias-*`），无宣纸噪点，点状引线与活字印框自动降级为清爽极简表达。
   * 公共组件 `EditorialMasthead`、`ProofBar`、`EditorialColophon` 供五大模块统一复用。

### Phase 2：稿面首页「刊物目录页」重构
1. **后端摘要与标题清洗（`src/article.js`）**
   * 新增纯函数 `cleanDisplayTitle(title)`：去除裸露 Markdown 反斜杠转义（如 `\.`、`\_`、`\*`、`\-`、`\[`、`\]`）。
   * 新增纯函数 `articleExcerpt(article, maxLen = 96)`：优先取 `article.summary?.trim()`，否则取首个非标题、非代码块、非媒体占位的纯文本段落前 `maxLen` 字。
   * `listMeta(article, opts)` 返回新增字段 `excerpt`（不破坏既有字段）；`title` 保持存储原值，展示侧或 `listMeta` 清洗策略在计划中明确（`cleanDisplayTitle` 放在纯模型/渲染层，避免影响基于原标题的搜索/匹配测试）。
2. **「今日校样」聚合模型与就地展开清单（`client/today-model.js` + `client/today.jsx`）**
   * 保留既有 `buildToday` 输出与单测兼容，新增 `summarizeTodayProof({ articles, placeholders, insights, now })`：
     * 按类聚合为最多 3 枚醒目读数段（过点待确认 / 今日要发 / 标红待降 AI / 备稿临期 / 就绪未排期 / 待导数据 / 尝试待结论），按紧迫度排序；同名副本过点条目自动归拢计数，不再复读 6 遍。
     * 返回 `{ total, buckets, groups }`（与计划 Task 5 同名），其中 `total === 0` 时整条校样安静收起。
   * 点击某个分类读数或右侧「逐条处理 N 项」时，在横线下方就地平滑展开按类别分组的校样清单，点任意条目直达对应模块/稿件侧栏。
3. **案头主稿与五枚活字圆印（`client/draft-home-model.js` + `client/app.jsx`）**
   * 「案头」稿沿用现有 `buildDraftHome` 的 `featured` 规则（当前打开的稿，否则进行中第一篇），不另立新规则。
   * 新增 `resolveHeroPlan(draft)` 纯函数：
     * 将 `readiness.items` 映射为固定 5 枚圆印：`文(body)`、`题(title)`、`检(quality)`、`封(cover)`、`幅(banner)`，标注每步状态 `done | next | pending`（第一个未完成项为 `next`）。
     * **主操作按钮精准对齐“下一步”**：
       * 下一步为 `body`/`title` → 「继续写正文 →」/「去定标题 →」（进稿面/文章侧栏）
       * 下一步为 `quality` → 「去做质检 →」（进稿面并打开 `quality` 侧栏）
       * 下一步为 `cover` → 「去生成封面 →」（进稿面并打开 `images` 侧栏）
       * 下一步为 `banner` → 「去配横幅 →」（进 `layout` 视图）
       * 5/5 全部就绪且未排期 → 「去排期发车 →」（跳排期模块并定位该稿）；已排期 → 「预览成稿 →」（进 `layout` 视图）。原「继续排版」暗示还有活没干，正是要修的「动作与真实状态脱节」，作废。
     * 副操作保持「回稿面改稿」或「打开排版预览」，右侧提示「还差 N 道工序就能排期」/「五道工序齐备，随时可发」。
   * 每一枚圆印皆为真实 `<button>`，点击直达对应工序面板。
   * **右侧双态封面画框**：
     * 有 `coverId` 时渲染真实 `2.35:1` 封面图（复用 `coverUrl`）+ 四角裁切线 + 下方 `1:1` 居中裁切预览；图片加载失败自动回退至「封面待定」。
     * 无 `coverId` 时渲染斜纹「封面待定」裁切框 + 「生成封面」直达按钮 + `1:1` 次条说明。
4. **目录式稿件台账（`client/app.jsx` + `client/styles.css`）**
   * 彻底替换 18px `ReadyRing` 为 5 点微缩刻度（已完成墨实心、下一步墨色空心环、未到浅灰）；阻塞信息（标红 / 过点）只由右侧状态列用朱砂文字表达，进度点不再上朱砂。
   * 状态列优先级：`过点，待确认` > `标红 N 段` > `已就绪` > 字数 / `在写`；已排期分组按发出时间排列（未来在前，过点按时间倒序在后），分组标题旁给一行计数小结。
   * 严格 4 列 Grid（`44px minmax(0,1fr) auto 86px`）：标题 + 可点击的 `案头` 印/`另 N 份副本` 轻标 + 点状引线（`.ws-toc-lead`，窄屏 `@container (max-width: 680px)` 下自动隐藏）+ 状态 + 等宽时间，保证时间列绝对铅垂对齐。
   * hover 或 `:focus-within`（键盘 Tab 进入行）时，行尾状态与时间淡出，原地淡入 `创建副本 / 归档`（归档页含 `删除`），零列宽抖动；触控设备（`hover: none`）不做覆盖，改在行尾给一个 `⋯` 菜单，状态与时间保持可见。
   * 接入真实 `⌘K` / `Ctrl+K` 聚焦搜索框、`Esc` 清空并失焦；`kbd` 文案按平台显示 `⌘K` 或 `Ctrl K`。全站搜索快捷键统一为这一个（备稿页原 `/` 作废）。
   * `已发布`（按月折叠 + 目录引线 + 阅读量细条）与 `已归档` 同步采用同套目录语言。

### Phase 3：正文稿纸页（`PaperModule`）外壳与夜墨暗宣升级
* 顶栏（`.ws-top`）、左栏改稿对话（`.ws-chat`）、中栏稿纸与纸边批注（`.ws-sheet-wrap`）、右栏工具（`.ws-side`）统一接入双皮肤变量。
* 顶栏「稿面 / 排版预览 / 一稿多发」按验收反馈使用原圆角分段控件，保留滑动选中块和细分隔线。刊物皮肤的朱砂下划线用于右栏「文章 / 配图 / 质检」。
* 右栏顶部嵌入微缩版「文 · 题 · 检 · 封 · 幅」五印条（复用 Phase 2 的 `resolveHeroPlan`），点击任意圆印可原地切换侧栏 Tab 或视图，与稿面首页形成完整闭环。
* 深色模式（`夜墨`）下四周工作台沉入 `#171512 / #201D19`，中栏 `.ws-sheet` 保持温润浅宣 `#F6F2E8`（改 `--paper`）与干净边线，段间零阴影接缝。
* 纸边批注卡**不得撑高段落**：批注列高度不参与行高计算，卡片浮出；多张卡相撞时向下顺延。段号只有一套（朱雀段号），小标题块不再加第二套「01」节号，段号与小标题基线对齐。

### Phase 4：备稿 / 排期 / 复盘 / 技能 四大模块逐一焕新
* **备稿（`client/prep-page.jsx`、`client/prep-notes.jsx`）**：换用 `EditorialMasthead` + `ProofBar`（标签「备稿提示」）；极简细线随手记输入框；选题袋切角耳标 + `--kraft` 牛皮纸商单区分 + 临期朱砂圆戳；右侧活字方标（`链 / 文 / 图`）散纸条 + 底部 `EditorialColophon`。
* **排期（`client/schedule.jsx`、`client/schedule-week.jsx`、`client/schedule-dock.jsx`）**：`EditorialMasthead` + `ProofBar`（标签「发版提醒」）；顶部「下一篇」宋体大号倒计时；七天活页周历（过点收束为朱砂圆点 + 时间，今日白纸列齐平收口，空版虚线撑满）；下方集中「过点待确认」操作行与双列 5 点「待排」坞 + `EditorialColophon`。
* **复盘（`client/insights.jsx`、`client/review-trend.jsx`、`client/review-articles.jsx`、`client/review-patterns.jsx`）**：`EditorialMasthead` + `ProofBar`（标签「本期提要」）；6 项大号宋体无框指标栏；SVG 折线图独立 46px 左侧 Y 轴槽（消除撞线，动态读 CSS 变量支持夜墨深色）；「每篇成绩」接入点状目录引线；底部「从数据里读出来的规矩」按钮降级为细框按钮 + `EditorialColophon`。
* **技能（`client/skills-page.jsx`）**：`EditorialMasthead`；删去多余顶部复述大标题，直入「你的风格」（朱砂竖线口吻标本 + 封面样张 + 插图）；内置技能双列活字方印（`写 题 去 朱 幅 封 图 卡 串 书`，自定义版本亮朱砂框）；统一细框按钮层级 + `EditorialColophon`。

## 附录：样稿修订记录（2026-12-05 审稿）

* **数据自洽**：稿面「已排期」补上今晚 20:00 待发稿与上周过点稿，按发出时间排序，6 篇过点与今日校样、排期页的「6」一致；进行中 79 = 已排期 7 + 在写 72，「更早的草稿」66 = 72 − 6；案头稿在目录里显示「标红 12 段」，与稿纸页一致；稿纸页发车体检改为「2 / 3 通过」；备稿页合作袋改名，不再与 12/01 已发稿同题；复盘「近 30 天」改为 11/05–12/04，发文刻度补齐 9 处，对比口径统一为「同题材」；排期页过点清单补「其余 3 篇 · 展开」。
* **结构**：侧栏去掉不存在的「稿纸」导航项（稿纸属稿面模块，进入时高亮「稿面」）；去掉侧栏明暗按钮，改为样稿右下角预览开关。
* **版式**：主稿标题去掉写死的 `<br>`，改用 balance + keep-all；封面框顶部与标题对齐；稿纸批注卡不再撑高第 04 段；小标题去掉重复节号；字号收敛到 12 级阶梯；落款去掉文本空格与 `opacity`。
* **色彩**：`--ink3` 提至 AA；进度点「下一步」改墨色空心环；硬编码色（合作袋描边、下一步光晕）改为 `--kraft-line`、`--cinnabar-ring` token，深色可用。
* **PNG**：8 张 2× PNG 已按修订后 HTML 重新导出（无头 Chrome，`?theme=light|dark&export=1` 隐藏样稿开关）。PNG 与 HTML 冲突时以 HTML 为准。

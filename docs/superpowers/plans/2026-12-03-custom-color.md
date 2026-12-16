# 自定义配色 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 排版配色加一个「自定义」：用户选一个主色，系统推出整套五色，正文、横幅、一稿多发、SVG 卡片都跟着换。

**Architecture:** 纯函数 `src/custom-theme.js` 负责规范化和推导；引擎每次渲染建局部配色表，有 `customColor` 就多一个 `custom` 条目，页面脚本不动；宿主存 `layoutPreferences.color` 并透传；右栏面板追加第 16 个色点和就地展开的改色面板。

**Tech Stack:** Node ESM、node:test、React 18 + esbuild、纯 CSS。

**Spec:** `docs/superpowers/specs/2026-12-03-custom-color-design.md`

## Global Constraints

- 加深门槛：主色对白色对比度低于 3:1 才加深；15 套内置主色都不加深。
- 推导比例：soft 5%、tint 15%、line 43%（主色与白色混合，每通道四舍五入）。
- mark：主色色相 30°–75°（含边界）且饱和度 ≥ 10% 用 `#CEE9FD`，否则 `#FCE7A6`。
- 颜色一律规范化为大写带 `#` 的 `#RRGGBB`；只收 6 位，可带可不带 `#`。
- 存原色（规范化后），不存加深后的色；显示和渲染用加深后的 `main`。
- 文案：400「请选择有效的自定义颜色。」；加深提示「这个颜色在白底上太浅，已自动加深到 #XXXXXX，正文才看得清。」；hex 错误「请输入 6 位十六进制颜色，例如 #C9643E」；配色名「自定义」；标题旁按钮「改色」。
- 导出的 `THEMES` 常量和页面脚本 `PAGE` 字符串都不许改；没给 `customColor` 时引擎输出逐字节不变，`test/fixtures/layout-golden/expected.json` 不改。
- CLI 不变；设置页全局默认配色不接受 `custom`。
- 每次改界面都提交 `dist/client.js`（`npm run build`）。
- 提交信息结尾：`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。

## Review Focus

1. **颜色写法不一致导致误重载**：取色器给小写、手输带不带 `#`，同一个色不能触发 iframe 重载或「颜色变了」分支。Task 1 测 `normalizeHex`，Task 4 在浏览器里用小写和不带 `#` 各应用一次同色，确认不重载。
2. **自定义色改了但页面里还是旧色**：改色走服务端保存 + 重载，重载后必须自动选中 `custom` 且是新色。Task 4 浏览器验证连改两次颜色。
3. **SVG 卡片和一稿多发拿到旧色或回落品牌橙**：任何还在用 `THEME_COLORS[theme]` 或 `THEMES.includes(theme)` 过滤的地方都会静默变橙。Task 3 grep 清零并加宿主测试；Task 4 验证卡片缓存 key 含 color。
4. **没用自定义的文章输出变了**：golden 期望不改是硬约束。Task 2 跑 golden。
5. **custom 但没 color 的脏数据**（手改 state、旧版本写入）：所有入口回落品牌橙或设置配色，不报错。Task 2、Task 3 各有一条测试。

---

### Task 1: 推导函数

**Files:**
- Create: `src/custom-theme.js`
- Test: `test/custom-theme.test.js`

**Interfaces:**
- Produces: `normalizeHex(value: unknown): string | null`；`deriveCustomTheme(hex: string): { main, soft, tint, line, mark: string, darkened: boolean }`（非法输入抛 `TypeError`）；`contrastOnWhite(hex: string): number`（测试和 Task 4 提示用）。

- [ ] **Step 1: 写失败测试** `test/custom-theme.test.js`：
  - `normalizeHex('c9643e') === '#C9643E'`、`normalizeHex('#c9643e') === '#C9643E'`；`normalizeHex('#C9643')`、`normalizeHex('red')`、`normalizeHex('#abc')`、`normalizeHex(null)` 都是 `null`。
  - 引擎 `THEMES`（`vendor/layout/layout.js`）15 个主色 `deriveCustomTheme(main).darkened === false` 且 `.main === main`。
  - blue、teal、rose、amber、morandi、mist、matcha：推出的 soft / tint / line 与内置值每通道差 ≤ 10。
  - `deriveCustomTheme('#FFD400')`：`darkened === true`，`contrastOnWhite(result.main) >= 3`，`mark === '#CEE9FD'`。
  - `deriveCustomTheme('#2952B6').mark === '#FCE7A6'`；`deriveCustomTheme('#9D6311').mark === '#CEE9FD'`（琥珀，色相约 35°）；灰色 `#808080` 的 mark 为 `#FCE7A6`。
  - `deriveCustomTheme('nope')` 抛 `TypeError`。
- [ ] **Step 2: 运行确认失败** `node --test test/custom-theme.test.js` → 模块不存在。
- [ ] **Step 3: 实现** `src/custom-theme.js`。加深：HSL 保色相饱和度，亮度按小步递减直到 `contrastOnWhite >= 3`。
- [ ] **Step 4: 运行通过** `node --test test/custom-theme.test.js` → PASS；`npm test` 全绿。
- [ ] **Step 5: 提交** `git commit -m "feat(layout): derive a full palette from one custom colour"`

### Task 2: 引擎和排版入口

**Files:**
- Modify: `vendor/layout/layout.js`（`renderPage` ~1729、`renderSvgCard` ~1814、`renderFragment` ~1824）
- Modify: `src/layout.js`（`THEME_NAMES`、`resolveLayoutPreferences`、新增 `themeColors`、`renderLayout`、`renderWechatHtml`、`renderSvgCard`）
- Test: `test/custom-color-engine.test.js`

**Interfaces:**
- Consumes: Task 1 `normalizeHex`、`deriveCustomTheme`。
- Produces:
  - 引擎三个函数的选项都多一个 `customColor?: string`（规范化后的原色）。
  - `resolveLayoutPreferences(settings, article) → { style, theme, color: string | null }`；`theme === 'custom'` 只在 `normalizeHex(article.layoutPreferences.color)` 非空时成立。
  - `themeColors({ theme, color }) → { main, soft, tint, line, mark }`。
  - `renderLayout` / `renderWechatHtml` / `renderSvgCard(card, prefs)` 接受 `{ ..., theme: 'custom', color }`，有合法 `color` 时放行 `custom` 并作为 `customColor` 传给引擎。
  - `THEME_NAMES.custom === '自定义'`。

- [ ] **Step 1: 写失败测试** `test/custom-color-engine.test.js`：
  - `renderLayout(md, { theme: 'custom', color: '#FFD400', studioOptions: {...} })` 的页面数据里 `palette.custom.main` 等于 `deriveCustomTheme('#FFD400').main`，`names.custom === '自定义'`，`default_theme === 'custom'`。（从 HTML 里取 `__DATA__` JSON 的写法参照 `test/layout-embedded.test.js`。）
  - 带横幅规格（参照 golden fixture 的 banner）时 `banner.custom` 存在。
  - `renderLayout(md, { theme: 'custom' })`（没 color）→ `default_theme === 'orange'`。
  - `renderWechatHtml(md, { theme: 'custom', color: '#2952B6' })` 输出里含 `#2952B6`，不含品牌橙 `#C9643E`。
  - `renderSvgCard(card, { style: 'std', theme: 'custom', color: '#2952B6' })` 的 html 含 `#2952B6`。
  - `resolveLayoutPreferences({}, { layoutPreferences: { style: 'std', theme: 'custom', color: 'ffd400' } })` → `{ style: 'std', theme: 'custom', color: '#FFD400' }`；`color` 缺失或非法 → `theme` 回落 `orange`（或设置里的配色），`color: null`；`{ theme: 'blue', color: '#FFD400' }` → `theme: 'blue', color: '#FFD400'`。
  - `themeColors({ theme: 'custom', color: '#FFD400' }).main === deriveCustomTheme('#FFD400').main`；`themeColors({ theme: 'blue' }).main === '#2952B6'`。
- [ ] **Step 2: 运行确认失败** `node --test test/custom-color-engine.test.js`。
- [ ] **Step 3: 实现**：三个引擎函数各建局部表 `const themes = customColor ? { ...THEMES, custom: { name: '自定义', ...deriveCustomTheme(customColor) } } : THEMES`，函数体内原读 `THEMES` 处改读 `themes`；`src/layout.js` 按 Interfaces 改。`PAGE` 字符串不动。
- [ ] **Step 4: 运行通过**：`node --test test/custom-color-engine.test.js test/layout-golden.test.js test/layout-embedded.test.js` → PASS，`git diff --stat test/fixtures` 为空；`npm test` 全绿。
- [ ] **Step 5: 提交** `git commit -m "feat(layout): render a per-request custom palette in the engine"`

### Task 3: 宿主存储与透传

**Files:**
- Modify: `src/host.js`（`view()` ~958 的 `xhsPalette`、layout 渲染 ~1356、`layout/preferences` ~2237）
- Modify: `src/svg-cards.js`（~211，确认 `preferences` 带 `color` 透传）
- Test: `test/host.test.js`（或新建 `test/custom-color-host.test.js`，沿用 host 测试现有的起服务写法）

**Interfaces:**
- Consumes: Task 1 `normalizeHex`；Task 2 `resolveLayoutPreferences`、`themeColors`、`renderLayout` 的 `color`。
- Produces: 文章 `layoutPreferences: { style, theme, color? }`；`state.lastLayoutPreferences` 同形；文章视图 `effectiveLayoutPreferences.color`；`xhsPalette` 为 `themeColors(effective)`。

- [ ] **Step 1: 写失败测试**：
  - `POST layout/preferences { id, style: 'std', theme: 'custom', color: 'ffd400' }` → 200，文章 `layoutPreferences` 为 `{ style: 'std', theme: 'custom', color: '#FFD400' }`，`lastLayoutPreferences` 相同。
  - 再 `POST { id, style: 'std', theme: 'blue' }`（不带 color）→ 200，`color` 仍为 `#FFD400`。
  - 再 `POST { id, style: 'std', theme: 'custom' }`（不带 color）→ 200，`theme: 'custom'`，用已存 color。
  - 新文章（无已存 color）`POST { theme: 'custom' }` → 400「请选择有效的自定义颜色。」；`POST { theme: 'blue', color: 'zzz' }` → 400 同文案；`POST { style: 'x', theme: 'custom', color: '#FFD400' }` → 400「请选择有效的正文风格和配色。」（先校验风格配色）。
  - 存了 custom 后文章视图 `xhsPalette.main === deriveCustomTheme('#FFD400').main`，`effectiveLayoutPreferences.color === '#FFD400'`。
  - `GET layout` 返回的页面数据里有 `palette.custom`。
  - 手写脏数据 `layoutPreferences = { style: 'std', theme: 'custom' }`（无 color）：文章视图 `xhsPalette.main === '#C9643E'`，`GET layout` 200。
- [ ] **Step 2: 运行确认失败**。
- [ ] **Step 3: 实现**：校验顺序按 spec §5；`view()` 改用 `themeColors`；layout 渲染把 `resolveLayoutPreferences` 的 `color` 传给 `renderLayout`。实现后 `grep -n "THEME_COLORS\|THEMES.includes" src/*.js`，每个剩余命中写进报告并说明为何不需要处理（CLI、settings 属于不处理）。
- [ ] **Step 4: 运行通过**：本任务测试 PASS；`npm test` 全绿。
- [ ] **Step 5: 提交** `git commit -m "feat(layout): store and serve a custom palette colour"`

### Task 4: 右栏「自定义」色点和改色面板

**Files:**
- Modify: `client/layout-panel.jsx`（「配色」段 ~248）、`client/app.jsx`（`LayoutView` 的 `onSelect` ~1300，新增应用自定义色的分支）、`client/state.js`（`bodyKey` ~430）、`client/svg-cards.jsx`（`cacheKey` ~56）、`client/svg-cards.jsx` 或 `client/app.jsx` 里所有含 `effectiveLayoutPreferences?.theme` 的 key（grep）、`client/styles.css`
- Test: `test/layout-panel-model.test.js`（纯逻辑部分）

**Interfaces:**
- Consumes: Task 1 `normalizeHex`、`deriveCustomTheme`（前端从 `../src/custom-theme.js` 引）；Task 3 的 `article.layoutPreferences.color`、`article.effectiveLayoutPreferences.color`；页面桥 `studioLayout.info().palettes` / `.theme`。
- Produces: 在 `client/layout-panel-model.js` 新增 `customSwatch(info, savedColor) → { color: string | null, selected: boolean, darkened: boolean }` 与 `applyCustomPlan(savedColor, nextColor) → 'switch' | 'save'`（规范化后相同为 `'switch'`）。

- [ ] **Step 1: 写失败测试**（`test/layout-panel-model.test.js`）：
  - `applyCustomPlan('#FFD400', 'ffd400') === 'switch'`；`applyCustomPlan('#FFD400', '#2952b6') === 'save'`；`applyCustomPlan(null, '#2952B6') === 'save'`。
  - `customSwatch({ theme: 'custom', palettes: [{ id: 'custom' }] }, '#FFD400')` → `selected: true`、`darkened: true`、`color === deriveCustomTheme('#FFD400').main`（颜色只从 `savedColor` 推导）；`customSwatch({ theme: 'blue', palettes: [] }, null)` → `{ color: null, selected: false }`。
- [ ] **Step 2: 运行确认失败** `node --test test/layout-panel-model.test.js`。
- [ ] **Step 3: 实现**，按 spec §7：
  - 网格 8 列、色点 26px、间距 8px；第 16 个色点由面板追加（无色时「+」圆）。
  - 点击规则、「改色」文字按钮、就地展开面板（取色器 + hex 框 + 五色预览 + 加深提示 + 「应用」「取消」，Esc 取消，`aria-expanded`）。
  - 「应用」：`'switch'` 走现有 `onSelect(style, 'custom')`；`'save'` 直接 `act('layout/preferences', { id, style, theme: 'custom', color })`，`picked` 设 `{ style, theme: 'custom' }`，失败清掉并 toast 服务端文字、面板不收起。
  - `bodyKey` 加 `current.layoutPreferences?.color ?? ''`；SVG 卡片 `cacheKey` 和 `previewKey` 加 `color`。
  - 标题旁：选中自定义时「自定义 · #XXXXXX」+「改色」。
- [ ] **Step 4: 运行通过** `npm test` 全绿；`npm run build`。
- [ ] **Step 5: 浏览器验证**（4181）：
  - 选 `#FFD400`：出加深提示；应用后 iframe 重载一次，正文和横幅换色，标题旁显示加深值。
  - 小写不带 `#` 再应用同色：不重载（Review Focus 1）。
  - 连改两次颜色：每次重载后自动选中自定义且为新色（Review Focus 2）。
  - 切回品牌橙、再点自定义：都不重载。刷新页面后自定义色仍在。
  - 一稿多发卡片和 SVG 卡片预览换色。
  - 1440、1024、375（375 用 375px 同源 iframe 量）：色点一行 8 个不换行，无横向滚动；深色主题（模拟）下改色面板可读。
- [ ] **Step 6: 提交**（含构建产物）`git commit -m "feat(layout): custom colour swatch and inline colour editor"`

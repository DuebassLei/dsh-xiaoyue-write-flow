# 宣纸刊物全站重塑与双皮肤体系 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 分四期将小钥写作工作流的 6 个核心工作面升级为「刊物目录页 / 个人出版工作室」信息架构，并通过 `data-ui-skin` 提供「宣纸刊物（含夜墨深色）」与「简约宿主」双皮肤实时切换。

**Architecture:** 底层只维护一套升级后的纯数据模型与 React 组件骨架，彻底修复复读催办、主按钮错位、列表锯齿与可读性问题；外观层通过 `.ws-root[data-ui-skin="editorial" | "classic"]` 与 `body[data-ds-dark-theme]` 驱动双皮肤及深浅色变量，后端 `settings.json` 持久化 `uiSkin` 并下发动态页脚落款 `colophonName`。

**Tech Stack:** Node.js `>= 20` (ESM), React 18, esbuild (`npm run build` / ), Node built-in `node:test` (`npm test`), CSS Custom Properties & Container Queries.

**Spec:** [docs/superpowers/specs/2026-12-05-editorial-studio-redesign-design.md](../specs/2026-12-05-editorial-studio-redesign-design.md)

## Global Constraints

- 零新增运行时依赖，不引入外部字体 CDN；沿用系统宋体（`'Songti SC', 'Noto Serif SC', 'STSong', Georgia, serif`）、无衬线与等宽字栈。
- DSH 插件入口（`client/index.jsx`）必须挂载 `data-ui-skin`。
- `editorial` 浅色三级墨色 `--ink3` 固定为 `#716B60`，深色 `--ink3` 固定为 `#8E877B`（均对页面底与卡片底 ≥ 4.5:1）；深色模式下 `.ws-sheet` 必须维持浅纸 `#F6F2E8`（写在 `--paper`）。
- 样稿变量名只是简写，落地按 spec §4「Token 命名对齐」表映射到 `--bg / --panel / --card / --paper / --dh-terracotta`，不新造同义变量。
- 视觉纪律按 spec §4 执行：朱砂只标待处理事项、12 级字号阶梯、标题 `balance + keep-all`、150ms 动效 + reduced-motion、焦点环用 `--ink`。
- **每个 UI Task 收尾都要做视觉验收**：在 DSH 宿主里分别截 `editorial` 浅色、`editorial` 深色、`classic` 三态，与对应样稿 HTML（不是 PNG）并排对照，差异写进 commit message 或修掉。
- 不破坏现有纯函数导出与单测契约（`buildToday`、`buildDraftHome`、`listMeta` 等保持向后兼容）。
- 每个 Phase 结束后必须通过 `npm test` 与 `npm run build`。

## Review Focus

- **非法或旧版 `settings.json` 缺少 `uiSkin` 字段，或 `localStorage` 在隐私模式下抛异常**：必须静默回落为 `'editorial'`，不得抛错阻塞渲染（固定单测见 Task 1）。
- **未手动配置品牌名时，`brand.author` 默认值 `小钥` 泄露到页脚落款**：未配置 `mp.name` 且未显式保存 `brand.author` 时，`colophonName` 必须为空字符串，页脚完全不渲染（固定单测见 Task 1）。
- **同名副本批量过点时，今日校样条计数爆炸或复读多遍**：`summarizeTodayProof` 必须对同名副本过点条目按家族归拢计数，并在 `total === 0` 时返回空结构让整条收起（固定单测见 Task 5）。
- **主稿 5/5 全部就绪、或已排期、或 `coverId` 图片 404 时，案头主稿按钮与封面框出现死状态**：`resolveHeroPlan` 必须在 5/5 未排期指向「去排期发车 →」、已排期指向「继续排版 →」，封面图加载失败自动退回「封面待定」（固定单测见 Task 6）。
- **窄容器与触控设备上，点状引线挤压标题或 hover 操作不可见**：`@container (max-width: 680px)` 自动隐藏点状引线，`@media (hover: none)` 改用行尾 `⋯` 菜单、状态与时间保持可见，键盘 `:focus-within` 同样露出行操作，`⌘K` 在输入框聚焦时不劫持用户已有快捷键（核验见 Task 7）。
- **`classic` 皮肤取不到新 token**：`--ink3`、`--hair`、`--cinnabar-soft`、`--cinnabar-ring`、`--kraft`、`--kraft-line`、`--rail-on`、`--row-hover` 在 `classic` 下必须有值（由宿主 token `color-mix` 推导），否则共享组件文字透明、边线消失（核验见 Task 3）。

---

## File Structure

- **Create:**
  - `src/ui-skin-shared.js` — 前后端共用双皮肤常量（`UI_SKINS`、`DEFAULT_UI_SKIN`）与 `normalizeUiSkin` 纯函数。
  - `client/ui-skin.js` — 浏览器侧 `localStorage` 缓存读写与 `formatColophon` 纯函数。
  - `client/editorial-chrome.jsx` — 五大模块共用的刊头（`EditorialMasthead`）、提示栏（`ProofBar`）、五道工序微缩/标准圆印条（`ReadinessSeals`）与页脚落款（`EditorialColophon`）。
  - `test/ui-skin.test.js` — 双皮肤规范化、缓存容错、落款解析与设置持久化单测。
- **Modify:**
  - `src/settings.js` — 读写 `uiSkin`、记录 `brandAuthorCustom`。
  - `src/host.js` — `snapshotState` 下发 `uiSkin` 与 `colophonName`。
  - `src/article.js` — 新增 `articleExcerpt`、`cleanDisplayTitle`，`listMeta` 增加 `excerpt`。
  - `client/state.js` — 维护 `uiSkin` 与 `setUiSkin(skin)`。
  - `client/index.jsx` — `.ws-root` 同步 `data-ui-skin={uiSkin}`。
  - `client/settings-dialog-model.js` & `client/settings-dialog.jsx` — 设置弹窗接入 `uiSkin` 切换与脏状态检测。
  - `client/today-model.js` & `client/today.jsx` — `summarizeTodayProof` 聚合模型与可就地展开的校样栏。
  - `client/draft-home-model.js` — `resolveHeroPlan`、五点进度映射、标题展示清洗。
  - `client/app.jsx` — Phase 2 稿面目录页重构、Phase 3 `PaperModule` 外壳与微缩五印条（左侧栏不加皮肤按钮）。
  - `client/prep-page.jsx`、`client/prep-notes.jsx` — Phase 4 备稿页焕新。
  - `client/schedule.jsx`、`client/schedule-week.jsx`、`client/schedule-dock.jsx` — Phase 4 排期页焕新。
  - `client/insights.jsx`、`client/review-trend.jsx`、`client/review-articles.jsx`、`client/review-patterns.jsx` — Phase 4 复盘页焕新。
  - `client/skills-page.jsx` — Phase 4 技能页焕新。
  - `client/styles.css` — 双皮肤 token、宣纸/夜墨明暗主题与各期版式样式。

---

## Phase 1：全站双皮肤底座、落款数据源与切换开关

### Task 1: 双皮肤与动态落款模型 + 后端设置持久化

**Files:**
- Create: `src/ui-skin-shared.js`
- Create: `client/ui-skin.js`
- Modify: `src/settings.js:85-235`
- Modify: `src/host.js:1025-1055`
- Test: `test/ui-skin.test.js`

**Interfaces:**
- Produces:
  - `src/ui-skin-shared.js`: `UI_SKINS = ['editorial', 'classic']`, `DEFAULT_UI_SKIN = 'editorial'`, `normalizeUiSkin(value) -> 'editorial' | 'classic'`
  - `client/ui-skin.js`: `readCachedUiSkin(storage?) -> 'editorial' | 'classic'`, `writeCachedUiSkin(skin, storage?) -> void`, `formatColophon(name) -> string`
  - `src/settings.js`: `readSettings` 返回 `uiSkin` 与 `brandAuthorCustom: boolean`；`saveSettings` 支持合法 `uiSkin` 校验与保存
  - `src/host.js`: `snapshotState` 返回 `uiSkin` 与 `colophonName`

- [ ] **Step 1: Write the failing test in `test/ui-skin.test.js`**

```js
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DEFAULT_UI_SKIN, normalizeUiSkin } from '../src/ui-skin-shared.js'
import { formatColophon, readCachedUiSkin, writeCachedUiSkin } from '../client/ui-skin.js'
import { readSettings, saveSettings } from '../src/settings.js'

test('normalizeUiSkin 接受合法值并把非法值回落到 editorial', () => {
  assert.equal(DEFAULT_UI_SKIN, 'editorial')
  assert.equal(normalizeUiSkin('editorial'), 'editorial')
  assert.equal(normalizeUiSkin('classic'), 'classic')
  assert.equal(normalizeUiSkin('unknown'), 'editorial')
  assert.equal(normalizeUiSkin(null), 'editorial')
})

test('readCachedUiSkin 与 writeCachedUiSkin 在 storage 抛错时不崩溃', () => {
  const broken = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } }
  assert.equal(readCachedUiSkin(broken), 'editorial')
  assert.doesNotThrow(() => writeCachedUiSkin('classic', broken))
})

test('formatColophon 仅在传入有效名称时生成编辑部落款', () => {
  assert.equal(formatColophon('小钥'), '小钥 · 编辑部')
  assert.equal(formatColophon('  '), '')
  assert.equal(formatColophon(null), '')
})

test('readSettings 与 saveSettings 正确持久化 uiSkin 并区分默认与自定义 brand.author', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ws-skin-'))
  try {
    const initial = await readSettings(root)
    assert.equal(initial.uiSkin, 'editorial')
    assert.equal(initial.brandAuthorCustom, false)

    await saveSettings(root, { uiSkin: 'classic' })
    const afterSkin = await readSettings(root)
    assert.equal(afterSkin.uiSkin, 'classic')
    assert.equal(afterSkin.brandAuthorCustom, false)

    await saveSettings(root, { brand: { author: '小钥' } })
    const afterBrand = await readSettings(root)
    assert.equal(afterBrand.brandAuthorCustom, true)
    assert.equal(afterBrand.brand.author, '小钥')

    await assert.rejects(() => saveSettings(root, { uiSkin: 'neon' }), /不支持的界面风格/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/ui-skin.test.js`
Expected: FAIL with module not found (`src/ui-skin-shared.js`).

- [ ] **Step 3: Implement `src/ui-skin-shared.js`, `client/ui-skin.js`, and wire `src/settings.js` & `src/host.js`**

- `src/ui-skin-shared.js`: export `UI_SKINS = ['editorial', 'classic']`, `DEFAULT_UI_SKIN = 'editorial'`, `normalizeUiSkin(value)`.
- `client/ui-skin.js`: use storage key `'ws-ui-skin'`, wrap `getItem`/`setItem` in `try/catch`; `formatColophon(name)` returns trimmed `${name} · 编辑部` or `''`.
- `src/settings.js`: add `uiSkin: DEFAULT_UI_SKIN` to `DEFAULTS`; in `readSettings`, set `uiSkin: normalizeUiSkin(saved.uiSkin)` and `brandAuthorCustom: Boolean(brandField(saved.brand?.author, 32))`; in `saveSettings`, validate `body.uiSkin` against `UI_SKINS` (400 error `不支持的界面风格：${body.uiSkin}` when invalid) and persist `next.uiSkin`.
- `src/host.js:snapshotState`: include `uiSkin: settings.uiSkin` and `colophonName: settings.mp?.name?.trim() || (settings.brandAuthorCustom ? settings.brand.author : '')`.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test test/ui-skin.test.js test/host.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui-skin-shared.js client/ui-skin.js src/settings.js src/host.js test/ui-skin.test.js
git commit -m "feat: add dual ui skin and dynamic colophon settings foundation"
```

---

### Task 2: 前端状态、宿主挂载与设置弹窗皮肤切换入口

**Files:**
- Modify: `client/state.js:15,150-240`
- Modify: `client/index.jsx:10-18`
- Modify: `client/settings-dialog-model.js:55-155`
- Modify: `client/settings-dialog.jsx`
- Test: `test/settings-dialog.test.js`

**Interfaces:**
- Consumes: `normalizeUiSkin`, `readCachedUiSkin`, `writeCachedUiSkin` from Task 1.
- Produces:
  - `client/state.js`: `snap.uiSkin`, `setUiSkin(skin) -> Promise<void>`（即时切换 `uiSkin` + 写入缓存 + 静默保存 `settings`）
  - `.ws-root[data-ui-skin="editorial" | "classic"]` attribute on the DSH mount root.

- [ ] **Step 1: Add failing test in `test/settings-dialog.test.js`**

Add a test verifying `computeDirtyPages` marks `'brand'` dirty when `draft.uiSkin !== settings.uiSkin`, and `buildSettingsPatch` includes `uiSkin` when changed.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/settings-dialog.test.js`
Expected: FAIL because `uiSkin` is not handled in `computeDirtyPages` / `buildSettingsPatch`.

- [ ] **Step 3: Implement client state, host mounts, and SettingsDialog skin selector**

- `client/state.js`: initialize `snap.uiSkin = readCachedUiSkin()`; when `refresh()` receives `data.uiSkin`, sync `uiSkin` and `writeCachedUiSkin(data.uiSkin)`; export `setUiSkin(next)` that normalizes, updates `snap.uiSkin`, writes cache, and calls `saveSettings({ uiSkin })` quietly (showing toast only on error).
- `client/index.jsx`: subscribe to `useStudio(s => s.uiSkin)` and render `data-ui-skin={uiSkin}` on `<div className="ws-root ...">`.
- `client/settings-dialog-model.js` & `client/settings-dialog.jsx`: add `uiSkin` two-option segmented control (`刊物` / `简约`, helper text「随时可切回」) in the Brand/Appearance page (`brand` tab), syncing `setUiSkin` on save.
- Do **not** add a skin toggle to `Rail` (spec §5 Phase 1.2): the rail stays navigation + 速记 / 模型 / 设置 only.

- [ ] **Step 4: Run tests and builds**

Run: `node --test test/settings-dialog.test.js test/ui-skin.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/state.js client/index.jsx client/settings-dialog-model.js client/settings-dialog.jsx test/settings-dialog.test.js
git commit -m "feat: wire uiSkin toggle into settings dialog on DSH host"
```

---

### Task 3: 双皮肤 CSS Token 体系与公共刊物组件（`EditorialChrome`）

**Files:**
- Create: `client/editorial-chrome.jsx`
- Modify: `client/styles.css:1-130`
- Test: `test/ui-skin.test.js`

**Interfaces:**
- Consumes: `formatColophon` from `client/ui-skin.js`.
- Produces:
  - `client/editorial-chrome.jsx`:
    - `EditorialMasthead({ title, meta, actions, drag })`
    - `ProofBar({ label, items, action, expanded, children })`
    - `ReadinessSeals({ steps, size = 'md', onSelect })`
    - `EditorialColophon({ name })`
  - `client/styles.css`: `.ws-root[data-ui-skin="editorial"]` light & dark token overrides, SVG paper grain texture, warm rail highlight, `.ws-ed-*` shared chrome classes, and `.ws-root[data-ui-skin="classic"]` neutral fallback rules.

- [ ] **Step 1: Add component contract test to `test/ui-skin.test.js`**

Add a pure test asserting `client/editorial-chrome.jsx` exports `EditorialMasthead`, `ProofBar`, `ReadinessSeals`, `EditorialColophon` and verifying `formatColophon` integration. Add a CSS contract test that reads `client/styles.css` and asserts every new token (`--ink3`, `--hair`, `--cinnabar-soft`, `--cinnabar-ring`, `--kraft`, `--kraft-line`, `--rail-on`, `--row-hover`) is declared for `editorial` light, `editorial` dark, and `classic`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/ui-skin.test.js`
Expected: FAIL (`client/editorial-chrome.jsx` not found).

- [ ] **Step 3: Implement `client/editorial-chrome.jsx` and dual-skin tokens in `client/styles.css`**

- Define exact spec tokens in `client/styles.css`:
  - Editorial Light: `--bg:#F4F1EA`, `--panel:#F4F1EA`, `--card:#FBF9F4`, `--ink:#1B1A17`, `--ink2:#5D584F`, `--ink3:#716B60`, `--line:#DED7C8`, `--hair:#E9E3D7`, `--dh-terracotta:#A84B2C`, `--cinnabar-soft:#F1E3DA`, `--cinnabar-ring:rgba(168,75,44,.08)`, `--kraft:#EAE0CE`, `--kraft-line:#D8C9B2`, `--ok:#2D6A4F`, `--bad:#A84B2C`, `--accent:#A84B2C`, `--hover:rgba(27,26,23,.04)`, `--rail-on:rgba(27,26,23,.065)`, `--row-hover:rgba(27,26,23,.025)`, `--paper:#FBF9F4` + subtle fractalNoise SVG paper grain.
  - Focus ring for editorial: `.ws-root[data-ui-skin="editorial"] :focus-visible { outline-color: var(--ink) }` (cinnabar rings read as errors).
  - Editorial Dark (`body[data-ds-dark-theme] .ws-root[data-ui-skin="editorial"]`): `--bg:#171512`, `--panel:#171512`, `--card:#201D19`, `--ink:#EDE8DE`, `--ink2:#B3ACA0`, `--ink3:#8E877B`, `--line:#342F28`, `--hair:#28241E`, `--dh-terracotta:#E27D59`, `--cinnabar-soft:rgba(226,125,89,.15)`, `--cinnabar-ring:rgba(226,125,89,.12)`, `--kraft:#2B241C`, `--kraft-line:#4A3E30`, `--ok:#75C49B`, `--bad:#E27D59`, `--accent:#E27D59`, `--hover:rgba(237,232,222,.05)`, `--rail-on:rgba(237,232,222,.09)`, `--row-hover:rgba(237,232,222,.035)`, `--paper:#F6F2E8`.
  - Classic (`[data-ui-skin="classic"]`): keeps existing `--dsw-alias-*` defaults, removes paper grain & dotted leaders (leaders become a solid `--line` hairline, not nothing, so the timestamp column still reads as one ruled column), and **defines the new tokens from host tokens**: `--ink3: color-mix(in srgb, var(--ink2) 78%, var(--bg))`, `--hair: color-mix(in srgb, var(--line) 60%, var(--bg))`, `--cinnabar-soft: var(--accent-soft)`, `--cinnabar-ring: color-mix(in srgb, var(--accent) 10%, transparent)`, `--kraft: var(--panel)`, `--kraft-line: var(--line)`, `--rail-on: var(--hover)`, `--row-hover: color-mix(in srgb, var(--hover) 50%, transparent)`. Verify `--ink3` still ≥ 4.5:1 on the host's light and dark backgrounds.
- Implement `EditorialMasthead`, `ProofBar`, `ReadinessSeals`, `EditorialColophon` cleanly with semantic ARIA roles and keyboard focus states.

- [ ] **Step 4: Run full Phase 1 verification**

Run: `npm test && npm run build`
Expected: All tests pass and the bundle builds with exit code 0.

- [ ] **Step 5: Commit**

```bash
git add client/editorial-chrome.jsx client/styles.css test/ui-skin.test.js
git commit -m "feat: establish editorial/classic CSS token system and shared editorial chrome"
```

---

## Phase 2：稿面首页「刊物目录页」重构

### Task 4: 后端真实导语摘取与标题转义清洗

**Files:**
- Modify: `src/article.js:315-340`
- Test: `test/draft-home-model.test.js`

**Interfaces:**
- Produces:
  - `src/article.js`: `cleanDisplayTitle(title) -> string`, `articleExcerpt(article, maxLen = 96) -> string`, `listMeta(article, opts)` adds `excerpt: string`.

- [ ] **Step 1: Write failing tests in `test/draft-home-model.test.js`**

```js
import { articleExcerpt, cleanDisplayTitle, listMeta } from '../src/article.js'

test('cleanDisplayTitle 清理标题里裸露的 Markdown 转义反斜杠', () => {
  assert.equal(cleanDisplayTitle('写了一堆 CLAUDE\\.md 还是拦不住 Agent'), '写了一堆 CLAUDE.md 还是拦不住 Agent')
  assert.equal(cleanDisplayTitle('A\\_B 与 \\[测试\\]'), 'A_B 与 [测试]')
})

test('articleExcerpt 优先取 summary，其次取首段可读正文并截断', () => {
  assert.equal(articleExcerpt({ summary: '自定义摘要', blocks: [{ text: '正文' }] }), '自定义摘要')
  assert.equal(articleExcerpt({
    summary: '',
    blocks: [{ text: '## 小标题' }, { text: '```js\ncode\n```' }, { text: '第一段真正可读的正文内容。' }],
  }), '第一段真正可读的正文内容。')
  assert.equal(articleExcerpt({ summary: '', blocks: [] }), '')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/draft-home-model.test.js`
Expected: FAIL (`cleanDisplayTitle` / `articleExcerpt` not exported).

- [ ] **Step 3: Implement `cleanDisplayTitle`, `articleExcerpt`, and include `excerpt` in `listMeta` in `src/article.js`**

Skip headings (`blockKind(b.text)` starting with `h`), code fences (`pre`), media/image-only blocks, and empty blocks when falling back to first paragraph; strip markdown inline syntax with `plainOf` and truncate cleanly with `…` when exceeding `maxLen`.

- [ ] **Step 4: Run tests**

Run: `node --test test/draft-home-model.test.js test/host.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/article.js test/draft-home-model.test.js
git commit -m "feat: add articleExcerpt and cleanDisplayTitle for draft home"
```

---

### Task 5: 「今日校样」聚合模型（归拢重复副本、分组展开）

**Files:**
- Modify: `client/today-model.js`
- Test: `test/today-model.test.js`

**Interfaces:**
- Consumes: `draftFamilyKey` from `client/draft-home-model.js`, `buildToday` in `client/today-model.js`.
- Produces:
  - `client/today-model.js`: `summarizeTodayProof({ articles, placeholders, insights, now }) -> { total: number, buckets: Array<{ id: string, tone: 'warn' | 'calm', count: number, text: string }>, groups: Array<{ id: string, label: string, items: Array<object> }> }`

- [ ] **Step 1: Write failing tests in `test/today-model.test.js`**

Test cases:
1. 3 overdue copies sharing the same `draftFamilyKey` collapse into 1 grouped entry (`copyCount: 2`) instead of repeating verbatim; `buckets` aggregates into at most 3 concise counters (`{ id: 'overdue', tone: 'warn', count: ..., text: '篇过了发出时间，等你确认' }`, `{ id: 'review', ... }`, `{ id: 'bag-due', ... }`).
2. When no actionable items exist, returns `{ total: 0, buckets: [], groups: [] }`.
3. Existing `buildToday` tests remain 100% untouched and passing.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/today-model.test.js`
Expected: FAIL (`summarizeTodayProof` not exported).

- [ ] **Step 3: Implement `summarizeTodayProof` in `client/today-model.js`**

Reuse the exact item collection logic of `buildToday` (without truncating to 6 before aggregating), collapse same-family overdue items by `draftFamilyKey`, bucket by priority order (`overdue` → `today` → `review` → `bag-due` → `ready` → `needs-data` → `experiment`), emit top 3 non-empty summary `buckets` and full `groups` for the expandable drawer.

- [ ] **Step 4: Run tests**

Run: `node --test test/today-model.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/today-model.js test/today-model.test.js
git commit -m "feat: add aggregated summarizeTodayProof model with duplicate collapsing"
```

---

### Task 6: 案头主稿五印工序与目录进度点纯模型

**Files:**
- Modify: `client/draft-home-model.js`
- Test: `test/draft-home-model.test.js`

**Interfaces:**
- Produces:
  - `client/draft-home-model.js`:
    - `READINESS_GLYPHS = { body: '文', title: '题', quality: '检', cover: '封', banner: '幅' }`
    - `resolveHeroPlan(draft) -> { steps: Array<{ id, glyph, label, state: 'done'|'next'|'pending', target }>, doneCount, totalCount, primary: { label, target }, secondary: { label, target }, note: string }`
    - `draftDotStates(draft) -> Array<'done' | 'next' | 'pending'>` (length 5)

- [ ] **Step 1: Write failing tests in `test/draft-home-model.test.js`**

Cover:
1. Draft with `body`/`title` done and `quality`/`cover`/`banner` pending → `steps[2]` (`检`) is `'next'`, `primary.label === '去做质检 →'`, `primary.target` opens `paper` with `sideTab: 'quality'`, `note === '还差 3 道工序就能排期'`.
2. Draft with 5/5 done and unscheduled → `primary.label === '去排期发车 →'`, `primary.target.type === 'schedule'`, `note === '五道工序齐备，随时可发'`.
3. Draft with 5/5 done and already scheduled → `primary.label === '预览成稿 →'`, `primary.target.view === 'layout'`.
4. `draftDotStates` reflects exact 5-step states (`done`, first pending as `next`, rest `pending`). Rendering: `next` is an ink hollow ring, never cinnabar; blocking state lives in the status column.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/draft-home-model.test.js`
Expected: FAIL (`resolveHeroPlan` not exported).

- [ ] **Step 3: Implement `resolveHeroPlan` and `draftDotStates` in `client/draft-home-model.js`**

Map every step ID to its concrete jump target (`body` → paper, `title` → paper + sideTab `article`, `quality` → paper + sideTab `quality`, `cover` → paper + sideTab `images`, `banner` → layout).

- [ ] **Step 4: Run tests**

Run: `node --test test/draft-home-model.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/draft-home-model.js test/draft-home-model.test.js
git commit -m "feat: add resolveHeroPlan and 5-dot readiness model for draft home"
```

---

### Task 7: 稿面首页「刊物目录页」UI 落地（`TodayStrip` + `DraftHome` + CSS）

**Files:**
- Modify: `client/today.jsx`
- Modify: `client/app.jsx:3235-3525` (`DraftHome`)
- Modify: `client/styles.css:695-835`
- Test: `test/draft-home-delete-ui.test.js`, `test/draft-home-model.test.js`, `test/today-model.test.js`

**Interfaces:**
- Consumes: `EditorialMasthead`, `ProofBar`, `ReadinessSeals`, `EditorialColophon` (Task 3), `cleanDisplayTitle` (Task 4), `summarizeTodayProof` (Task 5), `resolveHeroPlan`, `draftDotStates` (Task 6), `coverUrl` from `client/schedule-shared.jsx`.

- [ ] **Step 1: Upgrade `TodayStrip` in `client/today.jsx`**

Render `ProofBar` with label「今日校样」, clickable aggregated buckets, and「逐条处理 N 项」toggle that expands grouped items inline below the hairline; hide completely when `total === 0`.

- [ ] **Step 2: Upgrade `DraftHome` in `client/app.jsx`**

- Render `EditorialMasthead` with `⌘K` / `Ctrl+K` global shortcut to focus search input (`Esc` clears & blurs; ignore when focus is inside another input/textarea/contentEditable). The `kbd` hint reads `⌘K` on macOS and `Ctrl K` elsewhere (reuse the `isMac` check already in `Rail`).
- Render Hero proof section (featured draft = existing `buildDraftHome().featured`): `案头` seal + updated timestamp, Songti title (`cleanDisplayTitle`, `text-wrap: balance; word-break: keep-all; overflow-wrap: anywhere`, no hard line breaks), real `excerpt` (omit cleanly when empty), word count / read time / last view meta, clickable `ReadinessSeals` (`文 题 检 封 幅`), next-step aligned primary button + secondary button + remaining-steps note.
- Render right-side cover preview frame: when `featured.coverId` exists and hasn't errored, display `2.35:1` real cover image inside corner crop marks + `1:1` cropped preview box (`object-fit: cover`); otherwise render diagonal hatch「封面待定」frame +「生成封面」direct button + `1:1` note.
- Render TOC ledger for `进行中` / `已发布` / `已归档`: 5-dot indicator, clean title + `案头` seal / `另 N 份副本` toggle + `.ws-toc-lead` dotted leader + aligned status & tabular timestamp. Status precedence: `过点，待确认` > `标红 N 段` > `已就绪` > word count / `在写`. `已排期` sorts upcoming first, then overdue newest-first, with a one-line count summary beside the group title. Hover **or `:focus-within`** fades status/time in-place to reveal `创建副本 / 归档 / 删除` without layout shift; under `@media (hover: none)` keep status/time visible and expose actions via a trailing `⋯` menu.
- Render `<EditorialColophon name={data.colophonName} />` at bottom.

- [ ] **Step 3: Style Phase 2 in `client/styles.css`**

Match [docs/mockups/draft-home-toc/index.html](../../mockups/draft-home-toc/index.html) for `[data-ui-skin="editorial"]` (light & dark) and clean neutral styling for `[data-ui-skin="classic"]`; hide dotted leaders under `@container home-shelf (max-width: 680px)`; keep row actions visible under `@media (hover: none)`.

- [ ] **Step 4: Run full Phase 2 verification**

Run: `npm test && npm run build`
Expected: All existing & new tests pass, zero build errors.

- [ ] **Step 5: Commit**

```bash
git add client/today.jsx client/app.jsx client/styles.css
git commit -m "feat: redesign draft home as editorial table-of-contents with dual skin support"
```

---

## Phase 3：正文稿纸页（`PaperModule`）外壳与夜墨暗宣升级

### Task 8: `PaperModule` 右栏嵌入微缩五印条与顶栏/三栏语义对齐

**Files:**
- Modify: `client/app.jsx:2179-2215` (`SidePane`), `client/app.jsx:3135-3212` (`PaperModule`)
- Test: `test/paper-model.test.js`

**Interfaces:**
- Consumes: `ReadinessSeals` (Task 3), `resolveHeroPlan` (Task 6).
- Produces: Clickable mini 5-seal readiness bar (`size="sm"`) at the top of `SidePane` dispatching directly to `article` / `images` / `quality` tabs or `layout` view.

- [ ] **Step 1: Add pure mapping test in `test/paper-model.test.js` (if helper added) or verify `resolveHeroPlan` covers in-editor `article` shape**

Confirm `data.current` matches or derives the same `readiness` object from `data.articles.find(a => a.id === article.id)` so `ReadinessSeals` always reflects live readiness.

- [ ] **Step 2: Wire `ReadinessSeals` into `SidePane` and refine `PaperModule` topbar markup in `client/app.jsx`**

Pass current draft's readiness into `SidePane`, render `<ReadinessSeals steps={plan.steps} size="sm" onSelect={handleStep} />` directly under the `文章 / 配图 / 质检` tabs. Keep all existing topbar controls, search bar, undo, outline, and chat collapse behavior intact.

- [ ] **Step 3: Run tests**

Run: `node --test test/paper-model.test.js test/paper-editing.test.js`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add client/app.jsx test/paper-model.test.js
git commit -m "feat: add interactive mini readiness seals to paper side pane"
```

---

### Task 9: 正文稿纸页宣纸浅色 / 夜墨暗宣 / 简约三态样式定型

**Files:**
- Modify: `client/styles.css:112-270` (`ws-top`, `ws-chat`, `ws-sheet`, `ws-side`, margin annotations)

- [ ] **Step 1: Refine editor shell CSS for `editorial` (light & dark) and `classic`**

Match [docs/mockups/draft-home-toc/editor.html](../../mockups/draft-home-toc/editor.html):
- Topbar: warm hairline divider and soft cinnabar status pill (`标红 N 段`). The reviewed topbar uses the original rounded segmented control for `稿面 / 排版预览 / 一稿多发`, with a sliding selection and fine separators. This supersedes the topbar tabs in the static mockup.
- Chat pane: warm bubbles, crisp receipt card (`--sheet` + `--line`), clean circular send button (`flex: none`).
- Center sheet: light `#FBF9F4` in light mode and warm cream `#F6F2E8` in dark mode (`body[data-ds-dark-theme]`) with zero inter-paragraph drop-shadow seams, cinnabar left bar + soft blush tint for flagged paragraphs, crisp right-margin proofreader annotation cards. Annotation cards float in the margin and must **not** stretch their paragraph's height (collisions push later cards down); heading blocks carry only the 朱雀 paragraph number, no second section number, baseline-aligned with the heading.
- Side pane: cinnabar underline tabs, compact 5-seal bar, crisp flag list & preflight rows.

- [ ] **Step 2: Run full Phase 3 verification**

Run: `npm test && npm run build`
Expected: All tests pass and the bundle compiles cleanly.

- [ ] **Step 3: Commit**

```bash
git add client/styles.css
git commit -m "style: apply editorial and night-ink styling to paper editor workspace"
```

---

## Phase 4：备稿 / 排期 / 复盘 / 技能 四大模块逐一焕新

### Task 10: 备稿页（`PrepView`）——牛皮纸选题袋、朱砂圆戳与活字散纸条

**Files:**
- Modify: `client/prep-page.jsx`
- Modify: `client/prep-notes.jsx`
- Modify: `client/styles.css` (`.ws-prep-*` section)
- Test: `test/prep-model.test.js`, `test/prep-host.test.js`

**Interfaces:**
- Consumes: `EditorialMasthead`, `ProofBar` (`label="备稿提示"`), `EditorialColophon`.

- [ ] **Step 1: Update `client/prep-page.jsx` and `client/prep-notes.jsx`**

- Replace top header with `EditorialMasthead` + `ProofBar` (`label="备稿提示"`, surfacing urgent sponsored brief / bags due in 3 days / unfiled notes count). Search uses the same `⌘K` / `Ctrl K` shortcut as the draft home (no separate `/`).
- Style quick-capture bar with soft `--line` bottom rule (darkens on `:focus-within`), no fake static cursor.
- Add folder ear-tab (`data-tab="合作"` / `"自选"`) on topic bags; apply `--kraft` warm kraft tint with `--kraft-line` border (no hard-coded hex, so dark mode works) on sponsored bags and cinnabar circular stamp (`今日交`) on bags due today/overdue.
- Add single-character serif type badges (`链 / 文 / 图`) on free notes in `prep-notes.jsx`; render `<EditorialColophon name={data.colophonName} />`.

- [ ] **Step 2: Style `.ws-prep-*` in `client/styles.css` for both `editorial` (light/dark) and `classic`**

Match [docs/mockups/draft-home-toc/prep.html](../../mockups/draft-home-toc/prep.html).

- [ ] **Step 3: Run tests and builds**

Run: `node --test test/prep-model.test.js test/prep-host.test.js test/prep.test.js && npm run build`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add client/prep-page.jsx client/prep-notes.jsx client/styles.css
git commit -m "feat: redesign prep desk with kraft topic bags and editorial proof bar"
```

---

### Task 11: 排期页（`ScheduleView`）——发版倒计时、七天活页周历与集中过点区

**Files:**
- Modify: `client/schedule.jsx`
- Modify: `client/schedule-week.jsx`
- Modify: `client/schedule-dock.jsx`
- Modify: `client/styles.css` (`.ws-sched-*` section)
- Test: `test/schedule-week-model.test.js`, `test/schedule.test.js`

**Interfaces:**
- Consumes: `EditorialMasthead`, `ProofBar` (`label="发版提醒"`), `EditorialColophon`, `draftDotStates`.

- [ ] **Step 1: Update `client/schedule.jsx`, `client/schedule-week.jsx`, and `client/schedule-dock.jsx`**

- Replace header with `EditorialMasthead` + `ProofBar` (`label="发版提醒"`).
- Add「下一篇」editorial spotlight with large Songti countdown (`HH 时 MM 分 · 距离推送`) when an upcoming scheduled draft exists.
- Refine 7-day sheet grid: past overdue entries show compact cinnabar dot + time + title (no repeated「过点，待确认」spam inside calendar cells); published entries keep readable `--ink2` contrast; today's white sheet column closes cleanly at the bottom border; empty slots stretch evenly with diagonal「空版 + 排一篇」hatch.
- Keep centralized「过点待确认」action rows (show 3, fold the rest behind「其余 N 篇 · 展开」) and two-column 5-dot「待排」dock + `<EditorialColophon />`. Today's ready entry uses `--ok` with a ✓, not a black dot.

- [ ] **Step 2: Style `.ws-sched-*` in `client/styles.css` for `editorial` (light/dark) and `classic`**

Match [docs/mockups/draft-home-toc/schedule.html](../../mockups/draft-home-toc/schedule.html).

- [ ] **Step 3: Run tests and builds**

Run: `node --test test/schedule-week-model.test.js test/schedule.test.js && npm run build`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add client/schedule.jsx client/schedule-week.jsx client/schedule-dock.jsx client/styles.css
git commit -m "feat: redesign schedule view with countdown and clean editorial week calendar"
```

---

### Task 12: 复盘页（`InsightsView`）——年报指标栏、独立 Y 轴折线图与目录成绩表

**Files:**
- Modify: `client/insights.jsx`
- Modify: `client/review-trend.jsx`
- Modify: `client/review-articles.jsx`
- Modify: `client/review-patterns.jsx`
- Modify: `client/styles.css` (`.ws-review-*` / `.ws-ins-*` sections)
- Test: `test/review-model.test.js`, `test/insights.test.js`

**Interfaces:**
- Consumes: `EditorialMasthead`, `ProofBar` (`label="本期提要"`), `EditorialColophon`.

- [ ] **Step 1: Update `client/insights.jsx` and review subcomponents**

- Replace header with `EditorialMasthead` + `ProofBar` (`label="本期提要"`).
- Style 6-metric frameless Songti strip separated by hairlines.
- In `client/review-trend.jsx`: reserve dedicated `46px` left Y-axis gutter so tick labels (`8,000 / 4,000 / 0`) never collide with the SVG polyline; use CSS variables for stroke/fill/cinnabar publish ticks so dark mode works natively.
- In `client/review-articles.jsx`: add `.ws-toc-lead` dotted leaders between article title and readership column.
- In `client/review-patterns.jsx`: downgrade rule-card confirmation buttons from solid black pills to hairline `.ws-btn` buttons.
- Append `<EditorialColophon name={data.colophonName} />`.

- [ ] **Step 2: Style `.ws-review-*` in `client/styles.css` for `editorial` (light/dark) and `classic`**

Match [docs/mockups/draft-home-toc/insights.html](../../mockups/draft-home-toc/insights.html).

- [ ] **Step 3: Run tests and builds**

Run: `node --test test/review-model.test.js test/insights.test.js test/insights-context-model.test.js && npm run build`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add client/insights.jsx client/review-trend.jsx client/review-articles.jsx client/review-patterns.jsx client/styles.css
git commit -m "feat: redesign insights view with annual-report typography and clean trend axes"
```

---

### Task 13: 技能页（`SkillsView`）——风格标本与十枚活字方印 + 全站终验

**Files:**
- Modify: `client/skills-page.jsx`
- Modify: `client/styles.css` (`.ws-sk-*` section)
- Test: `test/skills-model.test.js`

**Interfaces:**
- Consumes: `EditorialMasthead`, `EditorialColophon`.

- [ ] **Step 1: Update `client/skills-page.jsx`**

- Use `EditorialMasthead` and remove redundant two-line summary headline so「你的风格」starts cleanly below the masthead rule.
- Render「口吻」with cinnabar left rule + writing sample quote + rhythm metrics;「封面」swatches side by side;「插图」row with unified hairline buttons (`.btn.line.sm` / `.ulink`).
- Render built-in skills as two-column grid with single-character serif square seals (`写 题 去 朱 幅 封 图 卡 串 书`), highlighting user-overridden skills in cinnabar.
- Append `<EditorialColophon name={data.colophonName} />`.

- [ ] **Step 2: Style `.ws-sk-*` in `client/styles.css` for `editorial` (light/dark) and `classic`**

Match [docs/mockups/draft-home-toc/skills.html](../../mockups/draft-home-toc/skills.html).

- [ ] **Step 3: Run full end-to-end verification suite**

Run: `npm test && npm run build && npm run check:package`
Expected: Every test file passes, the DSH bundle succeeds, and package check exits 0.

- [ ] **Step 4: Commit**

```bash
git add client/skills-page.jsx client/styles.css
git commit -m "feat: redesign skills page with style specimens and movable-type seals"
```

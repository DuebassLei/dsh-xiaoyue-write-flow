# 小红书生成后编辑器重设计 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the chrome of the 小红书 post-generation editor (default view, top bar, menus, bottom controls, right panel) around the user's flow — look at large cards, redo a page, change palette, change style, edit text and size — without removing any capability, and add four colour palettes.

**Architecture:** The canvas engine (pan/zoom, Shadow DOM artboards, element selection, image drag) is untouched. All UI work is in `XhsPanel` in `client/derive.jsx` plus `client/styles.css`. One new pure module `client/xhs-editor-model.js` holds the grid-fit maths so `node --test` can call it. Palette data lives in `client/xhs-card-html.js` with the server allow-list in `src/derive-shared.js`. Copy and structure are pinned by source-reading tests in a new `test/xhs-editor.test.js`, same style as `test/derive-shell.test.js`.

**Tech Stack:** React 18, esbuild, plain CSS with design tokens, node:test.

**Spec:** `docs/superpowers/specs/2026-12-03-xhs-editor-design.md`

## Global Constraints

- Work in `/Users/mac-thailand/linqxx/.worktrees/xhs-editor-redesign`, branch `feat/xhs-editor-redesign`. Never run `git stash` in any form.
- Every task ends with `npm test` green, then `npm run build`, and commits `dist/client.js` together with the source change.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Do not change: canvas pan/zoom/wheel engine, `XhsArtboardShadow`, element selection and selection box, image drag in slots, lightbox internals, `XhsImageCropModal` internals, planning skeleton layout, compare-view internals, generation / redesign / save logic, server endpoints, draft data shape.
- `renderPromptBar` itself is not changed (the pre-generation empty card also uses it). Refs `promptPopoverRef` and `promptTriggerRef` keep their names (`test/motion.test.js:36`).
- New styles use only existing tokens (`--ink`, `--ink2`, `--line`, `--card`, `--panel`, `--bad`, `--hover`, `--bg`). Hex values appear only inside palette swatches, which render each preset's own colours. Dark theme must follow automatically.
- One black primary button on screen: 「导出」 normally, 「保存修改」 when `dirty`. Everything else is outline or text.
- Icons are inline stroke SVG (`stroke-width="1.8"`, round caps, `aria-hidden="true"`). No emoji or glyph icons (✨ ⚠ ✓ ✂️ 🗑 ↖ ✋ ⊡ 🖼) anywhere in the post-generation editor.
- All visible copy in plain Chinese; no English property names or bracketed English like `(Layers)` / `(Live Knobs)`.
- Menus and popovers: card background, 1px `--line`, radius 12px, soft shadow, `usePresence` enter/exit, close on outside click and Esc.
- Palette `id`s never change; only `label`s change. Old ids (`claude`, `editorial`, `tech`, `emerald`, `bold`, `theme`) and `LEGACY_PRESET_MAP` keep working.

## Review Focus

1. **A single run.** With only one 套, the version menu hides 「加入对比」 and 「上下并排对比」, and 「删除这一套」 calls `onDelete('xhs', { dirty, record })` directly (no run-delete dialog). Pinned in Task 3.
2. **Generation in progress.** While `xhsJob` or `pending === 'derive/xhs'`, 「换个风格」 is disabled and shows 「正在设计…」 or `精绘 x/y…`; the version menu's 「再做一套」 and 「删除这一套」 are disabled via `busy`. Pinned in Task 3.
3. **Archived article.** Every mutating control (save, delete, 再做一套, 换个风格 primary, palette swatches, redo page) stays disabled when `archived`, as today. Pinned in Task 3 and Task 5 by asserting `archived` still appears in the disabled props of those buttons.
4. **Slot selected but card has no image yet.** The image block still shows thumbnails and the upload tile; 「剪裁」 and 「移除图片」 are disabled until `selectedCard.imageUrl` exists. Pinned in Task 5.
5. **Esc order.** Esc closes an open menu/popover first, then the right panel; it never closes the panel while the crop dialog or a confirm dialog is open, and never fires during IME composition (`isComposing` / keyCode 229 guard kept). Pinned in Task 5.

---

### Task 1: Palettes (rename, four new, server allow-list)

**Files:**
- Modify: `client/xhs-card-html.js` — `XHS_STYLE_PRESETS` (~line 16–113)
- Modify: `src/derive-shared.js:6`
- Modify: `src/cli.js:264` (help text id list)
- Modify: `test/derive-shared.test.js:467`, `test/xhs-card-html.test.js:148`
- Create: `test/xhs-editor.test.js`

**Interfaces:**
- Produces: client `XHS_STYLE_PRESETS` with 10 entries in order `claude, editorial, tech, emerald, bold, ink, cream, rose, matcha, theme`, each with the same 14 keys as today (`id, label, desc, accent, accentSoft, accentLine, bg, cardBg, mutedBg, darkBg, ink, ink2, ink3, line`). Task 4 reads `label`, `accent`, `darkBg`, `accentSoft` for swatches.

- [ ] **Step 1: Write the failing tests** in `test/xhs-editor.test.js`

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { XHS_STYLE_PRESETS as CLIENT } from '../client/xhs-card-html.js'
import { XHS_STYLE_PRESETS as SERVER } from '../src/derive-shared.js'

const IDS = ['claude', 'editorial', 'tech', 'emerald', 'bold', 'ink', 'cream', 'rose', 'matcha', 'theme']

function lum(hex) {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

test('配色共 10 套，客户端与服务端同序', () => {
  assert.deepEqual(CLIENT.map(p => p.id), IDS)
  assert.deepEqual(SERVER, IDS)
})

test('配色显示名为白话', () => {
  const names = Object.fromEntries(CLIENT.map(p => [p.id, p.label]))
  assert.deepEqual(names, {
    claude: '紫调', editorial: '暖砂', tech: '冷白蓝', emerald: '青绿', bold: '洋红',
    ink: '墨白', cream: '奶油黄', rose: '雾粉', matcha: '抹茶', theme: '跟排版一致',
  })
})

test('新配色对比度达标', () => {
  for (const id of ['ink', 'cream', 'rose', 'matcha']) {
    const p = CLIENT.find(x => x.id === id)
    assert.ok(ratio(p.accent, p.accentSoft) >= 4.5, `${id} accent/accentSoft`)
    assert.ok(ratio(p.accent, p.bg) >= 4.5, `${id} accent/bg`)
    assert.ok(ratio(p.ink2, p.bg) >= 7, `${id} ink2/bg`)
    assert.equal(Object.keys(p).length, 14, `${id} keys`)
  }
})
```

- [ ] **Step 2: Run** `node --test test/xhs-editor.test.js` — Expected: FAIL (10 ids vs 6, labels differ).

- [ ] **Step 3: Implement.** In `client/xhs-card-html.js` change the six labels per spec §7 table and insert the four presets (values and `desc` verbatim from spec §7, 墨白 `ink2` is `#53534D`) before `theme`. Add `'ink', 'cream', 'rose', 'matcha'` before `'theme'` in `src/derive-shared.js:6`. Update the id list in `src/cli.js:264` help text. Update the two hard-coded id lists in existing tests to the new 10-id order.

- [ ] **Step 4: Run** `npm test` — Expected: all pass.

- [ ] **Step 5: Build and commit**

```bash
npm run build
git add client/xhs-card-html.js src/derive-shared.js src/cli.js test/ dist/client.js
git commit -m "feat(xhs): plain palette names and four new palettes"
```

---

### Task 2: Large-card grid by default

**Files:**
- Create: `client/xhs-editor-model.js`
- Modify: `client/derive.jsx` — `stageMode` state (~1066), resets to `'row'` (~1211, 1726, 1984, 1990), `visibleIndexes`/`gridCols` (~1857–1858), `fitCanvas` grid and focus branches (~1915–1950), card unit / head / actions (~3040–3110)
- Modify: `client/styles.css` — `.ws-cd-artboard-stage.is-grid` (~1778), card head/actions rules
- Test: `test/xhs-editor.test.js`

**Interfaces:**
- Produces: `export function fitGrid({ width, count })` → `{ cols: number, zoom: number, totalWidth: number }` in `client/xhs-editor-model.js`. `width` is usable width after side padding. Constants: max 3 columns, column gap 28, zoom clamped to `[0.14, 0.5]` and rounded to 2 decimals, `totalWidth = cols * Math.round(1080 * zoom) + (cols - 1) * 28`. `count < 1` behaves as 1.
- Produces: `stageMode` values are only `'row' | 'grid' | 'compare'` (no `'focus'`).

- [ ] **Step 1: Write the failing tests**

```js
import { fitGrid } from '../client/xhs-editor-model.js'
import { readFile } from 'node:fs/promises'
const jsx = () => readFile(new URL('../client/derive.jsx', import.meta.url), 'utf8')

test('fitGrid 按宽度铺满，最多 3 列', () => {
  assert.deepEqual(fitGrid({ width: 1000, count: 8 }), { cols: 3, zoom: 0.29, totalWidth: 995 })
  assert.equal(fitGrid({ width: 1000, count: 1 }).cols, 1)
  assert.equal(fitGrid({ width: 1000, count: 2 }).cols, 2)
  assert.equal(fitGrid({ width: 1000, count: 0 }).cols, 1)
  assert.equal(fitGrid({ width: 200, count: 3 }).zoom, 0.14)
  assert.equal(fitGrid({ width: 5000, count: 1 }).zoom, 0.5)
})

test('默认网格，单页视图已删除', async () => {
  const s = await jsx()
  assert.ok(s.includes("const [stageMode, setStageMode] = React.useState('grid')"))
  assert.ok(!s.includes("'focus'"))
  assert.ok(!s.includes("setStageMode('row')"))
  assert.ok(!s.includes('编辑此页属性'))
  assert.ok(s.includes("from './xhs-editor-model.js'"))
})

test('卡片悬停操作为白话加线条图标', async () => {
  const s = await jsx()
  const i = s.indexOf('className="ws-cd-card-actions"')
  const actions = s.slice(i, i + 2500)
  assert.ok(actions.includes('重做这页'))
  assert.ok(actions.includes('放大第'))
  assert.ok(actions.includes('下载第'))
  assert.match(actions, /<svg/)
})
```

- [ ] **Step 2: Run** `node --test test/xhs-editor.test.js` — Expected: FAIL (module missing).

- [ ] **Step 3: Implement `fitGrid`** in `client/xhs-editor-model.js` per the Interfaces block.

- [ ] **Step 4: Rewire the canvas in `derive.jsx`.**
  - `stageMode` default `'grid'`; the four resets listed above set `'grid'` (the planning skeleton keeps rendering `is-row` as it does today, independent of `stageMode`).
  - Delete the `'focus'` mode: its chip, its `fitCanvas` branch, its `visibleIndexes` case. Card-head double-click calls `openLightbox(index, activeRunId)`.
  - `fitCanvas` grid branch: `const { cols, zoom, totalWidth } = fitGrid({ width: availW, count: totalCount })`; x centred as today; y = `padTop` (top-aligned, no vertical fit). `gridCols` uses the same `cols`.
  - Refit on canvas width change while `stageMode === 'grid'` (a `ResizeObserver` on `canvasRef`, animated), then pan vertically so the selected card's unit is fully inside the canvas.
  - Grid stage CSS: `column-gap: 28px; row-gap: 24px`.
  - Card head: page number bold (`01`), then `card.heading || CARD_KIND_LABELS[card.kind]`. Actions (shown on unit hover/focus-within, hidden otherwise): text button 「重做这页」 (`handleRedesignCard(index, '')`), icon 「放大」 (`aria-label={\`放大第 ${index + 1} 页\`}`), icon 「下载」 (`aria-label={\`下载第 ${index + 1} 页\`}`). Remove the 「编辑此页属性」 button. Clicking the card already selects it.
  - Selected unit: `box-shadow: 0 0 0 2px var(--ink), <soft shadow>` on the viewport. While the right panel is open in card mode, add `is-dimmed` to non-selected units: `opacity: .55`, back to 1 on hover.

- [ ] **Step 5: Run** `npm test` — Expected: all pass.

- [ ] **Step 6: Build and commit** (`feat(xhs): large-card grid by default`), same file pattern as Task 1 plus `client/xhs-editor-model.js`, `client/styles.css`.

---

### Task 3: Top bar, version menu, export menu

**Files:**
- Modify: `client/derive.jsx` — top bar (~2226–2330), history popover (~2331–2460), deck label (~2990–3000), compare toolbar (~2700–2720), prompt popover placement (~3205–3245)
- Modify: `client/styles.css` — `.ws-cd-topbar`, `.ws-cd-history-*`, new `.ws-xe-menu*` rules
- Test: `test/xhs-editor.test.js`

**Interfaces:**
- Consumes: Task 2's `stageMode` values.
- Produces: export menu state `exportMenuOpen` / `setExportMenuOpen`; the palette `<select>` stays in place for Task 4 to replace. 「笔记文案」 calls `openNotes()` = `setInspectorTab('notes'); setInspectorOpen(true)` — Task 5 re-points `openNotes` to its notes mode, keeping the name.

- [ ] **Step 1: Write the failing tests**

```js
async function topbar() {
  const s = await jsx()
  const i = s.indexOf('className="ws-cd-topbar')
  return s.slice(i, s.indexOf('ws-cd-canvas', i))
}

test('工具栏一行：版本、配色、换个风格、建议、笔记文案、导出', async () => {
  const bar = await topbar()
  for (const t of ['第 {activeRunOrder} 套', '换个风格', '条建议', '笔记文案', '导出', '有未保存的修改', '保存修改', '下载全部图片（.zip）', '复制笔记文案', '正在设计…']) {
    assert.ok(bar.includes(t), t)
  }
  for (const t of ['单行 (', '单页 (', '对比 (', '+ 再生成一套', '展开属性面板', '复制文案', '⚠']) {
    assert.ok(!bar.includes(t), t)
  }
  assert.ok(bar.includes('ref={promptTriggerRef}'))
})

test('版本菜单收纳对比、重排、再做一套、删除', async () => {
  const s = await jsx()
  const i = s.indexOf('className={`ws-cd-history-popover')
  const menu = s.slice(i, i + 9000)
  for (const t of ['上下并排对比', '按默认模板重排这一套', '再做一套', '删除这一套', '加入对比', '改过', '原文已改', 'rebuildAllCardsHtml', "onDelete('xhs', { dirty, record })", 'disabled={busy || archived}']) {
    assert.ok(menu.includes(t), t)
  }
  assert.ok(!menu.includes('🗑') && !menu.includes('✨') && !menu.includes('母稿已改') && !menu.includes('已手改'))
  assert.ok(!s.includes('按兜底模板重排'))
})

test('对比视图可退出', async () => {
  const s = await jsx()
  assert.ok(s.includes('退出对比'))
})
```

- [ ] **Step 2: Run** `node --test test/xhs-editor.test.js` — Expected: FAIL.

- [ ] **Step 3: Implement** per spec §5, §6, §8.
  - Top bar exactly as the spec §5 table, left to right; height 52px, side padding 20px, bottom 1px `--line`; buttons 34px high. Busy label on 「换个风格」: `xhsJob?.totalCards ? \`精绘 ${done}/${total}…\` : '正在设计…'` when generating.
  - 「换个风格」 carries `ref={promptTriggerRef}`, toggles `promptPopoverOpen`, shows a 6px dot when `designPrompt.trim() || deckRefImages.length`. Move the prompt popover so it anchors under this button (~560px wide, max height within the canvas, inner scroll keeps `ws-cd-hud-scrollable`); title 「换个风格」, subtitle 「选一个版式或写下想法，会另外做一套，不会覆盖现在这套」, primary 「按这个风格再做一套」 with the existing generate call.
  - Dirty: muted 「有未保存的修改」 · text 「放弃」 · black 「保存修改」 (`handleSave`); 「导出」 switches to outline while dirty. Not dirty: none of the three render.
  - 导出 menu items: 「下载全部图片（.zip）」 → `downloadAllZip` (label 「打包中…」 while packing), 「复制笔记文案」 → existing `copyText(xhsClipboardText(draft), …)`.
  - Version menu per spec §6: restyled history popover anchored under the version button; badge copy mapping 已手改→改过, 母稿已改→原文已改 (same conditions); SVG trash; footer actions 上下并排对比（n 套）(only ≥2 runs), 按默认模板重排这一套 (`rebuildAllCardsHtml`), 再做一套 (opens the 换个风格 popover); bottom red text 「删除这一套」 with today's topbar delete logic. Title copy 「每次生成都会留下，点一下就能切换」.
  - Delete the deck label row above the stage.
  - Compare toolbar gets 「退出对比」 → `switchStageMode('grid')`. In compare view the palette label reads 「当前这套配色：」.

- [ ] **Step 4: Run** `npm test` — Expected: all pass.

- [ ] **Step 5: Build and commit** (`feat(xhs): one-row top bar with version and export menus`).

---

### Task 4: Palette popover and bottom-right zoom bar

**Files:**
- Modify: `client/derive.jsx` — palette `<select>` in top bar, tweaks tab body (~4275–4435), zoom pill (~2640–2680), dock (~3200–3290)
- Modify: `client/styles.css` — `.ws-cd-zoom-pill`, `.ws-cd-dock*`, new `.ws-xe-palette*`
- Test: `test/xhs-editor.test.js`

**Interfaces:**
- Consumes: Task 1 presets; `switchStylePreset(id)`, `updateTweaks(patch)`; Task 3's top bar.
- Produces: the `'tweaks'` inspector tab no longer exists (Task 5 removes the remaining tab bar).

- [ ] **Step 1: Write the failing tests**

```js
test('配色弹层：10 个色块加整套细调', async () => {
  const s = await jsx()
  assert.ok(!s.includes('aria-label="全局配色主题"'))
  const i = s.indexOf('ws-xe-palette')
  const pop = s.slice(i, i + 12000)
  for (const t of ['role="radiogroup"', 'XHS_STYLE_PRESETS.map', 'switchStylePreset', '整套细调', '强调色', '底色', '文字大小', '疏密', '圆角', '字体', '背景装饰', '装饰范围']) {
    assert.ok(pop.includes(t), t)
  }
  assert.ok(!s.includes("inspectorTab === 'tweaks'"))
  assert.ok(!s.includes('Live Knobs'))
})

test('右下角缩放条：网格/单行、缩放、适配、抓手状态；工具坞已删除', async () => {
  const s = await jsx()
  assert.ok(!s.includes('ws-cd-dock'))
  const i = s.indexOf('className="ws-cd-zoom-pill')
  const pill = s.slice(i, i + 4000)
  for (const t of ["switchStageMode('grid')", "switchStageMode('row')", '网格', '单行', '适配', '抓手', "setCanvasTool('select')", '按住空格拖动画布']) {
    assert.ok(pill.includes(t), t)
  }
})
```

- [ ] **Step 2: Run** — Expected: FAIL.

- [ ] **Step 3: Implement** per spec §7 and §11.
  - Palette button: 14px dot in the current preset's `accent` + 「配色：{label}」 + chevron SVG; opens `.ws-xe-palette` popover (~420px). Swatch grid 5×2, `role="radiogroup"`, each swatch `role="radio"` `aria-checked`, 22px three-stop bar `darkBg / accent / accentSoft`, name below, current one 2px `--ink` border; click calls `switchStylePreset(id)` and keeps the popover open. Disabled when `busy || archived`.
  - Below, a collapsible 「整套细调」 holding every control of the old tweaks tab except its preset grid, relabelled: 强调色, 底色, 文字大小, 疏密, 圆角, 字体, 背景装饰, 装饰范围. Delete the tweaks tab button and body.
  - Delete the dock (select / hand / fit / 设计想法 buttons and wrapper). Merge into one bar at the canvas bottom-right: segmented 网格 / 单行, − percent +, 适配 (`fitCanvas`). When `canvasTool === 'hand'`, a leading chip 「抓手 ×」 calls `setCanvasTool('select')`. Bar `title` mentions 「按住空格拖动画布」. Keyboard V / H / Space / 0 unchanged.

- [ ] **Step 4: Run** `npm test` — Expected: all pass.

- [ ] **Step 5: Build and commit** (`feat(xhs): palette popover and zoom bar`).

---

### Task 5: Right panel without tabs

**Files:**
- Modify: `client/derive.jsx` — `inspectorOpen` (~1065), Esc handlers (~1134, 1158, 1323), card select handlers (~2573, 2926, 3079, 3140), inspector shell and body (~3290–4470)
- Modify: `client/styles.css` — `.ws-cd-inspector*`, new `.ws-xe-panel*`, `.ws-xe-fold*`
- Test: `test/xhs-editor.test.js`

**Interfaces:**
- Consumes: `inspector.kind` (`'text' | 'slot' | 'image' | 'table' | 'container'`, from `readElementInspectorState`), `selectedElId` (`'root'` = whole page), `TEXT_STYLE_PRESETS`, `openNotes()` from Task 3.
- Produces: panel mode state `panelMode: 'card' | 'notes'` replacing `inspectorTab`; `openNotes()` sets `'notes'` and opens.

- [ ] **Step 1: Write the failing tests**

```js
async function panel() {
  const s = await jsx()
  const i = s.indexOf('className={`ws-cd-inspector-shell')
  return s.slice(i, s.indexOf('{redesignConfirmMounted', i))
}

test('面板默认关闭、无标签页', async () => {
  const s = await jsx()
  assert.ok(s.includes('const [inspectorOpen, setInspectorOpen] = React.useState(false)'))
  assert.ok(!s.includes('inspectorTab'))
  assert.ok(!s.includes('ws-cd-tabs'))
})

test('面板按选中类型分支，先文字和字号', async () => {
  const p = await panel()
  for (const t of ['选中的是一段文字', '选中的是截图位', '选中的是整页', '选中的文字', '字号', '粗细', '大标题', '标题', '小标题', '正文', '注释', '更多样式：字体、颜色、对齐、间距、背景', '删除这个元素']) {
    assert.ok(p.includes(t), t)
  }
  for (const t of ['放一张图进去', '上传图片', '剪裁', '移除图片', '怎么放', '填满', '完整显示', '拉伸', '缩放', '左右', '上下', '微调位置', '也可以直接在卡片上按住图片拖动']) {
    assert.ok(p.includes(t), t)
  }
  assert.ok(p.indexOf('选中的文字') < p.indexOf('重做这页'))
})

test('重做这页与折叠行齐全', async () => {
  const p = await panel()
  for (const t of ['只改这一页，其他页不动', '添加参考图', '图层和添加元素（文本、胶囊、截图位、结论框）', '+ 文本', '+ 胶囊', '+ 截图位', '+ 结论框', '换一种页面版式', '按这个版式重排这一页', '这一页的文案', '按默认模板重排这一页', '这一页的配图', '这一页的代码', 'customCss', 'disabled={busy || archived']) {
    assert.ok(p.includes(t), t)
  }
})

test('笔记模式：标题、正文、标签、复制', async () => {
  const p = await panel()
  for (const t of ['笔记文案', '笔记标题', '标签（3–10 个）', '复制笔记文案']) assert.ok(p.includes(t), t)
})

test('面板没有英文属性名和 emoji', async () => {
  const p = await panel()
  assert.doesNotMatch(p, /Text style|>Font<|>Weight<|Size \(px\)|>Spacing<|>Fill<|Radius \(px\)|>Opacity<|>Padding<|>Gap<|>Layout<|>Appearance<|\(Layers\)|✂️|✨|⚠|✓|🗑/)
})

test('截图位无图时剪裁和移除不可点', async () => {
  const p = await panel()
  const i = p.indexOf('放一张图进去')
  assert.match(p.slice(i, i + 6000), /disabled=\{[^}]*!selectedCard\??\.imageUrl/)
})

test('Esc 先关浮层再关面板，输入法期间不触发', async () => {
  const s = await jsx()
  assert.ok(s.includes('setInspectorOpen(false)'))
  assert.match(s, /isComposing[\s\S]{0,200}keyCode !== 229/)
})
```

- [ ] **Step 2: Run** — Expected: FAIL.

- [ ] **Step 3: Implement** per spec §9 and §10.
  - `inspectorOpen` defaults `false`. Selecting a card or an element on the canvas opens it in `'card'` mode. Close button (× SVG) and Esc close it. Esc order: open menu/popover first, then the panel; do nothing while the crop dialog or a confirm dialog is mounted; keep the `isComposing` / 229 guard.
  - Delete the tab bar and the `'code'` / `'notes'` / `'properties'` tabs; replace `inspectorTab` with `panelMode`. Existing "switch away from notes when a card is clicked" logic sets `panelMode` to `'card'`.
  - Header: 「第 N 页 · {版式名}」 + sub-line by kind.
  - First block by `selectedElId === 'root' ? 'page' : inspector.kind`:
    - `text`: 选中的文字 textarea; 字号 stepper (px) beside 粗细 select; five quick-size chips mapping 大标题→`display`, 标题→`h1`, 小标题→`h2`, 正文→`body`, 注释→`caption` (apply fontSize, fontWeight, lineHeight like the Text style select does); fold 「更多样式：字体、颜色、对齐、间距、背景」 containing every remaining element prop row with Chinese labels (文字样式 with Chinese option names keeping the 30px and 代码胶囊 entries, 字体, 行距 / 字距, 颜色, 对齐, 宽, 高, 撑满, 内边距, 间距, 背景, 不透明度, 圆角); red text 「删除这个元素」.
    - `container` / `table`: 背景, 内边距, 间距, 宽, 高, 撑满, 圆角, 不透明度 shown open; 「删除这个元素」.
    - `slot` / `image`: 「放一张图进去」 (cover + inline image thumbnails as `role="radio"`, dashed 「上传图片」 tile, hint line, 「剪裁」 and 「移除图片」 disabled without `selectedCard.imageUrl`); 「怎么放」 segmented 填满/完整显示/拉伸 (cover/contain/fill), sliders 缩放/左右/上下, quick chips 最左/居中/偏右/最右/重置 (keep 「完整不裁切」 only if it is not identical to contain), fold 「微调位置」 with 水平平移/垂直平移, hint line.
    - `page`: 「这一页的文案」 structured form unchanged in fields and limits, footer 「按默认模板重排这一页」.
  - 重做这页 block (expanded except for `slot`/`image`, where it becomes a fold row): title, hint 「只改这一页，其他页不动」, 3-row textarea with placeholder 「想怎么改？比如：标题再大一点，换成左右对比」, Enter submits, paste adds reference images (max 2), 「添加参考图」, outline 「重做这页」 button.
  - Fold rows (40px, chevron SVG, expand in place): 图层和添加元素（文本、胶囊、截图位、结论框） (tree with 展开全部 / 展开大图层 + four add buttons); 换一种页面版式 (select, cover disabled, 「按这个版式重排这一页」); 这一页的文案 (when not `page`); 这一页的配图 (when not `slot`/`image`); 这一页的代码 (page HTML, page CSS, shared `customCss`, plain-language hints).
  - Notes mode: header 「笔记文案」, title / body / tags (3–10) fields as today, button 「复制笔记文案」.

- [ ] **Step 4: Run** `npm test` — Expected: all pass.

- [ ] **Step 5: Build and commit** (`feat(xhs): tabless right panel led by text and size`).

---

### Task 6: Copy sweep and test scope

**Files:**
- Modify: `client/derive.jsx` — remaining post-generation copy: notices/banners (~2470–2560), warnings popover title, planning skeleton status lines, confirm dialogs (~4500–4610), lightbox chrome
- Modify: `test/derive-shell.test.js:163-164`
- Test: `test/xhs-editor.test.js`

**Interfaces:**
- Consumes: everything above. Produces nothing new.

- [ ] **Step 1: Write the failing test**

```js
test('生成后编辑器整体无 emoji 和英文标签', async () => {
  const s = await jsx()
  const start = s.indexOf('<section className="ws-xhs-studio"')
  const end = s.indexOf('export function DeriveView')
  const body = s.slice(start, end)
  assert.doesNotMatch(body, /✨|⚠|✓ |✂️|🗑|↖|✋|⊡|🖼|Properties|Tweaks|Live Knobs|\(Layers\)|Text style/)
  assert.ok(body.includes('排版建议（可选，不影响导出）'))
})
```

- [ ] **Step 2: Run** — Expected: FAIL on leftover glyphs.

- [ ] **Step 3: Implement.** Remove remaining glyphs/English in that range; warnings popover title becomes 「排版建议（可选，不影响导出）」; skeleton and dialog copy keep their wording minus glyphs. Narrow `test/derive-shell.test.js:163-164` only if its slices now include moved code; do not weaken what it forbids.

- [ ] **Step 4: Run** `npm test` — Expected: all pass.

- [ ] **Step 5: Build and commit** (`chore(xhs): plain copy sweep in the editor`).

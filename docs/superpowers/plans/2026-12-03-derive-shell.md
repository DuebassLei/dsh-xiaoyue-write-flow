# 一稿多发外壳重设计 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle the 一稿多发 view's shell, the Markdown page, the 串推 empty state and the 小红书 pre-generation card to match the rest of the redesigned app, without removing any feature.

**Architecture:** All changes live in `client/derive.jsx` (`DeriveView`, `MarkdownPanel`, `ThreadPanel`, `XhsPanel`'s pre-generation card and `renderPromptBar`) and `client/styles.css`. No server, data or generation logic changes. Copy and structure are pinned by source-reading tests in a new `test/derive-shell.test.js`, the same way `test/motion.test.js` pins CSS and JSX.

**Tech Stack:** React 18, esbuild, plain CSS with design tokens, node:test.

**Spec:** `docs/superpowers/specs/2026-12-03-derive-shell-design.md`

## Global Constraints

- Work in `/Users/mac-thailand/linqxx/.worktrees/derive-redesign`, branch `feat/derive-redesign`. Never run `git stash` in any form.
- Every task ends with `npm test` green, then `npm run build`, and commits `dist/client.js` together with the source change.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- New styles use only existing tokens: `--card`, `--line`, `--ink`, `--ink2`, `--hover`, `--bg`. No hard-coded colours. Dark theme must follow automatically.
- Do not change `src/` at all. In particular `src/xhs-style-kits.js` labels/prompts and the `X (Twitter) 串推` prompt string in `src/derive.js` stay as they are.
- Do not change `.ws-chips` (it is still used by the 小红书 editor top bar), the 小红书 editor (zoom pill, top bar, inspector, compare, lightbox, dock and popover frame), the planning skeleton, the 串推 post list items, banners, or the confirm dialogs.
- Numbers in copy come from `DERIVE_LIMITS` (`thread.minPosts` 3, `thread.maxPosts` 15, `thread.jike.maxChars` 500, `thread.x.maxWeighted` 270, `xhs.referenceImages` 10, `xhs.designPrompt` 400); never hard-code them in JSX.
- No emoji and no ✨ / ⚠ / ✓ / 🖼 glyphs in any copy this plan touches. Icons are inline stroke SVG with `aria-hidden="true"`.
- The existing `test/motion.test.js` assertions about `.ws-cd-floating-popover` must keep passing.

## Review Focus

1. **Generated 串推 state still works.** After generation the platform row shows the new chips plus length note, and all existing buttons (复制全部（带 1/n）, 放弃修改, 保存修改, 重新生成 / 按 X 生成, 删除) are still present and wrap as one group on narrow widths. Pinned in Task 3.
2. **小红书 generated editor still works.** The popover reuses `renderPromptBar`; it must still open, scroll inside `.ws-cd-floating-popover-body`, paste screenshots into the textarea, and generate. Task 4 pins the paste handler on the textarea and the popover CSS stays untouched.
3. **Template ↔ design prompt link.** Clicking a 版式 still writes its full `designPrompt` into the textarea; 自由发挥 clears it; the active card is the one whose value equals the trimmed textarea. Pinned in Task 4.
4. **Dark theme.** Chips, cards, gallery selection all use tokens; a hard-coded hex in new rules is a defect. Pinned in Tasks 2 and 4 by asserting the new rule bodies contain no `#` colour.
5. **Markdown loading / error / empty states.** Buttons disabled while loading or on error; error banner shown without the card; empty article shows the empty copy inside the card. Pinned in Task 2.

---

### Task 1: Shared shell (head row, sub-tabs, column, canvas divider)

**Files:**
- Modify: `client/derive.jsx` — `SUB_TABS` (~line 81), `DeriveView` head (~line 4857–4878)
- Modify: `client/styles.css` — `.ws-derive-head`, `.ws-derive-body`, `.ws-derive-body.is-xhs-studio`, `.ws-derive-section` (~lines 1702–1704, 1822)
- Create: `test/derive-shell.test.js`

**Interfaces:**
- Produces: `test/derive-shell.test.js` with two helpers later tasks append to: `const jsx = () => readFile(new URL('../client/derive.jsx', import.meta.url), 'utf8')` and `const css = () => readFile(new URL('../client/styles.css', import.meta.url), 'utf8')`, plus `function rule(cssText, selector)` that returns the body of the first rule whose selector list exactly equals `selector` (throws if absent).
- Produces: `.ws-derive-section` is the 880px column used by Tasks 2 and 3.

- [ ] **Step 1: Write the failing tests** in `test/derive-shell.test.js`:
  - `test('一稿多发子页名为 Markdown / 串推 / 小红书')`: `jsx()` contains `{ id: 'markdown', label: 'Markdown' }`, `{ id: 'thread', label: '串推' }`, `{ id: 'xhs', label: '小红书' }`; does not contain `串推（即刻 / X）` or `通用 Markdown'`.
  - `test('头部右侧小字为白话')`: contains `复制或下载后直接发，不进排期`; does not contain `母稿 → 派生单向导出`.
  - `test('头部与内容列为 880 栏宽、无底色无分隔线')`: `rule(css, '.ws-derive-head')` matches `/width:\s*min\(calc\(100% - 64px\),\s*880px\)/` and `/margin:\s*0 auto/`, and does not match `/border-bottom|background:\s*var\(--panel\)/`; `rule(css, '.ws-derive-section')` matches `/max-width:\s*880px/` and `/gap:\s*16px/`.
  - `test('小红书画布顶部 1px 分隔线')`: `rule(css, '.ws-derive-body.is-xhs-studio')` matches `/border-top:\s*1px solid var\(--line\)/`.
- [ ] **Step 2: Run** `node --test test/derive-shell.test.js` — Expected: the four tests FAIL.
- [ ] **Step 3: Implement.**
  - `SUB_TABS` labels per the test. Head hint text `复制或下载后直接发，不进排期`, class `ws-lp-hint` replacing `ws-muted ws-small`.
  - `.ws-derive-head`: `flex: none; width: min(calc(100% - 64px), 880px); box-sizing: border-box; margin: 0 auto; padding: 20px 0 12px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 16px;` — no border, no background. Under 600px use `calc(100% - 32px)`.
  - `.ws-derive-body`: `padding: 0 32px 80px` (`0 16px 80px` under 600px), so the scrollbar stays at the window edge and the column lines up with the head. `.ws-derive-body.is-xhs-studio`: keep `padding: 0; overflow: hidden; display: flex;` and add `border-top: 1px solid var(--line)`.
  - `.ws-derive-section`: `max-width: 880px; gap: 16px` (was 1160 / 14).
- [ ] **Step 4: Run** `node --test test/derive-shell.test.js` then `npm test` — Expected: all PASS.
- [ ] **Step 5: Build and commit**

```bash
npm run build
git add client/derive.jsx client/styles.css test/derive-shell.test.js dist/client.js
git commit -m "feat(derive): calm shared head row and 880px column for 一稿多发"
```

### Task 2: Platform choice chips and the Markdown page

**Files:**
- Modify: `client/derive.jsx` — `MD_TARGETS` (~line 87), `MarkdownPanel` (~line 188–292)
- Modify: `client/styles.css` — add `.ws-derive-choice` rules and Markdown card rules next to `.ws-derive-section`; delete the now-unused `.ws-derive-md-preview` rule
- Test: `test/derive-shell.test.js`

**Interfaces:**
- Consumes: `rule`, `jsx`, `css` helpers and `.ws-derive-section` from Task 1.
- Produces: `.ws-derive-choice` — a `role="radiogroup"` container whose `button[role="radio"][aria-checked]` children are the chips. Task 3 reuses it unchanged.

- [ ] **Step 1: Write the failing tests:**
  - `test('平台选择为浅色单选样式，不用 ws-chips')`: in `jsx()`, the `MarkdownPanel` source (slice from `function MarkdownPanel` to `function ThreadPanel`) contains `className="ws-derive-choice"`, `role="radiogroup"`, `role="radio"`, `aria-checked={target === item.id}` and does not contain `ws-chips`.
  - `test('选项样式与排版预览一致且只用变量')`: `rule(css, ".ws-derive-choice button[aria-checked='true']")` matches `/border-color:\s*var\(--ink\)/`, `/background:\s*var\(--hover\)/`, `/font-weight:\s*600/`; `rule(css, '.ws-derive-choice button')` matches `/height:\s*32px/` and neither body matches `/#[0-9a-fA-F]{3,8}\b/`; a `.ws-derive-choice button:focus-visible` rule exists with `outline: 2px solid var(--ink)`.
  - `test('Markdown 主按钮为复制，下载为次要')`: in the MarkdownPanel slice, `className="ws-btn is-primary"` appears on the button whose text is `复制 Markdown`, and the `下载 .md` button has `className="ws-btn"`; `MD_TARGETS` contains `label: '博客'`.
  - `test('Markdown 预览为高度随内容的卡片')`: slice contains `<pre`, `实时转换，不调用模型`, `正在转换…`, `正文是空的，没有可以导出的内容。`, `已去掉固定引导语和公众号的高亮、下划线；动画卡转成了清单或表格。`, `知乎正文不重复一级标题，标题请贴到知乎的标题栏。`, `safeFileBase(result?.title || article.title)`; does not contain `<textarea` or `确定性实时转换`. CSS no longer contains `.ws-derive-md-preview`.
- [ ] **Step 2: Run** `node --test test/derive-shell.test.js` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - `.ws-derive-choice { display: flex; flex-wrap: wrap; gap: 6px; }`; `button`: `height: 32px; padding: 0 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--card); color: var(--ink); font-size: 13px; white-space: nowrap;` plus the same transition as `.ws-lp-chip`; hover `border-color: color-mix(in srgb, var(--ink) 28%, var(--line))`; checked as tested; `:disabled { opacity: .55; cursor: default; }`.
  - Markdown bar order: radiogroup, `ws-grow`, `下载 .md` (`ws-btn`), `复制 Markdown` (`ws-btn is-primary`). Same `disabled={!exportable}` on both.
  - Below the bar: error banner (unchanged), warnings (unchanged), then — unless `error` — an `<article className="ws-derive-md-card" aria-label="Markdown 预览">` with a head row (`ws-derive-md-head`: filename `${safeFileBase(result?.title || article.title)}-${target}.md` in a 500-weight `--ink` span, `ws-grow`, `实时转换，不调用模型`; 12px `--ink2`, `padding: 12px 20px`, bottom 1px `--line`) and a body that is the shimmer while `loading`, the `<pre className="ws-derive-md-pre">` when `result?.markdown`, otherwise the empty copy. Card: `background: var(--card); border: 1px solid var(--line); border-radius: 16px; overflow: hidden`. Pre: `margin: 0; padding: 24px 28px 32px; font-family: ui-monospace, 'SFMono-Regular', Menlo, monospace; font-size: 13px; line-height: 1.85; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ink)`.
  - Footnote `<p className="ws-derive-foot">` after the card (12px, `--ink2`, line-height 1.7, `margin: 0`) with the fixed sentence, plus the 知乎 sentence when `target === 'zhihu'`.
  - On narrow widths, the two buttons wrap together to the right: wrap them in a `ws-derive-actions` span (`display: flex; gap: 8px; margin-left: auto`).
- [ ] **Step 4: Run** `node --test test/derive-shell.test.js` then `npm test` — Expected: all PASS.
- [ ] **Step 5: Build and commit**

```bash
npm run build
git add client/derive.jsx client/styles.css test/derive-shell.test.js dist/client.js
git commit -m "feat(derive): light platform chips and a content-height Markdown card"
```

### Task 3: 串推 platform row and empty state

**Files:**
- Modify: `client/derive.jsx` — `THREAD_VARIANTS` (~line 93), `ThreadPanel` bar and empty state (~lines 340–395)
- Modify: `client/styles.css` — `.ws-derive-empty` and new thread note / empty-card rules
- Test: `test/derive-shell.test.js`

**Interfaces:**
- Consumes: `.ws-derive-choice` from Task 2.

- [ ] **Step 1: Write the failing tests** (slice `ThreadPanel` from `function ThreadPanel` to the next top-level `function `):
  - `test('串推平台为即刻 / X，使用浅色单选')`: `jsx()` contains `{ id: 'x', label: 'X' }` and not `X (Twitter)`; slice contains `className="ws-derive-choice"`, `aria-checked={targetVariant === item.id}`, not `ws-chips`.
  - `test('串推长度说明取自 DERIVE_LIMITS')`: slice contains `每条不超过 ${` and both `DERIVE_LIMITS.thread.x.maxWeighted` and `DERIVE_LIMITS.thread.jike.maxChars` in that expression, and `加权字`.
  - `test('串推空状态为白话卡片')`: slice contains `把这篇拆成一串即刻短动态`, `把这篇拆成一串 X 推文`, `挑出文章的核心观点，拆成 ${DERIVE_LIMITS.thread.minPosts} 到 ${DERIVE_LIMITS.thread.maxPosts} 条，每条都能单独读懂。生成后可以逐条改。`, `正在生成…`, `大约 30 到 90 秒`; does not contain `从已打磨好的母稿中挑选核心观点`.
  - `test('生成后按钮整组保留')`: slice still contains `复制全部（带 1/n）`, `放弃修改`, `保存修改`, `重新生成`, `删除`, and they sit inside an element with `className="ws-derive-actions"`.
  - `test('空状态卡为实线白卡')`: `rule(css, '.ws-derive-empty')` matches `/border:\s*1px solid var\(--line\)/` and `/border-radius:\s*16px/`, does not match `dashed`; a rule for `.ws-derive-empty p` contains `text-wrap: balance`.
- [ ] **Step 2: Run** `node --test test/derive-shell.test.js` — Expected: new tests FAIL.
- [ ] **Step 3: Implement.**
  - Bar: `[radiogroup + note]` as one `ws-derive-choice-row` span (`display: flex; flex-wrap: wrap; align-items: center; gap: 12px`), note `<span className="ws-derive-note">` (12px `--ink2`) reading `每条不超过 ${targetVariant === 'x' ? DERIVE_LIMITS.thread.x.maxWeighted + ' 加权字' : DERIVE_LIMITS.thread.jike.maxChars + ' 字'}`; then the existing record buttons wrapped in `ws-derive-actions` (from Task 2). Button texts and handlers unchanged.
  - Empty state: `<div className="ws-derive-empty">` with `<h2>` title by `targetVariant`, `<p>` description, primary button `生成串推` / `正在生成…` when `pending === 'derive/thread'`, and `<span className="ws-derive-note">大约 30 到 90 秒</span>`.
  - `.ws-derive-empty`: `gap: 10px; min-height: 0; padding: 64px 32px 68px; border: 1px solid var(--line); border-radius: 16px; background: var(--card)`; `h2 { margin: 0; font-size: 16px; font-weight: 600 }`; `p { max-width: 420px; margin: 0; font-size: 13px; line-height: 1.75; color: var(--ink2); text-wrap: balance }`; the primary button gets `margin-top: 12px`. `.ws-derive-empty` is also used for the Markdown empty/loading fallback before Task 2 — confirm nothing else in `derive.jsx` still uses it besides the thread empty state after Task 2; if something does, it inherits the new look, which is fine.
- [ ] **Step 4: Run** `node --test test/derive-shell.test.js` then `npm test` — Expected: all PASS.
- [ ] **Step 5: Build and commit**

```bash
npm run build
git add client/derive.jsx client/styles.css test/derive-shell.test.js dist/client.js
git commit -m "feat(derive): plain-language 串推 empty state and length note"
```

### Task 4: 小红书 pre-generation card and prompt bar content

**Files:**
- Modify: `client/derive.jsx` — `renderPromptBar` (~line 2091–2203), the empty-canvas card (~line 2598–2622)
- Modify: `client/styles.css` — `.ws-cd-empty-card*` (~1812–1815), `.ws-cd-prompt-*` (~1846–1849), `.ws-style-gallery .ws-style-card.is-on`, `.ws-style-thumb-check`, `.ws-style-card-title`, remove `.ws-style-card-sub` (~4301–4385)
- Test: `test/derive-shell.test.js`

**Interfaces:**
- Consumes: nothing from earlier tasks besides the test helpers.
- Note: `renderPromptBar` is also rendered inside the generated editor's popover (`.ws-cd-floating-popover-body`). Do not touch any `.ws-cd-floating-popover*` rule.

- [ ] **Step 1: Write the failing tests** (slice `renderPromptBar` from `const renderPromptBar` to the following `return (`; slice the card from `ws-cd-empty-card"` to `ws-cd-empty-card-foot` end, i.e. 1500 chars after `className="ws-cd-empty-card"`):
  - `test('小红书生成前卡片没有开发者用语和符号')`: card slice contains `做一套小红书图文`, `按文章内容排成 1080 × 1440 的竖版卡片，先选一种版式。`, `生成后可以逐页调整，也能换风格再出一套`, `生成小红书图文`, `正在启动…`; and neither card slice nor prompt-bar slice matches `/Claude Design|HTML\/CSS|Properties|Tweaks|✨|🖼|⚠|✓/`.
  - `test('版式在前、设计想法在后，且为多行输入')`: in the prompt-bar slice, index of `ws-style-gallery` < index of `<textarea`; contains `>版式<`, `设计想法（可选）`, `rows={3}`, `maxLength={DERIVE_LIMITS.xhs.designPrompt}`, `比如：深色底，大号数字，少用图标。不写就按文章内容自己定。`; the `onPaste` handler with `extractClipboardImageFiles` sits on the textarea (index of `<textarea` < index of `onPaste` < index of `type="file"`); does not contain `ws-style-card-sub` or `className="ws-cd-prompt-input"` on an `<input`.
  - `test('版式与设计想法的联动保留')`: prompt-bar slice still contains `designPrompt.trim() === chip.value` and `setDesignPrompt(chip.value)`.
  - `test('参考图按钮带图标与白话说明')`: prompt-bar slice contains `添加参考图`, `<svg`, `aria-hidden="true"`, `最多 ${DERIVE_LIMITS.xhs.referenceImages} 张，也可以直接粘贴截图`, `当前模型看不了图，生成时会忽略参考图。想用参考图请换一个能识图的模型。`, `当前模型能看图，会参考这些图的版式和气质，文字仍按原文。`, `能识图的模型会参考这些图；不能识图的只按文字生成。`; does not contain `模型会自动识别封面与内容版式`.
  - `test('版式卡片选中用墨色、名字两行、只用变量')`: `rule(css, '.ws-style-gallery .ws-style-card.is-on')` matches `/var\(--ink\)/` and not `/--accent/`; `rule(css, '.ws-style-card-title')` matches `/-webkit-line-clamp:\s*2/` and `/font-size:\s*12px/` and not `/white-space:\s*nowrap/`; `rule(css, '.ws-cd-empty-card')` matches `/min\(880px,\s*100%\)/` and `/border-radius:\s*16px/`; css does not contain `.ws-style-card-sub`.
  - `test('设计想法浮层外框不变')`: re-assert the three `motion.test.js` popover checks still hold (copy the regexes) so a regression shows here too.
- [ ] **Step 2: Run** `node --test test/derive-shell.test.js` — Expected: new tests FAIL.
- [ ] **Step 3: Implement.**
  - Card: `h3` → `做一套小红书图文`; paragraph → the spec sentence (13px, `--ink2`); foot hint → `生成后可以逐页调整，也能换风格再出一套`; button text `生成小红书图文` / `正在启动…`. `.ws-cd-empty-card { width: min(880px, 100%); gap: 20px; padding: 24px 28px 0; border-radius: 16px; }`, `.ws-cd-empty-card-foot { margin: 0 -28px; padding: 16px 28px; border-top: 1px solid var(--line); }`, `h3 { font-size: 16px; font-weight: 600 }`.
  - `renderPromptBar` order: `<span className="ws-cd-prompt-label">版式</span>`, the gallery (unchanged logic; drop the `ws-style-card-sub` span; replace the `✓` text with a 10px inline SVG check `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" ...><path d="M20 6 9 17l-5-5"/></svg>`), then `<span className="ws-cd-prompt-label">设计想法（可选）</span>`, then a `<textarea className="ws-cd-prompt-input" rows={3} …>` carrying the old input's props (`maxLength`, `value`, `disabled`, `onChange`, `onPaste`) with the new placeholder, then a row: hidden file input (unchanged), the `ws-btn` button with an inline SVG image icon (rect + circle + polyline, 14px, stroke 1.8) and text `添加参考图` plus ` ${deckRefImages.length}/${DERIVE_LIMITS.xhs.referenceImages}` only when `deckRefImages.length > 0`, the hint span `最多 ${…} 张，也可以直接粘贴截图`, and the existing `清空` link when `designPrompt` is set; then the existing ref strip with the three rewritten capability messages and `清空参考图`. Remove the inline `style` on the reference button.
  - `.ws-cd-prompt-input`: `width: 100%; min-width: 0; padding: 10px 12px; border-radius: 10px; font-size: 13px; line-height: 1.6; resize: vertical;` (tokens unchanged). `.ws-cd-prompt-bar` keeps its rule (popover overrides it); in the empty card, `.ws-cd-empty-card .ws-cd-prompt-bar { padding: 0; border: none; background: transparent; gap: 10px; }`.
  - Gallery selection: `.is-on { border-color: var(--ink); background: var(--hover); box-shadow: 0 0 0 1px var(--ink); }`; hover border `color-mix(in srgb, var(--ink) 28%, var(--line))`; `.ws-style-thumb-check { background: var(--ink); color: var(--card); }`; `.ws-style-card-title { font-size: 12px; font-weight: 600; line-height: 1.35; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }`. Delete `.ws-style-card-sub`.
- [ ] **Step 4: Run** `node --test test/derive-shell.test.js` then `npm test` — Expected: all PASS.
- [ ] **Step 5: Build and commit**

```bash
npm run build
git add client/derive.jsx client/styles.css test/derive-shell.test.js dist/client.js
git commit -m "feat(derive): plain-language 小红书 launch card on the canvas"
```

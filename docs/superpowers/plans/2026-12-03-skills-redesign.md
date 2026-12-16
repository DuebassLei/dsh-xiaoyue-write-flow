# 技能页重设计 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把技能页改成和其他四页一致的现代极简风格。页面依次是：页头、一句话概况、「你的风格」三行（写作口吻 / 封面风格 / 插图风格），最后是折叠起来的内置技能列表。功能一个不少。

**Architecture:** 纯前端，分三步做：

1. 在新文件 `client/skills-model.js` 写纯函数，算概况文案和技能摘要，并配单测。
2. 把 `SkillsView` 从 `app.jsx` 移到新文件 `client/skills-page.jsx`，重做页头、概况和内置技能折叠区。
3. 新建共用的 `StyleRow`（`client/style-row.jsx`），三张风格卡逐一改用它渲染。

**Tech Stack:** React 18、esbuild、纯 CSS（`client/styles.css`）、`node:test`。

**Spec:** `docs/superpowers/specs/2026-12-03-skills-redesign-design.md`（原型 https://claude.ai/artifact/KJtQzcRZ4aojnT7wPDEUgb）

## Global Constraints

- **只改前端**：不改 host 路由、CLI、`style-profile.json` 和自定义风格的数据结构，也不改三个风格向导。
- **颜色**：只用 `--bg --ink --ink2 --line --card --hover --bad --primary --on-primary` 和 `--calm-*`。不用 `--accent`，不用渐变，不用彩色底的状态胶囊。
- **衬线**：只用于页名和一句话概况（`var(--dh-serif)`）。
- **类名**：新类名用 `ws-sk-` 前缀。
- **不能删、不能改的 CSS**：
  - `ws-dh-*` 不动。
  - `ws-style-card`、`ws-style-card-title`、`ws-style-card-sub` 不能删（`derive.jsx` 在用）。
  - `ws-cover-badge`、`ws-cover-placeholder-art` 别处还在用，不能删。
- **布局**：根元素 `.ws-sk` 建 container `skills`，只有一个断点 `@container skills (max-width: 560px)`。最大宽度 `var(--calm-col)`。
- **行网格**：风格行和技能行都是 `grid-template-columns: 112px minmax(0,1fr) auto; column-gap: 24px`。
- **主按钮**：全页最多一个黑底主按钮，即口吻未启用时的「导入文章」；只有恢复确认区例外。
- **导出不变**：
  - `app.jsx` 只把 `SkillsView` 换成从 `./skills-page.jsx` 导入。
  - `WritingStyleCard`、`CustomCoverStyleCard`、`CustomInlineStyleCard` 仍从原文件导出，名字不变。
  - `CustomCoverTestBanner`、`CustomInlineTestBanner` 不动。
- **功能**：不加新功能；spec §6.4 的功能清单一项不少。
- **打包**：每个改 UI 的任务都要跑 `npm run build`，并把 `dist/client.js` 一起提交。
- **测试**：`npm test` 全过。当前基线是 711 pass / 0 fail / 1 skipped。
- **提交信息**：结尾加 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。
- **浏览器检查**：用预览 http://localhost:4179（launch 名 `dsh-xiaoyue-write-flow-skills`）。
  - worktree 的 `.dev` 有测试数据，不提交 `.dev`。
  - 改动 `.dev` 前先备份，检查完逐字节还原。
  - 页面没有 viewport meta：做 375px 检查时，用 JS 临时插入 `<meta name="viewport" content="width=device-width,initial-scale=1">`。

## Review Focus

1. **超长内容**：风格名或摘要很长、自定义风格名 30 字、`skills.dir` 是很长的绝对路径。在 375px 下都要能换行，不能出现横向滚动。由 T2、T3、T4 的浏览器检查覆盖。
2. **数据未到或读失败**：`style`、`coverStyles`、`inlineStyles` 为 null 或带 `error`。概况不能报错，套数按 0 计。由 T1 的单测覆盖。
3. **技能来源混合**：有 `user`，也有 `missing`。摘要要写对，「缺失」用 `--bad`。由 T1 的单测和 T2 的浏览器检查覆盖。
4. **自定义风格到上限**（30 套）：「新建」禁用，文字为「已满 30 套」，缩略图网格换行。由 T4 覆盖：临时把上限判断改成 1 套来验证，验完还原。
5. **菜单和确认区**：`···` 菜单打开时按 Esc 只关菜单，点外面也关。从菜单点「恢复默认风格」后，确认区出现在该行下方，「取消」能收起。由 T3 的浏览器检查覆盖。

---

### Task 1: 概况与技能摘要的纯函数

**Files:**
- Create: `client/skills-model.js`
- Test: `test/skills-model.test.js`

**Interfaces:**
- Produces:
  - `SKILL_INFO: Record<string, { name: string, use: string }>`：spec §4.4 表格里的 10 项。名称照抄现有 `client/app.jsx:3486`，用途用 spec 表格里的新文案。
  - `skillsOverview({ style, coverStyles, inlineStyles }) => { lead: string, rest: string }`
  - `customCount(list) => number`：入参是 `coverStyles` 或 `inlineStyles`，可为 null，可带 `error`；只数 `styles` 里 `source === 'custom'` 的项。
  - `builtinSummary(skills) => { total: number, text: string, missing: number }`
    - 入参是 `skills.skills` 数组。
    - `text` 不含「N 项内置技能」，只是后半句；有缺失时，「，m 项缺失」那一段由 T2 单独用 `--bad` 渲染，所以 `text` 不带它。
    - `missing` 是缺失的个数。

- [ ] **Step 1: 写失败的测试** `test/skills-model.test.js`（`node:test` + `node:assert/strict`，写法同 `test/prep-model.test.js`）

```js
const S = (active) => ({ active })
const L = (...src) => ({ styles: src.map((source, i) => ({ id: String(i), source })) })

test('skillsOverview: voice off, no custom styles', () => {
  assert.deepEqual(skillsOverview({ style: S(false), coverStyles: L('builtin'), inlineStyles: L() }), {
    lead: '写稿还在用默认口吻。',
    rest: '导入几篇你写过的文章，初稿、改稿和标题就会按你的口吻来。',
  })
})
test('skillsOverview: voice off, 2 covers', () => {
  assert.deepEqual(skillsOverview({ style: S(false), coverStyles: L('custom', 'custom', 'builtin'), inlineStyles: L() }), {
    lead: '写稿还在用默认口吻，封面有 2 套你的风格。',
    rest: '导入几篇你写过的文章，初稿、改稿和标题就会按你的口吻来。',
  })
})
test('skillsOverview: voice on, none custom', () => {
  assert.deepEqual(skillsOverview({ style: S(true), coverStyles: L(), inlineStyles: L() }), {
    lead: '写稿用的是你的口吻。',
    rest: '封面和插图还只用内置风格。',
  })
})
test('skillsOverview: voice on, covers only', () => {
  assert.equal(skillsOverview({ style: S(true), coverStyles: L('custom'), inlineStyles: L() }).rest, '插图还只用内置风格。')
})
test('skillsOverview: voice on, inline only', () => {
  const o = skillsOverview({ style: S(true), coverStyles: L(), inlineStyles: L('custom', 'custom') })
  assert.equal(o.lead, '写稿用的是你的口吻，插图有 2 套你的风格。')
  assert.equal(o.rest, '封面还只用内置风格。')
})
test('skillsOverview: everything set', () => {
  assert.deepEqual(skillsOverview({ style: S(true), coverStyles: L('custom'), inlineStyles: L('custom', 'custom', 'custom') }), {
    lead: '写稿用的是你的口吻，封面有 1 套、插图有 3 套你的风格。',
    rest: '内置技能放在最下面，一般不用动。',
  })
})
test('skillsOverview: errors and nulls count as zero / voice off', () => {
  assert.deepEqual(skillsOverview({ style: { error: 'x' }, coverStyles: null, inlineStyles: { error: 'y' } }), {
    lead: '写稿还在用默认口吻。',
    rest: '导入几篇你写过的文章，初稿、改稿和标题就会按你的口吻来。',
  })
})
test('builtinSummary', () => {
  const k = (...src) => src.map((source, i) => ({ name: 'n' + i, source }))
  assert.deepEqual(builtinSummary(k('bundled', 'bundled')), { total: 2, text: '都在用内置版本', missing: 0 })
  assert.deepEqual(builtinSummary(k('user', 'bundled', 'user')), { total: 3, text: '2 项用的是你的版本', missing: 0 })
  assert.deepEqual(builtinSummary(k('bundled', 'missing')), { total: 2, text: '都在用内置版本', missing: 1 })
  assert.deepEqual(builtinSummary([]), { total: 0, text: '都在用内置版本', missing: 0 })
})
test('SKILL_INFO has the 10 skills with short uses', () => {
  assert.equal(Object.keys(SKILL_INFO).length, 10)
  assert.equal(SKILL_INFO.cover.use, '按文章和所选风格写封面提示词')
  assert.equal(SKILL_INFO['wechat-svg-cards'].name, '公众号动画卡片')
})
```

- [ ] **Step 2: 跑测试，确认失败**

Run: `node --test test/skills-model.test.js`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `client/skills-model.js`**

纯 ES 模块，不引 React。

- [ ] **Step 4: 跑测试，确认通过；再跑全量**

Run: `node --test test/skills-model.test.js && npm test`
Expected: 全过（新增 9 个，全量 720 pass / 0 fail / 1 skipped 上下）

- [ ] **Step 5: 提交**

```bash
git add client/skills-model.js test/skills-model.test.js
git commit -m "feat(skills): overview and built-in summary helpers"
```

---

### Task 2: 页面骨架、概况、内置技能折叠区

**Files:**
- Create: `client/skills-page.jsx`
- Modify: `client/app.jsx`：删除 `SKILL_INFO`（约 L3486-3497）和 `SkillsView`（约 L3543-3584），改为从 `./skills-page.jsx` 导入 `SkillsView`
- Modify: `client/styles.css`：在文件末尾追加 `ws-sk-*` 规则块

**Interfaces:**
- Consumes: T1 的 `skillsOverview`、`builtinSummary`、`SKILL_INFO`
- Produces:
  - `export function SkillsView()`，放在 `client/skills-page.jsx`。
  - 风格区外框的类名，T3、T4 的风格行插进这个区块里：
    - `.ws-sk-section`：区块。
    - `.ws-sk-head`：区块标题行，写法同 `.ws-prep-head`。

- [ ] **Step 1: 写 `SkillsView`**（spec §4.1、§4.2、§4.4）

DOM 顺序如下：

- `<main className="ws-page">`
  - `<div className="ws-sk">`
    - 页头：`ws-sk-top` 里放 `<span className="ws-sk-wordmark">技能</span>`。
    - 概况：`h1.ws-sk-headline`，`lead` 后接 `<span>{rest}</span>`。`style` 为空时，换成一行 `ws-shimmer`「正在读取…」。
    - `section.ws-sk-section[aria-label=你的风格]`：
      - `ws-sk-head`，左「你的风格」，右「写稿、做图时自动带上」；
      - 暂时原样放三张卡 `<WritingStyleCard/> <CustomCoverStyleCard/> <CustomInlineStyleCard/>`。
    - `section.ws-sk-builtin`：折叠行按钮，加上展开列表和页脚。

数据加载：

- `useEffect` 里调用 `loadSkills()`、`loadStyleProfile()`、`loadCoverStyles()`、`loadInlineStyles()`。三张卡自己也会加载，这里重复调用无害。
- `skills` 为空或出错时，只影响折叠行，规则见 spec §4.4「加载和出错」。

复制路径用 `copyText(skills.dir, () => toast('已复制路径'))`。动手前先读 `client/state.js:699` 确认 `copyText` 的签名；如果不是 `(text, done)`，按实际签名调用。

- [ ] **Step 2: 写 CSS**

需要写的规则：

- `.ws-sk { container: skills / inline-size; max-width: var(--calm-col); margin: 0 auto; padding-bottom: 96px; }`
- `.ws-sk-wordmark` 同 `.ws-prep-wordmark` 的写法：衬线 17px、600。
- 概况：`clamp(26px, 3.8cqw, 36px)`；`span` 用 `--ink2`；`overflow-wrap: anywhere`。
- 区块之间的距离：概况到「你的风格」区块 56px，到内置技能 40px。
- 技能行：网格见 Global Constraints，`padding: 12px 0`，`border-bottom: 1px solid var(--line)`。
- 文件名列：`opacity: 0`，行 `:hover` 或 `:focus-within` 时为 1；`@media (hover: none)` 时一直为 1。
- 「你的版本」：12px、500、`--ink`。「缺失」：12px、`--bad`。
- 窄屏 `@container skills (max-width: 560px)`：技能行改成单列。

- [ ] **Step 3: 验证**

Run: `npm test && npm run build`
Expected: 全过

浏览器检查（4179，点左栏「技能」）：

- 页头、概况、「你的风格」区块（暂时还是旧卡片）、折叠行都正常显示。
- 展开后 10 行齐全，用途是新文案。
- 悬停一行时出现文件名。
- 「复制路径」点了有 toast。
- 375px 下没有横向滚动（`document.querySelector('.ws-page').scrollWidth === clientWidth`）。
- 有缺失项时的 `--bad` 渲染：临时在 JS 里把 `builtinSummary` 的入参改成含 `missing` 的数组再看。看完不要提交这处改动。
- 控制台没有报错。

- [ ] **Step 4: 提交**

```bash
git add client/skills-page.jsx client/app.jsx client/styles.css dist/client.js
git commit -m "feat(skills): calm header, overview and folded built-in skill list"
```

---

### Task 3: `StyleRow` 和写作口吻行

**Files:**
- Create: `client/style-row.jsx`
- Modify: `client/writing-style.jsx`：只改 `WritingStyleCard` 的渲染部分（约 L97-222），状态和事件处理不变
- Modify: `client/styles.css`：在 `ws-sk-*` 块里追加

**Interfaces:**
- Consumes: T2 的 `.ws-sk-section`
- Produces:
  - `export function StyleRow({ label, ariaLabel, status, note, meta, actions, children, after })`，放在 `client/style-row.jsx`。
  - 渲染 `<div className="ws-sk-row" aria-label={ariaLabel}>`，内容依次是：
    - 左列：`<span className="ws-sk-row-label">{label}</span>`。
    - 中列：`<div className="ws-sk-row-body">`，里面放 status（14px `--ink`）、note（13px `--ink2`）、meta（12px `--ink2`），再放 `children`（横幅、出错提示、缩略图网格）。
    - 右列：`<div className="ws-sk-row-acts">{actions}</div>`。
    - `{after}`：放确认区，占满整行，即 `grid-column: 1 / -1`。
  - `export function MoreMenu({ label, items })`，也放在 `client/style-row.jsx`。
    - `items: Array<{ label: string, onSelect: () => void, disabled?: boolean }>`。
    - 是一个 36×36 的 `···` 按钮，`aria-label={label}`，`aria-haspopup="menu"`；点开后显示菜单。
    - 菜单样式复用 `.ws-prep-menu`，用 `client/prep-drawer.jsx` 里的写法（`ws-prep-menu` 加菜单项按钮）。
    - Esc 关闭，点外面（`pointerdown`）关闭，选中一项后也关闭。
  - 按钮类：
    - `.ws-sk-btn.is-primary`：黑底主按钮。
    - `.ws-sk-btn`：文字按钮，36px 高、圆角 10px、透明底，悬停 `--hover`。
    - 两者都要有 `:focus-visible` 样式：沿用全局 `.ws-root :focus-visible` 的焦点环即可，不要覆盖成 0。

- [ ] **Step 1: 写 `StyleRow` 和 `MoreMenu`，再按 spec §4.3.1 的表格改写 `WritingStyleCard`**

每种状态的文案、按钮、调用的函数，都照 spec 表格写，不要另改：

- **元信息**：「生效于 {scopeLabels.join('、')} · 基于 N 篇文章 · {formatDate(updatedAt)} 更新」，缺哪项就去掉哪项。
- **确认区**（`after`）：
  - 外框 `.ws-sk-confirm`：1px `--line`，`var(--calm-r-row)` 圆角，内边距 14px。
  - 正文沿用原来那段文案。
  - 按钮：「取消」用文字按钮，确认用主按钮。
- **读取中**：`label` 照常，status 是 `<span className="ws-shimmer">正在读取…</span>`。
- **读取失败**：status 是 `--bad` 文字「读取写作风格失败：{error}」，actions 是「重试」。

- [ ] **Step 2: 写 CSS**

需要写的规则：

- `.ws-sk-row`：网格见 Global Constraints，`padding: 22px 0`，下边框 1px `--line`。
- 按钮和确认区的样式。
- 窄屏 `@container skills (max-width: 560px)`：
  - `.ws-sk-row` 改成单列，名称、正文、动作依次往下排；
  - 动作左对齐，加 `margin-top: 10px`。

- [ ] **Step 3: 验证**

Run: `npm test && npm run build`
Expected: 全过

浏览器检查（4179）：

- **口吻未启用**：
  - 只有一个黑底「导入文章」。
  - 点它打开向导第 1 步，关掉向导。
  - 看一下 `.dev/dsh-xiaoyue-write-flow/style-profile.json` 是否存在；存在则说明有上次的档案，「继续编辑上次的」也要出现。
- **口吻已启用**（Review Focus 5）：
  - 先备份 `.dev/dsh-xiaoyue-write-flow/style-profile.json`（不存在就记下「不存在」），再按 `src/writing-style.js` 的读取逻辑临时造一个已启用的档案。造不出来就在报告里说明，改为只核对代码。
  - 「微调」能用。
  - `···` 菜单：点开，按 Esc 关闭，再点开，点外面关闭。
  - 选「恢复默认风格」，确认区出现，点「取消」收起。不要点确认。
  - 375px 下长 `profile.name` 能换行。
  - 检查完逐字节还原 `.dev`。
- 控制台没有报错。

- [ ] **Step 4: 提交**

```bash
git add client/style-row.jsx client/writing-style.jsx client/styles.css dist/client.js
git commit -m "feat(skills): calm style row and writing voice row"
```

---

### Task 4: 封面风格行、插图风格行

**Files:**
- Modify: `client/custom-cover-style.jsx`：只改 `CustomCoverStyleCard` 的渲染部分
- Modify: `client/custom-inline-style.jsx`：只改 `CustomInlineStyleCard` 的渲染部分
- Modify: `client/styles.css`

**Interfaces:**
- Consumes: T3 的 `StyleRow`、`.ws-sk-btn`
- Produces: 缩略图类 `.ws-sk-thumbs`、`.ws-sk-thumb`

- [ ] **Step 1: 按 spec §4.3.2 改写两张卡**

两张卡都用 `StyleRow`，`children` 里依次放：测试横幅、出错和警告提示（`--bad` 13px）、缩略图网格。

**缩略图网格**

- 写法：`<ul className="ws-sk-thumbs">`，每项是 `<li className="ws-sk-thumb">`。
- 每项内容：
  - 图：比例 `aspect-ratio: 21 / 9`，插图用 `16 / 9`。有图用 `<img title={description}>`，没图用占位块。
  - 名称：一行省略。
  - 元信息：原来那条（「含博主出镜」等）。
  - 动作：`.ws-sk-thumb-acts` 里放「编辑」「删除」。删除仍走原来的 `onDelete`，用 `--bad` 字，`disabled` 和「删除中…」照旧。
- 动作显隐：平时 `opacity: 0`；该项 `:hover` 或 `:focus-within` 时为 1；`@media (hover: none)` 时一直为 1。
- 去掉「自定义」角标。

**「新建」按钮**

- 用文字按钮 `.ws-sk-btn`。
- 到上限时 `disabled`，文字为 `已满 ${LIMITS.maxStyles} 套`。

- [ ] **Step 2: 写 CSS**

需要写的规则：

- `.ws-sk-thumbs`：`grid-template-columns: repeat(auto-fill, minmax(148px, 1fr)); gap: 12px`。
- 窄屏下网格最小宽度改为 120px。
- 图：圆角 10px，底色 `--hover`。

- [ ] **Step 3: 验证**

Run: `npm test && npm run build`
Expected: 全过

浏览器检查（4179）：

- 有自定义封面风格时，缩略图和名称正常；悬停出现编辑、删除；点「编辑」打开向导后关掉。
- 「新建」打开向导后关掉。
- 测试数据里没有自定义风格时：先备份，再按 `src/custom-cover-styles.js` 的存储格式临时造 1 到 2 套（不需要图片，测无图占位）。做不到就在报告里说明，改为只核对代码。
- Review Focus 4：临时把上限判断改成 `customList.length >= 1`，看「已满」状态，看完改回，不要提交这处改动。
- 375px 下没有横向滚动，风格名 30 字时能省略。
- 控制台没有报错。
- 检查完逐字节还原 `.dev`。

- [ ] **Step 4: 提交**

```bash
git add client/custom-cover-style.jsx client/custom-inline-style.jsx client/styles.css dist/client.js
git commit -m "feat(skills): calm cover and inline style rows with thumbnails"
```

---

### Task 5: 清理旧 CSS、README、整体检查

**Files:**
- Modify: `client/styles.css`
- Modify: `README.md`：第 424 行

- [ ] **Step 1: 删掉没人用的旧 CSS**

候选是技能页旧结构用过的类：

- `ws-skills`、`ws-skill-list`、`ws-skill`、`ws-skill-head`、`ws-skill-src`、`ws-skill-dir`、`ws-page-lead`
- `ws-style-card-head`、`ws-style-card-title-row`、`ws-style-card-summary`、`ws-style-card-meta`、`ws-style-card-actions`
- `ws-style-confirm`、`ws-style-confirm-actions`
- `ws-custom-cover-card`、`ws-custom-inline-card`、`ws-custom-cover-grid`、`ws-custom-inline-grid`、`ws-custom-cover-item`、`ws-custom-cover-thumb`、`ws-custom-cover-meta`、`ws-custom-cover-item-foot`、`ws-custom-cover-item-actions`

对每一个候选类，在 `client/` 的 `.js` 和 `.jsx` 里做精确匹配：

```bash
grep -rEn "(^|[^a-zA-Z0-9_-])CLASS([^a-zA-Z0-9_-]|$)" client --include=*.js --include=*.jsx
```

同时查模板拼出来的类名（`` `ws-…-${…}` ``、字符串拼接）。没有任何引用才删除对应规则。

规则是复合选择器、其中还含有在用的类时，只删掉候选那一部分。拿不准的一律保留，并写进报告。

`ws-style-card`、`ws-style-card-title`、`ws-style-card-sub`、`ws-custom-cover-banner`、`ws-cover-badge`、`ws-cover-placeholder-art`、`ws-dh-*` 都不删。

- [ ] **Step 2: README**

把「在「技能 → 我的写作风格」里导入过往文章生成」改成「在「技能 → 你的风格 → 写作口吻」里导入过往文章生成」。

再跑 `grep -n "技能" README.md`。如果还有句子在描述旧外观（卡片、胶囊、虚线框），一并改；没有就不动。

- [ ] **Step 3: 整体验证**

Run: `npm test && npm run build`
Expected: 全过

浏览器检查（4179）：

- **技能页**：
  - 1280 宽和 375 宽各截一张图。
  - `@media (hover: none)` 用 `resize_window` 的 mobile 预设模拟，确认缩略图的编辑、删除和技能文件名常显。
  - 没有横向滚动。
- **其他页面**：
  - 打开「一稿多发」里用到 `ws-style-card` 的风格选择，确认外观没变（`client/derive.jsx:2187`）。
  - 打开封面选择弹窗和插图生成弹窗，确认测试横幅外观没变。
- 控制台没有报错。

- [ ] **Step 4: 提交**

```bash
git add client/styles.css README.md dist/client.js
git commit -m "chore(skills): drop unused skills-page CSS and update README wording"
```

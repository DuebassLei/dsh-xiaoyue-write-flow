# 质检轮次对照 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 每轮朱雀质检（第 2 轮起）在质检面板显示「上一轮 → 这一轮」的人工占比、修好几段、还剩几段，并在变好时配一句克制的话。

**Architecture:** `markBlocks`（src/report.js）覆盖 `article.zhuque` 前，先存下上一轮的摘要 `previous`，并数出这一轮恢复通过的段数 `recovered`。一个纯函数 `qualityProgress` 决定显示什么，放在新文件 client/quality-progress-model.js。`QualityPane`（client/app.jsx）把结果渲染在判语下方。

**Tech Stack:** Node ESM，node:test + node:assert/strict，React 18，esbuild（`npm run build`），纯 CSS（client/styles.css）。

**Spec:** docs/superpowers/specs/2026-12-09-quality-round-progress-design.md

## Global Constraints

- 只对照相邻两轮，不做历史曲线。
- PDF 和 API 两种口径不能互相比较：只有 `previous.source === source` 时才比人工占比。
- 文案逐字照抄：全部通过「这一篇，读起来是你自己了。」；人工占比上升至少 1 个百分点「这一轮，读起来更像你了。」；持平或下降时不出这句话。
- 不弹窗、不循环动画；淡入只播一次，`prefers-reduced-motion: reduce` 时关掉。
- 没有上一轮记录的旧稿件，不显示对照，也不报错。
- 工作分支：`feat/quality-round-progress`（从 `main` 切出）。

## Review Focus

- 旧稿件第 N 轮（N ≥ 2）却没有 `previous` 字段（升级前测过的稿）：期望不显示对照、不报错。Task 2 测试覆盖。
- 上一轮是 PDF、这一轮是 API：期望不比人工占比；有 `recovered` 时只显示「修好 N 段」。Task 2 测试覆盖。
- 某一轮 `overall` 为 null 或 `human` 为 null（PDF 报告没写占比）：期望同上，不比占比。Task 2 测试覆盖。
- 上一轮标红的段这一轮没对上（`covered` 里没有，`check` 被置为 null）：不能算作「修好」。Task 1 测试覆盖。
- 回退版本（src/article.js 的 `reimportBefore` 恢复整个 `zhuque`）后，`previous` 跟着一起恢复，不需要额外处理；实现者不必改那段。

---

### Task 1: markBlocks 留下上一轮摘要和恢复段数

**Files:**
- Modify: `src/report.js:147-195`（`markBlocks`）
- Test: `test/host.test.js`（在「朱雀结果落到段落」测试之后新增一个 test）

**Interfaces:**
- Produces: `article.zhuque.previous: { round: number, overall: {human,suspect,ai}|null, source: 'pdf'|'api', flagged: number } | null`；`article.zhuque.recovered: number`。`markBlocks` 的返回值不变。

- [ ] **Step 0: 切分支**

Run: `git switch main && git pull --ff-only && git switch -c feat/quality-round-progress`

- [ ] **Step 1: Write the failing test**

在 `test/host.test.js` 新增：

```js
test('朱雀第二轮留下上一轮摘要，数出修好的段', () => {
  const article = createArticle({ markdown: MD })
  markBlocks(article, { overall: { human: 52, suspect: 40, ai: 8 }, segments: [{ block: 1, score: 0.93 }, { block: 4, score: 0.8 }] })
  assert.equal(article.zhuque.previous, null)
  assert.equal(article.zhuque.recovered, 0)

  article.blocks[0].check = { ...article.blocks[0].check, status: 'fixed' }
  markBlocks(article, { overall: { human: 68, suspect: 30, ai: 2 }, segments: [] })
  assert.deepEqual(article.zhuque.previous, { round: 1, overall: { human: 52, suspect: 40, ai: 8 }, source: 'pdf', flagged: 2 })
  assert.equal(article.zhuque.recovered, 2, '改过待复测的和仍是标红的，这轮通过都算修好')
})

test('没对上的段不算修好', () => {
  const article = createArticle({ markdown: MD })
  markBlocks(article, { segments: [{ block: 1, score: 0.93 }] }, 'api')
  markBlocks(article, { segments: [], covered: new Set() }, 'api')
  assert.equal(article.blocks[0].check, null)
  assert.equal(article.zhuque.recovered, 0)
  assert.equal(article.zhuque.previous.source, 'api')
})
```

（若 MD 里第 4 段不可检测导致第一轮 `flagged` 不是 2，按第一轮实际返回的 `flagged` 调整这两处断言，并保持「第一轮标红段第二轮全部通过」的结构。）

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/host.test.js --test-name-pattern "朱雀第二轮|没对上的段"`
Expected: FAIL，`previous` 为 undefined。

- [ ] **Step 3: Implement in `markBlocks`**

进函数时从旧的 `article.zhuque` 取上一轮摘要：`round > 0` 时为 `{ round, overall: overall ?? null, source: source ?? 'pdf', flagged: flagged ?? 0 }`，否则 `null`。在 `!hit` 且设为 `pass` 的分支里，`before?.status` 是 `'flag'` 或 `'fixed'` 时 `recovered += 1`。写新 `article.zhuque` 时加上 `previous` 和 `recovered`。

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: 全部通过，0 fail。

- [ ] **Step 5: Commit**

```bash
git add src/report.js test/host.test.js
git commit -m "feat(quality): keep previous zhuque round summary and recovered count"
```

---

### Task 2: 对照模型与质检面板显示

**Files:**
- Create: `client/quality-progress-model.js`
- Create: `test/quality-progress-model.test.js`
- Modify: `client/app.jsx:3717-3750`（`QualityPane`，在 `<p className="ws-pp-verdict">` 之后渲染）
- Modify: `client/styles.css`（在 `.ws-overall` 附近新增 `.ws-qprog*` 样式）
- Also: 提交设计文档 `docs/superpowers/specs/2026-12-09-quality-round-progress-design.md` 和本计划

**Interfaces:**
- Consumes: Task 1 的 `zhuque.previous`、`zhuque.recovered`。
- Produces: `qualityProgress(zhuque, { remaining: number }) => null | { fromRound: number, toRound: number, human: { from: number, to: number } | null, rising: boolean, recovered: number, remaining: number, line: string }`

- [ ] **Step 1: Write the failing tests**

`test/quality-progress-model.test.js`：

```js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { qualityProgress } from '../client/quality-progress-model.js'

const prev = { round: 1, overall: { human: 52, suspect: 40, ai: 8 }, source: 'pdf', flagged: 6 }
const z = extra => ({ round: 2, source: 'pdf', overall: { human: 68, suspect: 30, ai: 2 }, previous: prev, recovered: 4, ...extra })

test('第一轮、没有 previous 的旧稿，不显示', () => {
  assert.equal(qualityProgress({ round: 1, previous: null, recovered: 0 }, { remaining: 3 }), null)
  assert.equal(qualityProgress({ round: 3, overall: { human: 70 } }, { remaining: 0 }), null)
  assert.equal(qualityProgress(undefined, { remaining: 0 }), null)
})

test('人工占比上升：给数字和那句话', () => {
  const p = qualityProgress(z(), { remaining: 2 })
  assert.deepEqual(p, { fromRound: 1, toRound: 2, human: { from: 52, to: 68 }, rising: true, recovered: 4, remaining: 2, line: '这一轮，读起来更像你了。' })
})

test('全部通过：换成通过那句', () => {
  assert.equal(qualityProgress(z(), { remaining: 0 }).line, '这一篇，读起来是你自己了。')
})

test('持平或下降：只给数字，不说话', () => {
  const flat = qualityProgress(z({ overall: { human: 52.5 } }), { remaining: 2 })
  assert.equal(flat.rising, false)
  assert.equal(flat.line, '')
  assert.equal(qualityProgress(z({ overall: { human: 40 } }), { remaining: 2 }).line, '')
})

test('口径不同或缺占比：不比占比，只报修好几段', () => {
  const p = qualityProgress(z({ source: 'api' }), { remaining: 2 })
  assert.equal(p.human, null)
  assert.equal(p.recovered, 4)
  assert.equal(p.line, '')
  assert.equal(qualityProgress(z({ overall: null }), { remaining: 2 }).human, null)
  assert.equal(qualityProgress(z({ source: 'api', recovered: 0 }), { remaining: 2 }), null)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/quality-progress-model.test.js`
Expected: FAIL，模块不存在。

- [ ] **Step 3: Implement `qualityProgress` in `client/quality-progress-model.js`**

规则：`round < 2` 或缺 `previous` → `null`。两轮 `source` 相同且 `overall.human` 都是有限数字时 `human = { from, to }`，否则 `null`。`human` 为 `null` 且 `recovered` 为 0 → `null`。`rising = human && to - from >= 1`。`line`：`remaining === 0` 且（`rising` 或 `recovered > 0`）时取通过那句，否则 `rising` 时取上升那句，否则空串。`recovered` 缺省按 0。

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/quality-progress-model.test.js`
Expected: PASS

- [ ] **Step 5: Render in `QualityPane`**

`remaining` 传当前的 `flagCount`。结果非空时，在判语下方渲染：

```
<div class="ws-qprog" key={zhuque.lastAt}>
  <p class="ws-qprog-row">第 {from} → {to} 轮　[人工特征 <s>{human.from}%</s> → <b>{human.to}%</b>]　[修好 {recovered} 段] · 还剩 {remaining} 段</p>
  [<p class="ws-qprog-line">{line}</p>]
</div>
```

方括号表示该项为空时不渲染（`human` 为 null 不显示占比；`recovered` 为 0 不显示「修好」；`remaining` 为 0 时写「全部通过」）。用 `key={zhuque.lastAt}` 让新一轮结果出现时重播一次淡入。

- [ ] **Step 6: Styles**

`.ws-qprog`：上下留白与 `.ws-overall` 协调，淡入 `ws-qprog-in` 260ms 一次。数字用 `var(--dh-serif)` 并开 `font-variant-numeric: tabular-nums`；旧数（`s`，去掉删除线）用 `var(--ink3)`，新数（`b`）在 `rising` 时用 `var(--ink)` 加粗，否则不加粗。`.ws-qprog-line`：衬线 13px，前面一道 16px 的 `var(--dh-terracotta)` 细线。在已有的 `prefers-reduced-motion` 块中关掉 `.ws-qprog` 动画。

- [ ] **Step 7: Build and check in the browser**

Run: `npm test && npm run build`
Expected: 测试全过；构建产出 `dist/client.js`。
然后用 dev server（`dsh-xiaoyue-write-flow-dev`）打开一篇稿子的质检页，在 `.dev` 数据里给它的 `zhuque` 补一个 `previous`，看到对照行和那句话；切到深色主题确认颜色可读。

- [ ] **Step 8: Commit**

```bash
git add client/quality-progress-model.js test/quality-progress-model.test.js client/app.jsx client/styles.css dist/client.js docs/superpowers/specs/2026-12-09-quality-round-progress-design.md docs/superpowers/plans/2026-12-09-quality-round-progress.md
git commit -m "feat(quality): show round-over-round progress in quality pane"
```

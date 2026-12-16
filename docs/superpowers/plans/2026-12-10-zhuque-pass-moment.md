# 朱雀过关时刻 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 朱雀检测结果出来时，按两档给克制的庆祝。小档「进步了」：数字滚动，再写出一笔墨线。大档「全文人工」：再落一枚小朱印。每次检测只庆祝一次。

**Architecture:**
- `markBlocks` 多存一个 `unmatched`。
- 纯函数放在 `client/quality-progress-model.js`：档位、结论文案、「庆祝过」记忆。
- 新组件 `client/quality-moment.jsx` 接管 `QualityPane` 里现有的 `.ws-qprog` 块，复用 `motion.jsx` 的 `AnimatedNumber` 和 `sound-craft.js` 的 `playStampThud`。

**Tech Stack:** React 18、esbuild、node:test（`npm test`）。

**Spec:** `docs/superpowers/specs/2026-12-10-zhuque-pass-moment-design.md`

## Global Constraints

- 小档条件：`qualityProgress(zhuque).rising`，或 `zhuque.recovered > 0`。
- 大档条件：`zhuque.flagged === 0 && zhuque.unmatched === 0 && zhuque.round >= 1`。
  - `round === 1` 时印文「一稿过」，否则印文「全文人工」。
- 有对不上的段时不庆祝。结论写 `还有 ${n} 段没对上，复测一次`。
- 文案不写「100% 人工」。总分照实显示。
- 数字滚动约 600ms，easeOutCubic；墨线约 400ms，接在数字之后。
- 不要礼花、弹跳、全屏遮罩。不加默认开启的新声音：只有用户明确开过拟物声（localStorage 值为 `'1'`）才响。
- `prefers-reduced-motion` 下一律直接显示终态。
- 已经庆祝过的 `lastAt` 不重播。
- 最后一个任务提交前跑 `npm run build`，把 `dist/client.js` 一起提交（R2 改动已进分支历史，工作区干净）。

## Review Focus

1. 旧稿的 `article.zhuque` 没有 `unmatched` 字段：不给大档（宁可不夸）。→ Task 2 测试。
2. 上一轮已经 0 标红，这一轮复测还是 0：印章静态显示，不再庆祝一次。→ Task 2 测试。
3. 同一次检测结果，切走再切回质检面板：不重播动效。→ Task 2 的记忆测试，Task 3 浏览器验证。
4. localStorage 不可用（隐私模式）：照常渲染，不抛错；最多重播。→ Task 2 测试。
5. 口径从 PDF 换成 API 且 0 标红：照给大档，因为大档不依赖总分对比。→ Task 2 测试。

---

### Task 1: markBlocks 记下对不上的段数

**Files:**
- Modify: `src/report.js`，`markBlocks` 写 `article.zhuque` 处（约 190-201 行）
- Test: `test/host.test.js`

**Interfaces:**
- Produces: `article.zhuque.unmatched: number`

- [ ] **Step 1: 写失败测试**

  在 `test/host.test.js` 的「没对上的段不算修好」测试之后加：

  ```js
  test('朱雀这一轮记下对不上的段数', () => {
    const article = createArticle({ markdown: MD })
    markBlocks(article, { segments: [], covered: new Set([0]) }, 'api')
    assert.ok(article.zhuque.unmatched > 0)
    markBlocks(article, { segments: [] })
    assert.equal(article.zhuque.unmatched, 0)
  })
  ```

- [ ] **Step 2:** 运行 `node --test test/host.test.js`。Expected：新测试 FAIL（`unmatched` 是 undefined）。

- [ ] **Step 3:** 在 `article.zhuque` 对象里加 `unmatched,`。

- [ ] **Step 4:** 再跑 `node --test test/host.test.js`。Expected：全部 PASS。

- [ ] **Step 5: Commit**

  ```bash
  git add src/report.js test/host.test.js
  git commit -m "feat: record unmatched blocks per zhuque round"
  ```

### Task 2: 档位、结论文案、庆祝记忆（纯函数）

**Files:**
- Modify: `client/quality-progress-model.js`
- Test: `test/quality-progress-model.test.js`

**Interfaces:**
- Consumes: `article.zhuque.unmatched`（Task 1）
- Produces:
  - `qualityMilestone(zhuque) → null | { tier: 'rise' | 'full', seal: '一稿过' | '全文人工' | null, celebrate: boolean, line: string }`
  - `qualityVerdict({ flagCount, retestCount, zhuque }) → string`
  - `hasCelebrated(articleId, lastAt, storage?) → boolean`
  - `markCelebrated(articleId, lastAt, storage?) → void`

**规则：**
- `qualityMilestone`
  - 满足大档条件时 `tier: 'full'`，`line` 用 `LINE_ALL_PASS`。
  - `celebrate = !(zhuque.previous && zhuque.previous.flagged === 0)`：上一轮已经全过，就只静态显示印章。
  - 否则，小档条件成立时 `tier: 'rise'`，`seal: null`，`celebrate: true`，`line` 取 `qualityProgress(zhuque)?.line ?? ''`。
  - 都不满足返回 `null`。
- `qualityVerdict`
  - 保留现有四句：`N 段待处理`、`N 段待复测`、`还没检测`、`这一轮都通过了`。
  - 在「这一轮都通过了」之前插一档：`zhuque.unmatched > 0` 时返回 `还有 ${n} 段没对上，复测一次`。
- 记忆
  - localStorage key：`dsh-xiaoyue-write-flow:qprog-celebrated:v1`，值是 `{ [articleId]: lastAt }`。
  - 读写方式照 `colophon-model.js` 的 `readPushedMap` / `writePushedMap`：`storage` 参数可注入，读写失败都吞掉。
  - 每篇只记最新一次的 `lastAt`。

- [ ] **Step 1: 写失败测试**

  沿用文件里已有的 `prev` 和 `z` 辅助函数；`z` 需要补上 `unmatched: 0`。新测试：

  ```js
  test('第一轮就 0 标红：一稿过', () => {
    assert.deepEqual(qualityMilestone({ round: 1, flagged: 0, unmatched: 0, previous: null }),
      { tier: 'full', seal: '一稿过', celebrate: true, line: '这一篇，读起来是你自己了。' })
  })
  test('改到 0 标红：全文人工', () => {
    assert.equal(qualityMilestone(z({ flagged: 0 })).seal, '全文人工')
  })
  test('上一轮已经全过，再测还全过：印章在，不再庆祝', () => {
    const m = qualityMilestone(z({ flagged: 0, previous: { ...prev, flagged: 0 } }))
    assert.deepEqual([m.tier, m.celebrate], ['full', false])
  })
  test('有对不上的段，或旧稿没记 unmatched：不给大档', () => {
    assert.equal(qualityMilestone(z({ flagged: 0, unmatched: 2 }))?.tier, 'rise')
    assert.equal(qualityMilestone({ round: 1, flagged: 0, previous: null }), null)
  })
  test('口径换成 API 也照给大档', () => {
    assert.equal(qualityMilestone(z({ flagged: 0, source: 'api' })).tier, 'full')
  })
  test('进步了：小档，没印章', () => {
    assert.deepEqual(qualityMilestone(z()), { tier: 'rise', seal: null, celebrate: true, line: '这一轮，读起来更像你了。' })
  })
  test('没进步：null', () => {
    assert.equal(qualityMilestone(z({ overall: prev.overall, recovered: 0 })), null)
  })
  test('结论：有对不上的段时提示复测', () => {
    assert.equal(qualityVerdict({ flagCount: 0, retestCount: 0, zhuque: { round: 2, unmatched: 3 } }), '还有 3 段没对上，复测一次')
    assert.equal(qualityVerdict({ flagCount: 2, retestCount: 0, zhuque: { round: 2, unmatched: 3 } }), '2 段待处理')
    assert.equal(qualityVerdict({ flagCount: 0, retestCount: 0, zhuque: { round: 0 } }), '还没检测')
  })
  test('庆祝记忆：同一次不重播，新一轮重播；存储坏了不抛错', () => {
    const store = new Map(); const s = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }
    assert.equal(hasCelebrated('a', 't1', s), false)
    markCelebrated('a', 't1', s)
    assert.equal(hasCelebrated('a', 't1', s), true)
    assert.equal(hasCelebrated('a', 't2', s), false)
    const broken = { getItem: () => { throw new Error('x') }, setItem: () => { throw new Error('x') } }
    assert.equal(hasCelebrated('a', 't1', broken), false)
    assert.doesNotThrow(() => markCelebrated('a', 't1', broken))
  })
  ```

- [ ] **Step 2:** 运行 `node --test test/quality-progress-model.test.js`。Expected：新测试因导出不存在 FAIL。

- [ ] **Step 3:** 按上面的规则实现四个导出。

- [ ] **Step 4:** 再跑 `node --test test/quality-progress-model.test.js`。Expected：全部 PASS，包括原有 6 个。

- [ ] **Step 5: Commit**

  ```bash
  git add client/quality-progress-model.js test/quality-progress-model.test.js
  git commit -m "feat: zhuque milestone tiers, verdict and celebrate memory"
  ```

### Task 3: QualityMoment 组件与样式

**Files:**
- Create: `client/quality-moment.jsx`
- Modify:
  - `client/app.jsx`：`QualityPane`，约 3729-3755 行
  - `client/sound-craft.js`
  - `client/styles.css`：`.ws-qprog*` 一段，约 409-417 行

**Interfaces:**
- Consumes: Task 2 的四个导出；`qualityProgress`；`AnimatedNumber({ value, duration })`（mount 后 value 变化才滚动）；`playStampThud()`；`prefersReducedMotion()`。
- Produces:
  - `QualityMoment({ articleId, zhuque })`
  - `sound-craft.js` 新导出 `isCraftSoundOptedIn() → boolean`：localStorage 原值严格等于 `'1'`，且不是 reduced-motion。

**行为：**
- `progress` 和 `milestone` 都为空时不渲染。
- 进度行沿用现有 DOM：轮次、人工特征、修好几段、还剩几段。`line` 取 `milestone?.line || progress?.line`。
- 是否播放：`playing = milestone?.celebrate && !hasCelebrated(articleId, zhuque.lastAt) && !prefersReducedMotion()`。
  - 在 mount 时用 `useState` 初始化器算一次。
  - 算完立刻 `markCelebrated`。
- 播放时：
  - 人工特征 `<b>` 用 `AnimatedNumber`，初值 `human.from`，mount 后的 effect 里设成 `human.to`，`duration` 600。
  - 根节点加 `is-celebrating` class：
    - 墨线 `.ws-qprog-line::before` 用 `transform: scaleX(0→1)`、`transform-origin: left`，400ms，delay 600ms。没有数字可滚时 delay 0。
    - 印章 `.ws-qseal` 动画 `ws-qseal-drop`：colophon stamp-drop 的缩小版，位移和缩放减半，320ms，在墨线之后开始。
  - 大档且 `isCraftSoundOptedIn()` 时，`setTimeout` 到印章开始那一刻调 `playStampThud()`；卸载时清掉计时器。
- 不播放时直接显示终态，印章照样显示（大档）。
- 印章外观：
  - 竖排或单行两到三字的朱文小方印，约 34px，朱红色。
  - 颜色用 colophon 印章所用的变量（实现前在 `styles.css` 里找到并复用），不新造颜色 token。
  - 轻微旋转 -5deg。
- reduced-motion 的 media query 里把 `.ws-qseal` 和墨线动画都设为 none。
- `QualityPane` 的改动：
  - `verdict` 改用 `qualityVerdict({ flagCount, retestCount, zhuque })`。
  - 删掉内联的 `.ws-qprog` 块，换成 `<QualityMoment articleId={article.id} zhuque={zhuque} key={zhuque.lastAt} />`。
  - 删掉不再使用的 `qualityProgress` import。

- [ ] **Step 1:** 实现 `isCraftSoundOptedIn` 和 `client/quality-moment.jsx`，改 `app.jsx` 和 CSS。

- [ ] **Step 2:** 运行 `npm test > .superpowers/sdd/zhuque-pass-moment.log 2>&1; tail -5 .superpowers/sdd/zhuque-pass-moment.log`。
  Expected：全部通过。

- [ ] **Step 3: 浏览器验证**
  - 用 launch 配置 `dsh-xiaoyue-write-flow-dev` 起 dev 服务。
  - 在 `.dev` 里给一篇稿造三种 `zhuque`（先备份原文件，改完重启服务）：
    1. round 1，0 标红，`unmatched: 0`
    2. round 2，小档
    3. `unmatched: 2`
  - 逐一打开质检面板截图，确认：
    - 一稿过：印章落下，墨线写出。
    - 小档：数字从旧值滚到新值。
    - 对不上：显示复测提示，没有印章。
    - 切到别的标签再切回：不重播。
  - 验证完恢复 `.dev` 数据。

- [ ] **Step 4: Commit**

  ```bash
  npm run build
  git add client/quality-moment.jsx client/app.jsx client/sound-craft.js client/styles.css dist/client.js
  git commit -m "feat: celebrate zhuque progress and full-human pass with ink line and seal"
  ```

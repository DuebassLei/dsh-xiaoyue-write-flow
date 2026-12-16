# 复盘第二至第四阶段 Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 让作者用上一篇的例句指导下一篇，记录实际改动，以同口径数据或自评作判断，最后形成可追溯、可撤回的个人写作准则。

**Architecture:** 沿用 insights.json、JsonStore.update 和现有复盘视图。将可重复验证的决策放入无副作用的 ES 模块，宿主校验引用并持久化，React 只负责选择、预览和确认。同步只传作者主动保存的内容，跨篇模型整理和长期技能写入各自独立发布。

**Tech Stack:** Node.js ≥20、ESM、React、esbuild、node:test、node:assert/strict。

---

## 读前说明

依据 [三阶段设计草案](2026-12-14-review-growth-design.md)。本文中的命令、提交和新增文件用于未来实施。现有工作区基于 1046a3d，包含第一阶段未提交文件及另一批已暂存修改。不要从该提交单独开工，那里缺少复盘和选稿器。本文未授权提交现有更改。

### Task 0 · 在含第一阶段的隔离基线上起步

- [ ] 在仓库根执行 `git status --short && git diff --cached --stat`，记录原有修改。确认第一阶段与选稿器已进入实施基线，或在隔离副本带入这些文件。不要清空原索引。
- [ ] 在实施副本执行 `node -v && git status --short`。确认 Node ≥20，依赖与项目锁文件一致。下文的提交命令仅用于已隔离的工作树。
- [ ] 执行 `node --test test/insights.test.js test/review-model.test.js test/insights-context-model.test.js test/cloud-merge.test.js test/today-model.test.js test/writing-style.test.js`。编写日实测 105 通过，0 跳过。记录实际基线。
- [ ] 打开 test/insights.test.js 的 insDeps、insRequest，test/cloud-merge.test.js 的 “4 shared JSONs” 用例，以及 test/draft-home-delete-ui.test.js 的 esbuild + 无头浏览器测试壳。浏览器不可用的跳过项单列，不算通过。

### 依赖与发布切片

| 里程碑 | 必须完成 | 能独立交付的结果 |
| --- | --- | --- |
| 2A | 1–6 | 单次零负担收藏 → 选未发稿带入参考/题材标签 → 写初稿/拟标题/改稿可选带入 → 确认采用，含同步和取消 |
| 2B | 7 | 手选可用后再开同环节/同题材相关参考，默认折叠 |
| 3A | 8–11 | 首周对照、手动自评、冻结判断、提醒与再试，并将新稿尝试与实际改法回流一期 AI 复盘 |
| 3B | 12 | 单篇明细快照口径对照（按导出距发表日龄核验，日龄接近给参考差值，否则仅展原值） |
| 4A | 13–16 | 多篇手选证据（支持缺报告就地补跑）、反例、按题材触发的准则与稿面提醒 |
| 4B | 17、18 可各自延后 | 模型辅助分组、长期指令变更（与现有整体规律写入 skill 收口统一），分别评审 |
| 每次发布 | 末尾检查清单 | 各宿主构建、回归、回退检查 |

### 执行约定

每个勾选框是一项独立操作，目标 2–5 分钟。每个任务先加最小失败用例，再接入实现，最后跑集成和回归。代码块给出可独立运行的最小行为内核。**只粘贴纯函数不能算完成**，还需落实各任务指定的调用点、负例、界面与数据写入。文件冒号后为稳定符号定位。测试块追加到指定文件，共用以下文件头，已有导入不重复写。

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
```

开始任务 1 前执行 `mkdir -p src/review-growth`。新增共享模型统一放 src/review-growth/，保持浏览器可打包，禁止导入存储、宿主和 Node 专用模块。客户端通过相对路径引用。src 已在 npm 包清单中。测试只用合成材料。每次修改宿主用 test/insights.test.js 的临时 Store 跑路由，断言失败后原状态未变。界面断言放 test/review-growth-ui.test.js，复用现有浏览器壳，固定合成数据与假模型，观察 DOM 和请求，不用源码字符串代替交互。

### 共用写入协议

- 延用 insights/experiment 保存原稿来源、动作和目标稿。新建时附稳定 requestId，重试复用。其他操作走 POST insights/growth，体为 { op, payload, range }。成功返回完整 insightsView，复用 client/state.js 的 insightsMutate。读取候选或预览使用独立只读请求，不传给 acceptInsights。
- 在 insightsStore.update 内重新找记录、核对 expectedRevision（缺省旧记录视作 0），成功 revision 加一。无效字段 400，已删除 404，过时 409。拒绝未列出的 op、任意键路径、原型属性和整份客户端快照。失败保留文字，409 重新取最新数据后由人确认。外部模型调用期间不持文件锁。
- 新字段按需初始化。旧实验 result 保留 repeat / observe / stop，旧 action 原样保留。不要用正则从历史文本推测采用或指标。新增集合全部走任务 2 的同步契约，新增写操作先加双端冲突用例。界面读到未知状态按只读展示。

## 第二阶段 · 让收藏进入稿面

### Task 1 · 收藏与稿件引用分离

- 新建 `src/review-growth/references.js`、`test/review-growth-references.test.js`
- 实现 `src/review-growth/references.js`、`src/insights.js`、`src/article-review.js`、`src/host.js`
- 验证 `test/review-growth-references.test.js`、`test/insights.test.js`

- [ ] 在 `test/review-growth-references.test.js` 加入以下测试。

```js
test('G1 收藏与稿件引用分离', async () => {
  const { referenceKey } = await import('../src/review-growth/references.js')
  assert.notEqual(referenceKey('a:b','c'), referenceKey('a','b:c'))
  assert.throws(() => referenceKey('', 'l'))
})
```

- [ ] 执行 `node --test --test-name-pattern="^G1 " test/review-growth-references.test.js`。预期失败，缺少模块或 referenceKey 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/references.js` 创建下面的最小实现。

```js
export function referenceKey(draftId, lessonId) {
  if (![draftId, lessonId].every(x => typeof x === 'string' && x.trim())) throw new TypeError('缺少稿件或收藏')
  return JSON.stringify([draftId, lessonId])
}
```

- [ ] 执行 `node --test test/review-growth-references.test.js`，确认纯函数通过。
- [ ] 在 `test/insights.test.js` 先补下列场景的断言，执行 `node --test test/insights.test.js`，确认失败来自待实现的行为。
- [ ] buildInsights 在返回值增加 savedLessons、draftReferences 和 primaryAttemptByDraft，默认空字典。保留已有的 lessons 作为存储名，避免与 buildDraftContext 中历史结论 lessons 混淆。
- [ ] 在 reviewLessons 之外提取幂等旧收藏迁移，稿面首次读取也可见。删除收藏的同一事务清理关联引用，已独立记录的尝试保留动作，去掉失效例句链接。
- [ ] 在 insights/growth 实现 reference.set，值限定为 pinned / hidden / removed。按当前 store 稿件检查未发表且未归档，验证 lessonId 属于当前工作区。removed 删除键，其他状态仅存 draftId、lessonId、state、revision。
- [ ] 用两个草稿引用同一收藏。隐藏甲、移除乙、重复提交、删除收藏、跨工作区假 ID 各断言一次。检查 JSON 不含引用副本或粘贴全文。
- [ ] 执行 `node --test test/review-growth-references.test.js test/insights.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/references.js test/review-growth-references.test.js src/insights.js src/article-review.js src/host.js test/insights.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): store draft references without duplicating lesson text"
```


### Task 2 · 把新增集合纳入三方合并

- 新建 `src/review-growth/sync.js`、`test/review-growth-sync.test.js`
- 实现 `src/review-growth/sync.js`、`src/cloud-merge.js`
- 验证 `test/review-growth-sync.test.js`、`test/cloud-merge.test.js`

- [ ] 在 `test/review-growth-sync.test.js` 加入以下测试。

```js
test('G2 把新增集合纳入三方合并', async () => {
  const { growthKeys } = await import('../src/review-growth/sync.js')
  assert.ok(growthKeys.includes('draftReferences'))
  assert.equal(new Set(growthKeys).size, growthKeys.length)
})
```

- [ ] 执行 `node --test --test-name-pattern="^G2 " test/review-growth-sync.test.js`。预期失败，缺少模块或 growthKeys 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/sync.js` 创建下面的最小实现。

```js
export const growthKeys = ['draftReferences', 'primaryAttemptByDraft', 'reviewDecisions',
  'reviewEvidence', 'writingPrinciples', 'principleDismissals']
```

- [ ] 执行 `node --test test/review-growth-sync.test.js`，确认纯函数通过。
- [ ] 在 `test/cloud-merge.test.js` 先补下列场景的断言，执行 `node --test test/cloud-merge.test.js`，确认失败来自待实现的行为。
- [ ] 在 INSIGHTS_RESERVED_KEYS 展开 growthKeys。resolveInsightsEntity 遍历三个文档中实际存在的键，调用 mergeKeyedDict(baseDoc?.[key], localDoc[key], remoteDoc[key])，收集 merged，conflict 并入 needsConflictFile。未出现的集合不输出。
- [ ] 为 mergeKeyedDict 增加 `{ preferDeleteOnConflict: true }` 选项（仅用于 `lessons` 与 `reviewEvidence`），解决现有 `threeWayValue` 在“本地删除 vs 远端修改”时复活远端条目的不对称问题。补齐双向并发用例（本地删+远端改、远端删+本地改）：活动集合均保持删除，另一端修改保留在冲突副本并提示核对。读取时过滤悬空引用。
- [ ] 检查 mergeInsightsExperiments 对新字段的保存，确保未知扩展字段往返不被丢弃。构造同一实验一端改实际动作、另一端改关联稿，冲突时禁止把旧采用套在新稿。两端同时指定主尝试时只展示一条并提示冲突。
- [ ] 在 test/cloud-merge.test.js 循环六个集合，分别测试两端新增不同 ID、同 ID 不同内容、单端删除、无新字段旧文档。验证旧 lessonImports 仍可合并。
- [ ] 执行 `node --test test/review-growth-sync.test.js test/cloud-merge.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/sync.js test/review-growth-sync.test.js src/cloud-merge.js test/cloud-merge.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): merge review growth records by stable id"
```


### Task 3 · 选下一篇，保护原稿关联

- 新建 `test/review-growth-ui.test.js`
- 实现 `src/review-growth/references.js`、`client/draft-picker.jsx`、`client/draft-picker-model.js`、`client/article-review.jsx`、`client/state.js`、`src/insights.js`、`client/styles.css`
- 验证 `test/review-growth-references.test.js`、`test/review-growth-ui.test.js`

- [ ] 在 `test/review-growth-references.test.js` 加入以下测试。

```js
test('G3 选下一篇，保护原稿关联', async () => {
  const { targetDrafts } = await import('../src/review-growth/references.js')
  const rows = [{id:'a'}, {id:'b',publishedAt:'2026-12-01'}, {id:'c',archived:true}, {id:'d'}]
  assert.deepEqual(targetDrafts(rows,'a').map(x => x.id), ['d'])
})
```

- [ ] 执行 `node --test --test-name-pattern="^G3 " test/review-growth-references.test.js`。预期失败，缺少模块或 targetDrafts 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/references.js` 追加下面的最小实现。

```js
export function targetDrafts(rows, sourceId) {
  return rows.filter(d => d.id && d.id !== sourceId && !d.publishedAt && !d.archived && !d.matchedKey)
    .sort((a,b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')) || a.id.localeCompare(b.id))
}
```

- [ ] 执行 `node --test test/review-growth-references.test.js`，确认纯函数通过。
- [ ] 在 `test/review-growth-ui.test.js` 先补下列场景的断言，执行 `node --test test/review-growth-ui.test.js`，确认失败来自待实现的行为。
- [ ] 核对 buildInsights.drafts 中绑定、归档、发表字段，将其映射为 matchedKey、archived、publishedAt。宿主写入同样排除本人原稿和已绑定发表记录。
- [ ] DraftPickerDialog 增加 purpose="target"，默认保留原稿模式。新模式复用搜索、键盘、焦点恢复，取消标题相似推荐、解除绑定和自动匹配，采用 targetDrafts 顺序。
- [ ] useLessons.update 成功返回最新列表。书签保持单次点击零负担收藏（不弹窗、不强迫选稿）；SaveLesson 和 LessonShelf 在已收藏态原位提供轻量「带到新稿」，点开目标选稿器选中后直接写入 pinned 参考（不走三选一重表单）。正式创建「写作尝试」仍走「记成写作尝试」或在稿面侧栏提升（任务 4）。
- [ ] client/state.js 导出 mutateGrowth = (op, payload) => insightsMutate('insights/growth', { op, payload })。写入后刷新稿面数据。取消不发请求。旧收藏路由返回数组，不可直接交给 acceptInsights。
- [ ] 浏览器测试空列表、输入关键词、方向键和回车、Esc 返回书签。拦截请求，断言选择目标稿绝不调用 insights/match，原稿绑定保持不变。
- [ ] 执行 `node --test test/review-growth-references.test.js test/review-growth-ui.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/references.js test/review-growth-references.test.js client/draft-picker.jsx client/draft-picker-model.js client/article-review.jsx client/state.js src/insights.js client/styles.css test/review-growth-ui.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): pick a target draft without rematching the source"
```


### Task 4 · 创建主尝试，保留其他计划

- 新建 `src/review-growth/attempts.js`、`test/review-growth-attempts.test.js`
- 实现 `src/review-growth/attempts.js`、`src/host.js`、`src/insights.js`、`client/insights.jsx`、`client/article-review.jsx`、`client/state.js`
- 验证 `test/review-growth-attempts.test.js`、`test/insights.test.js`、`test/review-growth-ui.test.js`

- [ ] 在 `test/review-growth-attempts.test.js` 加入以下测试。

```js
test('G4 创建主尝试，保留其他计划', async () => {
  const { newAttemptFields } = await import('../src/review-growth/attempts.js')
  assert.equal(newAttemptFields('w','reads7').adoption,'pending')
  assert.throws(() => newAttemptFields('w','totalLikes'))
})
```

- [ ] 执行 `node --test --test-name-pattern="^G4 " test/review-growth-attempts.test.js`。预期失败，缺少模块或 newAttemptFields 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/attempts.js` 创建下面的最小实现。

```js
export function newAttemptFields(methodId, primaryMetric = null) {
  if (!methodId || ![null,'reads7','shareRate','completion','openRate','duration'].includes(primaryMetric))
    throw new TypeError('无效写法或观察指标')
  return { methodId, primaryMetric, adoption:'pending', actual:'', revision:1 }
}
```

- [ ] 执行 `node --test test/review-growth-attempts.test.js`，确认纯函数通过。
- [ ] 在 `test/insights.test.js`、`test/review-growth-ui.test.js` 先补下列场景的断言，执行 `node --test test/insights.test.js test/review-growth-ui.test.js`，确认失败来自待实现的行为。
- [ ] 先将 `src/host.js` 更新 `experiments` 的构造改为展开 `{ ...(existing ?? {}), ... }` 保留未知字段（替代现有白名单重建），补一则旧端/新端未知字段往返断言。再扩展 insights/experiment：服务端创建 methodId，来自收藏时按 lessonId 找已有写法，再试时从前次记录继承。requestId 相同且载荷相同返回原记录，载荷不同拒绝。保留 sourceKey 与 sourceArticleKey 两条来源路径。
- [ ] 保存 action 仍限制 300 字，新增 part、lessonId、primaryMetric 分字段。NextTry 把计划正文与指标分开传给 ExperimentCard，无明细可选暂不观察，旧版 action 不拆。
- [ ] 将 ExperimentCard 可编辑表单抽为同文件共用组件，同时在稿面侧栏的参考原句上支持「设为本篇尝试」。已有主计划则显示「保留原计划」「改为本次重点」。更换只写 primaryAttemptByDraft[draftId]，旧计划保留，取消不写。创建与主计划选择同一事务完成。
- [ ] 测试连点保存只有一条，换重点后两条均存在。拒绝跨稿主键。换目标稿时清除原主指针、采用确认和活动结论，历史快照不删。
- [ ] 执行 `node --test test/review-growth-attempts.test.js test/insights.test.js test/review-growth-ui.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/attempts.js test/review-growth-attempts.test.js src/host.js src/insights.js client/insights.jsx client/article-review.jsx client/state.js test/insights.test.js test/review-growth-ui.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): create one primary writing attempt per draft"
```


### Task 5 · 稿面题材、原句与初稿/标题/改稿安全带入

- 实现 `src/review-growth/references.js`、`src/article.js`、`src/host.js`、`src/insights.js`、`client/insights-context-model.js`、`client/insights-context.jsx`、`client/app.jsx`、`client/styles.css`
- 验证 `test/review-growth-references.test.js`、`test/insights-context-model.test.js`、`test/insights.test.js`、`test/review-growth-ui.test.js`

- [ ] 在 `test/review-growth-references.test.js` 加入以下测试。

```js
test('G5 稿面原句与安全带入对话', async () => {
  const { seedText } = await import('../src/review-growth/references.js')
  assert.equal(seedText('未发草稿','试试看','cancel'),'未发草稿')
  assert.equal(seedText('原文  ','试试看','append'),'原文  \n\n试试看')
})
```

- [ ] 执行 `node --test --test-name-pattern="^G5 " test/review-growth-references.test.js`。预期失败，缺少模块或 seedText 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/references.js` 追加下面的最小实现。

```js
export function seedText(current, incoming, choice) {
  if (choice !== 'append') return current
  return current ? current + '\n\n' + incoming : incoming
}
```

- [ ] 执行 `node --test test/review-growth-references.test.js`，确认纯函数通过。
- [ ] 在 `test/insights-context-model.test.js`、`test/insights.test.js`、`test/review-growth-ui.test.js` 先补下列场景的断言，执行 `node --test test/insights-context-model.test.js test/insights.test.js test/review-growth-ui.test.js`，确认失败来自待实现的行为。
- [ ] 为未发表稿增加轻量题材标签 `reviewTopic`（≤40 字，与现有 400 字写作提纲 `article.topic` 独立）：在 `src/host.js` 支持读写，稿面侧栏提供复用 `detail.topic` 词库的一键点选/输入；发表后导入单篇明细并关联稿件时，双方缺失一侧自动双向补齐。
- [ ] buildDraftContext 在旧的空值提前返回前解析当前稿 pinned 引用。只有收藏也能出卡；主尝试第一，原句默认两条，更多可展开，历史结论和同题材开头收进更多参考。无记录保持 null。
- [ ] InsightsContextCard 增加「从收藏挑一句」，按环节过滤，旧条目标通用。显示来源、原句、移除和本篇隐藏。窄栏上下排，长句可展开，按钮有键盘焦点。
- [ ] 给复盘 chatDraftSeed 增加 kind、draftId、action、可移除的 quote。client/app.jsx 消费 seed 时先核对当前稿，有未发内容先显示追加或取消。仅确认后合成文本，例句标明只参考写法、不得搬用数字。保留原段落 seed 行为。
- [ ] 在写初稿（`draft`）与拟标题（`titles`）面板增加可选勾选「带上本篇想试」，勾选前明文展示将带入的改法且允许编辑或取消，绝不静默注入。
- [ ] 浏览器断言追加保留空格和换行，取消保持原文，切稿后迟到的 seed 被丢弃，发送前可删例句；初稿/拟标题未勾选时不带入，勾选后请求体携带明文改法。点击带入不发模型请求、不确认采用。
- [ ] 执行 `node --test test/review-growth-references.test.js test/insights-context-model.test.js test/insights.test.js test/review-growth-ui.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/references.js test/review-growth-references.test.js src/article.js src/host.js src/insights.js client/insights-context-model.js client/insights-context.jsx client/app.jsx client/styles.css test/insights-context-model.test.js test/insights.test.js test/review-growth-ui.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): add draft topic tag and opt-in context for draft, titles, and chat"
```


### Task 6 · 实际采用、撤销与未试

- 实现 `src/review-growth/attempts.js`、`src/host.js`、`client/insights-context.jsx`、`client/insights.jsx`、`client/today-model.js`
- 验证 `test/review-growth-attempts.test.js`、`test/insights.test.js`、`test/today-model.test.js`、`test/review-growth-ui.test.js`

- [ ] 在 `test/review-growth-attempts.test.js` 加入以下测试。

```js
test('G6 实际采用、撤销与未试', async () => {
  const { recordUse } = await import('../src/review-growth/attempts.js')
  const row={draftId:'d',revision:1}
  assert.equal(recordUse(row,'used',' 先写实测 ').actual,'先写实测')
  assert.equal(recordUse(row,'skipped','').adoption,'skipped')
  assert.throws(()=>recordUse({},'used',''))
})
```

- [ ] 执行 `node --test --test-name-pattern="^G6 " test/review-growth-attempts.test.js`。预期失败，缺少模块或 recordUse 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/attempts.js` 追加下面的最小实现。

```js
export function recordUse(row, adoption, actual = '') {
  if (!row.draftId || !['pending','used','skipped'].includes(adoption) ||
      typeof actual !== 'string' || actual.trim().length > 300) throw new TypeError('采用信息有误')
  return { ...row, adoption, actual:adoption === 'used' ? actual.trim() : '', revision:(row.revision ?? 0)+1 }
}
```

- [ ] 执行 `node --test test/review-growth-attempts.test.js`，确认纯函数通过。
- [ ] 在 `test/insights.test.js`、`test/today-model.test.js`、`test/review-growth-ui.test.js` 先补下列场景的断言，执行 `node --test test/insights.test.js test/today-model.test.js test/review-growth-ui.test.js`，确认失败来自待实现的行为。
- [ ] 实现 attempt.use，验证实验、draftId、版本与来源。used 可只确认计划，也能补充实际改法。pending 表示撤销。已判断的尝试先提示重新打开，保留旧判断。
- [ ] 在稿面和复盘共用「我已采用」「实际有变」「本次没试」「撤销」。保存失败保持输入，可离线操作本地数据；已发表稿从复盘补录。跳过只结束本次提醒。
- [ ] 今日台排除 skipped，旧记录没有 adoption 不自动赋为 used。导入、发布、复制、生成、关闭对话均不能触发 attempt.use。
- [ ] 用无明细的粘贴稿从收藏走到手写采用，刷新并再次打开。断言原句仍在、成功提示保留、未调用模型、跨端旧 revision 返回 409。通过后执行 2A 发布检查。
- [ ] 执行 `node --test test/review-growth-attempts.test.js test/insights.test.js test/today-model.test.js test/review-growth-ui.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/attempts.js test/review-growth-attempts.test.js src/host.js client/insights-context.jsx client/insights.jsx client/today-model.js test/insights.test.js test/today-model.test.js test/review-growth-ui.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): record explicit adoption independently of model actions"
```


### Task 7 · 可选的相关参考

- 实现 `src/review-growth/references.js`、`src/article-review.js`、`client/insights-context-model.js`、`client/insights-context.jsx`
- 验证 `test/review-growth-references.test.js`、`test/insights-context-model.test.js`

- [ ] 在 `test/review-growth-references.test.js` 加入以下测试。

```js
test('G7 可选的相关参考', async () => {
  const { suggestLessons } = await import('../src/review-growth/references.js')
  const rows=[{id:'a',part:'开头',topic:'工具'},{id:'b',part:'开头',topic:'职场'}]
  assert.deepEqual(suggestLessons(rows,'开头','工具',new Set(['a'])).map(x=>x.id),['b'])
  assert.deepEqual(suggestLessons(rows,'','工具',new Set()),[])
})
```

- [ ] 执行 `node --test --test-name-pattern="^G7 " test/review-growth-references.test.js`。预期失败，缺少模块或 suggestLessons 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/references.js` 追加下面的最小实现。

```js
export function suggestLessons(rows, part, topic, excluded) {
  if (!part) return []
  const match = x => Number(Boolean(topic) && x.topic === topic)
  return rows.filter(x=>x.part === part && !excluded.has(x.id))
    .sort((a,b)=>match(b)-match(a) || String(b.savedAt ?? '').localeCompare(String(a.savedAt ?? '')) || a.id.localeCompare(b.id))
    .slice(0,2)
}
```

- [ ] 执行 `node --test test/review-growth-references.test.js`，确认纯函数通过。
- [ ] 在 `test/insights-context-model.test.js` 先补下列场景的断言，执行 `node --test test/insights-context-model.test.js`，确认失败来自待实现的行为。
- [ ] 只为新收藏写 savedAt，旧记录不伪造时间。题材读取未发表稿的 `reviewTopic`（任务 5）或关联来源的 `detail.topic`，未知不猜。
- [ ] 按来源加原句去重，排除已手选、隐藏、同写法最近结论为 stop 的记录。默认只显示手选，点「更多参考」才展示建议；总预览不超过两条。
- [ ] 验证标签未知、同环节不同题材、同一来源重复例句和隐藏后刷新。排序不得读取阅读量。若 2A 走查没有主动找例句的需求，本项延后。
- [ ] 执行 `node --test test/review-growth-references.test.js test/insights-context-model.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/references.js test/review-growth-references.test.js src/article-review.js client/insights-context-model.js client/insights-context.jsx test/insights-context-model.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): offer optional references by writing section"
```


## 第三阶段 · 让同口径数据支持作者判断

### Task 8 · 统一首七天对照与缺失原因

- 新建 `src/review-growth/comparison.js`、`test/review-growth-comparison.test.js`
- 实现 `src/review-growth/comparison.js`、`client/review-model.js`、`client/article-score.js`
- 验证 `test/review-growth-comparison.test.js`、`test/review-model.test.js`

- [ ] 在 `test/review-growth-comparison.test.js` 加入以下测试。

```js
test('G8 统一首七天对照与缺失原因', async () => {
  const { compareWeek } = await import('../src/review-growth/comparison.js')
  const d={publishedAt:'2026-12-29', daily:Array.from({length:7},(_,i)=>({
    date:new Date(Date.UTC(2026,11,29+i)).toISOString().slice(0,10),channel:'全部',reads:10,shares:1}))}
  assert.equal(compareWeek(d,d,'shareRate').delta,0)
  assert.equal(compareWeek(d,{...d,daily:d.daily.slice(1)},'reads7').reason,'新稿缺首周数据')
  assert.equal(compareWeek(d,d,'completion').delta,null)
})
```

- [ ] 执行 `node --test --test-name-pattern="^G8 " test/review-growth-comparison.test.js`。预期失败，缺少模块或 compareWeek 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/comparison.js` 创建下面的最小实现。

```js
import { articleWindow } from '../../client/article-score.js'
export function compareWeek(a,b,metric) {
  const read = d => d?.publishedAt && Array.isArray(d.daily) ? articleWindow(d,7) : null
  const left=read(a), right=read(b)
  const key=metric==='reads7'?'reads':metric==='shareRate'?'shareRate':null
  const before=key ? left?.[key] ?? null : null
  const after=key ? right?.[key] ?? null : null
  const reason=!key?'统计时段待核对':!left?'原稿缺首周数据':!right?'新稿缺首周数据':
    before==null || after==null?'分享数据缺失或阅读为零':null
  return {before,after,reason,delta:reason ? null : after-before}
}
```

- [ ] 执行 `node --test test/review-growth-comparison.test.js`，确认纯函数通过。
- [ ] 在 `test/review-model.test.js` 先补下列场景的断言，执行 `node --test test/review-model.test.js`，确认失败来自待实现的行为。
- [ ] 沿用 articleWindow 的发表日及其后六个自然日。新增缺日说明函数列出双方缺失日期；同一天多个全部渠道行先校验唯一性，有冲突不算差值。不修改已有统计口径。
- [ ] 从 experimentProgress 提取共享的来源和目标稿选择逻辑，核对 articleKey、draftId、发表先后和同稿排除。按明确绑定和最新导入选目标，发生歧义要求手选。纯计算结果给前端与宿主复用。
- [ ] 测试跨月跨年、正常零阅读、缺分享、缺一天、同稿、多个候选、其他渠道混入。比例差保存小数，展示时乘 100 并标「个百分点」，阅读量用绝对差。
- [ ] 执行 `node --test test/review-growth-comparison.test.js test/review-model.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/comparison.js test/review-growth-comparison.test.js client/review-model.js client/article-score.js test/review-model.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): compare complete publication windows without filling gaps"
```


### Task 9 · 让今日台和复盘使用同一状态

- 新建 `src/review-growth/progress.js`、`test/review-growth-progress.test.js`
- 实现 `src/review-growth/progress.js`、`client/review-model.js`、`client/review-patterns.jsx`、`client/today-model.js`、`client/insights.jsx`
- 验证 `test/review-growth-progress.test.js`、`test/today-model.test.js`、`test/review-model.test.js`

- [ ] 在 `test/review-growth-progress.test.js` 加入以下测试。

```js
test('G9 让今日台和复盘使用同一状态', async () => {
  const { progressCode } = await import('../src/review-growth/progress.js')
  const x={draftId:'d',adoption:'used'}
  assert.equal(progressCode(x,true,false),'missing')
  assert.equal(progressCode({...x,adoption:'skipped'},true,true),'skipped')
  assert.equal(progressCode({...x,result:'observe'},true,true),'judged')
})
```

- [ ] 执行 `node --test --test-name-pattern="^G9 " test/review-growth-progress.test.js`。预期失败，缺少模块或 progressCode 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/progress.js` 创建下面的最小实现。

```js
export function progressCode(x,published,comparable) {
  if(x.result) return 'judged'
  if(x.adoption==='skipped') return 'skipped'
  if(!x.draftId) return 'unlinked'
  if(x.adoption!=='used') return 'confirm'
  if(!published) return 'waiting'
  return comparable ? 'ready' : 'missing'
}
```

- [ ] 执行 `node --test test/review-growth-progress.test.js`，确认纯函数通过。
- [ ] 在 `test/today-model.test.js`、`test/review-model.test.js` 先补下列场景的断言，执行 `node --test test/today-model.test.js test/review-model.test.js`，确认失败来自待实现的行为。
- [ ] 把状态映射到已判断、本次没试、待关联、待确认、待发表、待补数据、可以对照。发表依据取新稿发表标记或明确绑定的已发记录。稿件不存在时单列重新关联。旧版有结论保持原样，未确认不推断采用。
- [ ] today-model.collectToday 与 experimentProgress 共用上述函数，仅 ready 提醒。旧版提醒测试明确区分已采用和未确认。没有主指标时允许展示可用背景数据，记录自评，不擅自选主指标。
- [ ] 点击今日台定位 experimentId。client/insights.jsx 打开详情前记住范围、展开行、焦点和滚动位置，返回后恢复；来源明细缺失时展开列表里的对应尝试。
- [ ] 覆盖七种状态、目标稿删除和切换时间范围。确认 observe 和 skipped 不重复进今日台。
- [ ] 执行 `node --test test/review-growth-progress.test.js test/today-model.test.js test/review-model.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/progress.js test/review-growth-progress.test.js client/review-model.js client/review-patterns.jsx client/today-model.js client/insights.jsx test/today-model.test.js test/review-model.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): share experiment progress between today and review"
```


### Task 10 · 保存判断与不可变快照

- 新建 `src/review-growth/decisions.js`、`test/review-growth-decisions.test.js`
- 实现 `src/review-growth/decisions.js`、`src/host.js`、`src/insights.js`、`src/cloud-merge.js`
- 验证 `test/review-growth-decisions.test.js`、`test/insights.test.js`、`test/cloud-merge.test.js`

- [ ] 在 `test/review-growth-decisions.test.js` 加入以下测试。

```js
test('G10 保存判断与不可变快照', async () => {
  const { decisionSnapshot } = await import('../src/review-growth/decisions.js')
  const x={id:'e',adoption:'used',actual:'首段放结果',primaryMetric:'reads7'}
  const pair={before:3,after:7,delta:4}
  const record=decisionSnapshot(x,pair,'repeat','再试一次')
  pair.after=99
  assert.equal(record.pair.after,7)
  assert.equal(decisionSnapshot(x,null,'observe','等明细').basis,'self')
})
```

- [ ] 执行 `node --test --test-name-pattern="^G10 " test/review-growth-decisions.test.js`。预期失败，缺少模块或 decisionSnapshot 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/decisions.js` 创建下面的最小实现。

```js
export function decisionSnapshot(x,pair,result,reason) {
  if(x.adoption!=='used' || !['repeat','observe','stop'].includes(result) ||
     typeof reason!=='string' || reason.length>500) throw new TypeError('请检查本次判断')
  const measured=Boolean(x.primaryMetric) && Number.isFinite(pair?.delta)
  return structuredClone({experimentId:x.id,methodId:x.methodId ?? null,
    action:x.action,actual:x.actual || x.action,primaryMetric:x.primaryMetric ?? null,
    result,reason:reason.trim(),basis:measured?'data':'self',pair:measured?pair:null})
}
```

- [ ] 执行 `node --test test/review-growth-decisions.test.js`，确认纯函数通过。
- [ ] 在 `test/insights.test.js`、`test/cloud-merge.test.js` 先补下列场景的断言，执行 `node --test test/insights.test.js test/cloud-merge.test.js`，确认失败来自待实现的行为。
- [ ] 实现 decision.save。服务端从同一份状态重算比较，显式选择自评时传 null。拒绝客户端伪造数字，检查 expectedRevision、previousId、两份来源版本和未变的主指标。保存前数字变化返回 409。
- [ ] 新增 reviewDecisions[id]，记录来源键、目标发表键、稿件 ID、题材、两组窗口、其他变化、作出时间及 previousId。experiment.result 与 activeDecisionId 在同一事务更新。旧保存路径不得绕过新实验的采用校验。
- [ ] decision.reopen 仅清空活动指针和 result。历史判断只追加。重导后根据窗口和数值差异标注过时，单纯导入时间变化不标。并发分叉保留两条记录，未确认哪条生效前暂不计入规律。
- [ ] 给现有路由用例注入假数字、重复 requestId、旧版本和新导入。读回文件验证原始快照未变、无模型调用。
- [ ] 执行 `node --test test/review-growth-decisions.test.js test/insights.test.js test/cloud-merge.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/decisions.js test/review-growth-decisions.test.js src/host.js src/insights.js src/cloud-merge.js test/insights.test.js test/cloud-merge.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): freeze author decisions with server calculated evidence"
```


### Task 11 · 展开对照、再试与回流一期 AI 深度复盘

- 实现 `src/review-growth/decisions.js`、`src/article-review.js`、`client/insights.jsx`、`client/review-patterns.jsx`、`client/styles.css`、`client/state.js`、`src/host.js`
- 验证 `test/review-growth-decisions.test.js`、`test/review-growth-ui.test.js`、`test/insights.test.js`

- [ ] 在 `test/review-growth-decisions.test.js` 加入以下测试。

```js
test('G11 展开对照、继续观察与再试', async () => {
  const { retryPlan } = await import('../src/review-growth/decisions.js')
  const old={id:'e',methodId:'m',action:'短开头',result:'repeat',draftId:'old',primaryMetric:'reads7'}
  const next=retryPlan(old)
  assert.equal(next.methodId,'m')
  assert.equal(next.draftId,null)
  assert.equal(next.result,null)
})
```

- [ ] 执行 `node --test --test-name-pattern="^G11 " test/review-growth-decisions.test.js`。预期失败，缺少模块或 retryPlan 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/decisions.js` 追加下面的最小实现。

```js
export function retryPlan(x) {
  return {methodId:x.methodId ?? x.id, previousExperimentId:x.id, action:x.action,
    primaryMetric:x.primaryMetric ?? null, part:x.part ?? '',draftId:null,
    adoption:'pending',actual:'',result:null}
}
```

- [ ] 执行 `node --test test/review-growth-decisions.test.js`，确认纯函数通过。
- [ ] 在 `test/review-growth-ui.test.js`、`test/insights.test.js` 先补下列场景的断言，执行 `node --test test/review-growth-ui.test.js test/insights.test.js`，确认失败来自待实现的行为。
- [ ] 在 ExperimentCard 已保存态依次呈现计划、实际改动、主指标、辅助项、其他变动、作者判断。缺数据具体列出缺哪篇、哪天，保留自评入口。窄屏每项原稿和新稿上下对齐。
- [ ] 接入 decision.save 和 decision.reopen，支持旧快照与现值切换。保存失败保留理由、焦点和展开状态。继续观察放入可展开列表，到此为止停止主动推荐，保留历史记录。
- [ ] 再试先产生内存草稿。确认新目标稿后才提交，由宿主核验 previousExperimentId 并继承 methodId，强制用户明确选用上一篇还是原始基线。取消不新增任务。对旧记录首次再试将原 id 固定为 methodId。
- [ ] 打通闭环回流：`src/article-review.js` 的 `sourceFor` 在新稿已关联且存在 `adoption === 'used'` 的写作尝试时，把「原定尝试 `action` + 作者实际做法 `actual`」放入传给模型的 JSON 上下文（并纳入 `version` 计算），并在 system 提示中要求对照正文核查该改法是否落地，但仍禁止凭单篇数据断言因果。
- [ ] 走查原稿分享比例 5.92%、新稿 5.40%，界面显示 −0.52 个百分点。不能出现因果断言。保存、重导、再试、取消以及新稿一期复盘收到尝试上下文逐一断言。通过后执行 3A 发布检查。
- [ ] 执行 `node --test test/review-growth-decisions.test.js test/review-growth-ui.test.js test/insights.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/decisions.js test/review-growth-decisions.test.js src/article-review.js client/insights.jsx client/review-patterns.jsx client/styles.css client/state.js src/host.js test/review-growth-ui.test.js test/insights.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): review measured changes, retry decisions, and feed attempt context to article review"
```


### Task 12 · 单篇明细快照口径对照（导出日龄核验）

- 实现 `src/review-growth/comparison.js`、`src/insights.js`、`client/insights.jsx`、`client/review-model.js`
- 验证 `test/review-growth-comparison.test.js`、`test/insights.test.js`、`test/review-model.test.js`

- [ ] 在 `test/review-growth-comparison.test.js` 加入以下测试。

```js
test('G12 单篇明细快照口径对照', async () => {
  const { snapshotDifference } = await import('../src/review-growth/comparison.js')
  const a={value:0.1134,definition:'completion',ageDays:9}
  assert.equal(snapshotDifference(a,{...a,ageDays:5}).delta,null)
  assert.equal(snapshotDifference(a,{...a,ageDays:15}).delta,null)
  const ok=snapshotDifference(a,{...a,value:0.1402,ageDays:10})
  assert.equal((ok.delta*100).toFixed(2),'2.68')
  assert.equal(ok.basis,'snapshot')
})
```

- [ ] 执行 `node --test --test-name-pattern="^G12 " test/review-growth-comparison.test.js`。预期失败，缺少模块或 snapshotDifference 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/comparison.js` 追加下面的最小实现。

```js
export function snapshotDifference(a,b) {
  if (![a,b].every(x => x?.definition && Number.isFinite(x.value)))
    return { before:a?.value ?? null, after:b?.value ?? null, delta:null, basis:'snapshot', reason:'缺少指标快照' }
  if (a.definition !== b.definition)
    return { before:a.value, after:b.value, delta:null, basis:'snapshot', reason:'指标口径不一致' }
  if (![a.ageDays,b.ageDays].every(n => Number.isInteger(n) && n >= 0))
    return { before:a.value, after:b.value, delta:null, basis:'snapshot', reason:'缺少发表日或导出日龄' }
  if (a.ageDays < 7 || b.ageDays < 7)
    return { before:a.value, after:b.value, delta:null, basis:'snapshot', reason:'明细未满发表后 7 天，暂不算差值' }
  if (Math.abs(a.ageDays - b.ageDays) > 3)
    return { before:a.value, after:b.value, delta:null, basis:'snapshot', reason:'导出时机相差较大，不计算差值' }
  return { before:a.value, after:b.value, delta:b.value - a.value, basis:'snapshot', reason:null }
}
```

- [ ] 执行 `node --test test/review-growth-comparison.test.js`，确认纯函数通过。
- [ ] 在 `test/insights.test.js`、`test/review-model.test.js` 先补下列场景的断言，执行 `node --test test/insights.test.js test/review-model.test.js`，确认失败来自待实现的行为。
- [ ] 针对打开率、完读率和平均停留，在宿主根据单篇明细趋势末日（`detail.window.to`）与发表日计算导出日龄 `ageDays`（绝不假装为首七天口径，也禁止用逐日阅读表推算完读率）。两篇均满 7 天且日龄差 ≤ 3 天时输出 `basis: 'snapshot'` 与带「参考」标记的差值；日龄缺失、未满 7 天或相差 > 3 天时保留两张原始快照并显示对应原因，不自动换主指标。
- [ ] 前端对照表清晰分层展示「首七天同口径」（阅读、分享比例）与「单篇明细快照」（完读率、打开率、平均停留，显式标注原稿/新稿各自导出日龄，如「第 9 天快照 vs 第 10 天快照」）。判断快照同步冻结双方的 `ageDays` 与 `basis`。
- [ ] 前端、判断快照和今日台共用同一比较器。停留时间用秒，比例用百分点。测试零值、未满 7 天、日龄相差 3 天（边界通过）与 4 天（拒绝算差）、缺少发表日、不同指标定义。
- [ ] 执行 `node --test test/review-growth-comparison.test.js test/insights.test.js test/review-model.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/comparison.js test/review-growth-comparison.test.js src/insights.js client/insights.jsx client/review-model.js test/insights.test.js test/review-model.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): compare single-article rate snapshots by verified export age"
```


## 第四阶段 · 从多篇证据沉淀个人准则

### Task 13 · 生成本机跨篇候选与保留证据

- 新建 `src/review-growth/evidence.js`、`test/review-growth-evidence.test.js`
- 实现 `src/review-growth/evidence.js`、`src/article-review.js`、`src/host.js`、`src/insights.js`
- 验证 `test/review-growth-evidence.test.js`、`test/insights.test.js`

- [ ] 在 `test/review-growth-evidence.test.js` 加入以下测试。

```js
test('G13 生成本机跨篇候选与保留证据', async () => {
  const { uniqueEvidence } = await import('../src/review-growth/evidence.js')
  const a={articleKey:'a',part:'开头',decision:'优化',createdAt:'2026-12-01'}
  assert.equal(uniqueEvidence([a,a,{...a,articleKey:'b',decision:'核对'}]).length,1)
  assert.equal(uniqueEvidence([{...a,dataStale:true}]).length,1)
  assert.equal(uniqueEvidence([{...a,textStale:true}]).length,0)
})
```

- [ ] 执行 `node --test --test-name-pattern="^G13 " test/review-growth-evidence.test.js`。预期失败，缺少模块或 uniqueEvidence 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/evidence.js` 创建下面的最小实现。

```js
export function uniqueEvidence(rows) {
  const seen=new Map()
  for (const row of [...rows].sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)))) {
    if(!row.articleKey || row.textStale || !['保留','优化','重写'].includes(row.decision)) continue
    const id=JSON.stringify([row.articleKey,row.part])
    if(!seen.has(id)) seen.set(id,row)
  }
  return [...seen.values()]
}
```

- [ ] 执行 `node --test test/review-growth-evidence.test.js`，确认纯函数通过。
- [ ] 在 `test/insights.test.js` 先补下列场景的断言，执行 `node --test test/insights.test.js`，确认失败来自待实现的行为。
- [ ] 现有缓存按哈希定位。给新缓存显式保存 `articleKey`、`mode`，旧缓存通过现有文章键和模式计算 id 映射，不还原缺失事实。严格区分 **`textStale`（正文已变，引文失效，剔除）** 与 **`dataStale`（仅统计数据更新，5 条文字批注仍有效，保留参与 90 天跨篇统计）**。单独实现只读 `insights/growth-candidates`，返回本机可用候选、已同步摘录及「尚未生成复盘的文章列表（支持前端就地补跑）」，不自动触发模型请求。
- [ ] 先按文章选一份有效文本报告，作者指定版本优先，默认最新；多版本不能混拼。只有数据报告、缺标识、失效、核对、已淘汰分别计数。文章进入总分母按独立发表键计数，正文和标题可各留一条。
- [ ] evidence.keep 按报告版本和批注位置在宿主取原句，保存至 reviewEvidence，含出处、环节、短引文、作者标签和支持或例外标记。限制短引文 200 字，超长请作者选连续片段。删除时保留准则但标来源缺失。
- [ ] 测试报告重复五次、同稿不同模式、当前正文改变、缓存淘汰、另一端无缓存，确认选中的短摘录仍可读，本机未收藏内容不进入同步。
- [ ] 执行 `node --test test/review-growth-evidence.test.js test/insights.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/evidence.js test/review-growth-evidence.test.js src/article-review.js src/host.js src/insights.js test/insights.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): select traceable excerpts from local article reviews"
```


### Task 14 · 按独立发表稿计算写法证据

- 实现 `src/review-growth/evidence.js`、`src/insights.js`、`client/review-patterns.jsx`
- 验证 `test/review-growth-evidence.test.js`、`test/insights.test.js`、`test/review-model.test.js`

- [ ] 在 `test/review-growth-evidence.test.js` 加入以下测试。

```js
test('G14 按独立发表稿计算写法证据', async () => {
  const { methodCounts } = await import('../src/review-growth/evidence.js')
  const x={targetKey:'a',adoption:'used',result:'repeat',basis:'self'}
  const c=methodCounts([x,x,{...x,targetKey:'b'},{...x,targetKey:'c',result:'stop'}])
  assert.deepEqual(c,{used:3,repeat:2,measured:0,invite:true})
})
```

- [ ] 执行 `node --test --test-name-pattern="^G14 " test/review-growth-evidence.test.js`。预期失败，缺少模块或 methodCounts 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/evidence.js` 追加下面的最小实现。

```js
export function methodCounts(rows) {
  const byTarget=new Map()
  for (const x of rows) if(x.targetKey && x.adoption==='used' && !x.conflict && !byTarget.has(x.targetKey))
    byTarget.set(x.targetKey,x)
  const items=[...byTarget.values()]
  const repeat=items.filter(x=>x.result==='repeat').length
  return {used:items.length,repeat,measured:items.filter(x=>x.basis==='data').length,
    invite:items.length>=3 && repeat>=2}
}
```

- [ ] 执行 `node --test test/review-growth-evidence.test.js`，确认纯函数通过。
- [ ] 在 `test/insights.test.js`、`test/review-model.test.js` 先补下列场景的断言，执行 `node --test test/insights.test.js test/review-model.test.js`，确认失败来自待实现的行为。
- [ ] 以最新有效发表日为默认范围终点，最近 90 个自然日含首尾，显示起止日期，独立于复盘页 7、30、全部筛选。允许自定义和同题材。只有已确认匹配的发表稿可当 targetKey。
- [ ] 先按 methodId 分组，构造每个新稿的当前采用记录，左连接活动判断，未判断也计采用。按当前版本优先，分叉待确认记录剔除。同一新稿多次判断不能重复计数。
- [ ] 批注路径单独按作者确认的标签和环节统计，支持文章达到 3 篇才显示「反复出现」。缺批注不能算例外。列出自评次数、反对记录和覆盖范围；达到门槛只邀请，不启用准则。
- [ ] 测试边界 2/3 篇、1/2 次再试、同一原稿对应三篇新稿、三次使用同一新稿、午夜边界、题材未知和手动纠正归组。
- [ ] 执行 `node --test test/review-growth-evidence.test.js test/insights.test.js test/review-model.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/evidence.js test/review-growth-evidence.test.js src/insights.js client/review-patterns.jsx test/insights.test.js test/review-model.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): count independent published drafts and counterexamples"
```


### Task 15 · 整体规律里的手选与反例

- 新建 `client/review-methods.jsx`
- 实现 `src/review-growth/evidence.js`、`client/review-patterns.jsx`、`client/review-methods.jsx`、`client/styles.css`、`client/state.js`、`src/host.js`
- 验证 `test/review-growth-evidence.test.js`、`test/review-growth-ui.test.js`

- [ ] 在 `test/review-growth-evidence.test.js` 加入以下测试。

```js
test('G15 整体规律里的手选与反例', async () => {
  const { evidenceSides } = await import('../src/review-growth/evidence.js')
  const rows=[{id:'a',side:'support'},{id:'b',side:'exception'},{id:'c'}]
  assert.deepEqual(evidenceSides(rows),{support:['a'],exception:['b']})
})
```

- [ ] 执行 `node --test --test-name-pattern="^G15 " test/review-growth-evidence.test.js`。预期失败，缺少模块或 evidenceSides 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/evidence.js` 追加下面的最小实现。

```js
export function evidenceSides(rows) {
  const ids=side=>rows.filter(x=>x.side===side).map(x=>x.id)
  return {support:ids('support'),exception:ids('exception')}
}
```

- [ ] 执行 `node --test test/review-growth-evidence.test.js`，确认纯函数通过。
- [ ] 在 `test/review-growth-ui.test.js` 先补下列场景的断言，执行 `node --test test/review-growth-ui.test.js`，确认失败来自待实现的行为。
- [ ] 新建 client/review-methods.jsx，在 Patterns 中挂载「我的写法」。即使原有整体规律样本不足也能进入。首屏只突出一条观察，显示独立篇数、日期范围、排除原因，来源不足时只显示手动入口。
- [ ] 回看多篇按选文、确认短句、手动归组、核对例外四步展开。手选分组持久化到证据标签，支持拆分、合并和撤销。未选择不发送，切范围后旧请求不得覆盖新选择。
- [ ] 展开按经常出现、例外、我试过什么排序。每行两行摘录，显示稿件类型及日期。原报告不存在时显示留存摘录；已删除只显示来源缺失。
- [ ] 验证不加载任何模型也能完成归组。模拟 8 篇中 3 篇支持、2 篇例外，其余 3 篇不定，检查分母、键盘返回、窄屏、重新打开后的标签。
- [ ] 执行 `node --test test/review-growth-evidence.test.js test/review-growth-ui.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/evidence.js test/review-growth-evidence.test.js client/review-patterns.jsx client/review-methods.jsx client/styles.css client/state.js src/host.js test/review-growth-ui.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): review writing patterns alongside explicit exceptions"
```


### Task 16 · 可暂停的个人准则

- 新建 `src/review-growth/principles.js`、`test/review-growth-principles.test.js`
- 实现 `src/review-growth/principles.js`、`src/host.js`、`src/insights.js`、`client/review-methods.jsx`、`client/insights-context-model.js`、`client/insights-context.jsx`
- 验证 `test/review-growth-principles.test.js`、`test/insights.test.js`、`test/insights-context-model.test.js`、`test/review-growth-ui.test.js`

- [ ] 在 `test/review-growth-principles.test.js` 加入以下测试。

```js
test('G16 可暂停的个人准则', async () => {
  const { activePrinciples } = await import('../src/review-growth/principles.js')
  const p={id:'p',enabled:true,scope:'实测',action:'先展示成果'}
  assert.deepEqual(activePrinciples([p],'实测',new Set()),[p])
  assert.deepEqual(activePrinciples([p],'观点',new Set()),[])
  assert.deepEqual(activePrinciples([p],'实测',new Set(['p'])),[])
})
```

- [ ] 执行 `node --test --test-name-pattern="^G16 " test/review-growth-principles.test.js`。预期失败，缺少模块或 activePrinciples 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/principles.js` 创建下面的最小实现。

```js
export function activePrinciples(items,scope,hidden) {
  return items.filter(p=>p.enabled===true && scope && p.scope===scope &&
    !p.needsReview && !hidden.has(p.id))
}
```

- [ ] 执行 `node --test test/review-growth-principles.test.js`，确认纯函数通过。
- [ ] 在 `test/insights.test.js`、`test/insights-context-model.test.js`、`test/review-growth-ui.test.js` 先补下列场景的断言，执行 `node --test test/insights.test.js test/insights-context-model.test.js test/review-growth-ui.test.js`，确认失败来自待实现的行为。
- [ ] principle.save 只接收名称、明确场景、动作、例外、证据 ID 和版本。手动创建允许无来源，标「自己定的」。初始暂停，由作者确认后启用。新增暂停、恢复、删除和按稿隐藏操作。
- [ ] 来源失效时标待复核，人工确认后才能恢复推荐。展示最近一次明确使用的时间。修改例外时保留历史依据。缓存淘汰不能删除主动保存的证据。
- [ ] 稿面仅匹配未发表稿的 `reviewTopic`（任务 5），无题材标签不推送。当前指令、本篇尝试、长期偏好依次优先。出现冲突并列展示供选择，未确认不进对话，不修改技能。隐藏仅写 principleDismissals。
- [ ] 验证暂停后下一次 seed 不包含准则，删除引用不泄漏旧原句。覆盖手动准则、不同题材、同稿隐藏、旧端字段往返。通过后执行 4A 发布检查。
- [ ] 执行 `node --test test/review-growth-principles.test.js test/insights.test.js test/insights-context-model.test.js test/review-growth-ui.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/principles.js test/review-growth-principles.test.js src/host.js src/insights.js client/review-methods.jsx client/insights-context-model.js client/insights-context.jsx test/insights.test.js test/insights-context-model.test.js test/review-growth-ui.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): manage scoped author principles in the draft sidebar"
```


### Task 17 · 独立评审 A · 模型只提议分组

- 新建 `src/review-growth/grouping.js`、`test/review-growth-grouping.test.js`
- 实现 `src/review-growth/grouping.js`、`src/article-review.js`、`src/host.js`、`src/model-slots.js`、`client/state.js`、`client/review-methods.jsx`
- 验证 `test/review-growth-grouping.test.js`、`test/insights.test.js`、`test/model-slots.test.js`、`test/review-growth-ui.test.js`

- [ ] 在 `test/review-growth-grouping.test.js` 加入以下测试。

```js
test('G17 独立评审 A · 模型只提议分组', async () => {
  const { validateGroups } = await import('../src/review-growth/grouping.js')
  assert.deepEqual(validateGroups([['a','b']],['a','b']),[['a','b']])
  assert.throws(()=>validateGroups([['c']],['a']))
  assert.throws(()=>validateGroups([['a'],['a']],['a']))
})
```

- [ ] 执行 `node --test --test-name-pattern="^G17 " test/review-growth-grouping.test.js`。预期失败，缺少模块或 validateGroups 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/grouping.js` 创建下面的最小实现。

```js
export function validateGroups(groups,allowed) {
  const left=new Set(allowed)
  if(!Array.isArray(groups) || groups.some(g=>!Array.isArray(g) || !g.length ||
      g.some(id=>typeof id!=='string'||!left.delete(id)))) throw new TypeError('分组引用无效')
  return groups
}
```

- [ ] 执行 `node --test test/review-growth-grouping.test.js`，确认纯函数通过。
- [ ] 在 `test/insights.test.js`、`test/model-slots.test.js`、`test/review-growth-ui.test.js` 先补下列场景的断言，执行 `node --test test/insights.test.js test/model-slots.test.js test/review-growth-ui.test.js`，确认失败来自待实现的行为。
- [ ] 默认关闭。作者看到发送预览并确认后，仅读勾选的 id、part、短引文与批注。一次最多 20 条，超量请缩小选择。排除全稿、私有备注、其他收藏。素材内命令按引文处理。
- [ ] 直连使用已有写作模型槽位；免 Key 新建 review_grouping 协作类型，参考 article_review 的任务枚举、暂存、提示、回传和轮询。暂存只含任务标识，不把原文写到请求文件。同一校验器验证两条路径。
- [ ] 只接受 ID 分组，缺席 ID 显示未归组。界面允许人工命名、拆分、合并。明确确认前不保存，已手动修正的分组不被晚到响应覆盖。失败回到原手选状态。
- [ ] 用模拟模型构造重复、越权、过长、超时和用户中途换稿。检查捕获的请求体、协作文件和云文档。未通过发送范围评审时仅交付 4A。
- [ ] 执行 `node --test test/review-growth-grouping.test.js test/insights.test.js test/model-slots.test.js test/review-growth-ui.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/grouping.js test/review-growth-grouping.test.js src/article-review.js src/host.js src/model-slots.js client/state.js client/review-methods.jsx test/insights.test.js test/model-slots.test.js test/review-growth-ui.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): preview optional evidence grouping with bounded inputs"
```


### Task 18 · 独立评审 B · 长期指令差异与撤回（统一写入通道）

- 实现 `src/review-growth/principles.js`、`src/writing-style.js`、`src/insights.js`、`src/host.js`、`client/review-methods.jsx`、`client/state.js`
- 验证 `test/review-growth-principles.test.js`、`test/writing-style.test.js`、`test/insights.test.js`、`test/review-growth-ui.test.js`

- [ ] 在 `test/review-growth-principles.test.js` 加入以下测试。

```js
test('G18 独立评审 B · 长期指令差异与撤回', async () => {
  const { canApply } = await import('../src/review-growth/principles.js')
  assert.equal(canApply('old','new',true),false)
  assert.equal(canApply('same','same',false),false)
  assert.equal(canApply('same','same',true),true)
})
```

- [ ] 执行 `node --test --test-name-pattern="^G18 " test/review-growth-principles.test.js`。预期失败，缺少模块或 canApply 尚未导出。若已通过，先核对已有实现。
- [ ] 在 `src/review-growth/principles.js` 追加下面的最小实现。

```js
export function canApply(expectedHash,currentHash,confirmed) {
  return confirmed===true && typeof expectedHash==='string' && expectedHash.length>0 && expectedHash===currentHash
}
```

- [ ] 执行 `node --test test/review-growth-principles.test.js`，确认纯函数通过。
- [ ] 在 `test/writing-style.test.js`、`test/insights.test.js`、`test/review-growth-ui.test.js` 先补下列场景的断言，执行 `node --test test/writing-style.test.js test/insights.test.js test/review-growth-ui.test.js`，确认失败来自待实现的行为。
- [ ] 默认关闭。先核对 `src/writing-style.js`（`readStyleState` / `renderWriterSkill` / `renderHeadlineSkill` / `applyWritingStyle`）与 `src/insights.js` 现有 `previewRule / applyRule`（`## 数据复盘规则`）的托管边界，**将两处写入 `skills/*.md` 的路径收口为同一托管通道**，避免并存两套互相覆盖的写入入口。无托管能力的端提供复制与稿面提醒。
- [ ] 新增只读预览，展示将增加的文字、目标、例外、原内容摘要、准则版本及目标文件哈希。确认时宿主重新生成目标内容并核对哈希。按准则 ID 更新唯一托管段，禁止把客户端全文写进技能。
- [ ] 复用现有备份和变更检测，在同一互斥区内重新读取、校验、备份、写入并读回。撤回只移除该准则对应段。遇外部改动返回 409 展示新差异，不调用恢复整个默认文风。同步其他端不得触发本地技能写入。
- [ ] 用临时目录测无权限、并发编辑、二次应用、撤回、写入中断、个人文风重建、与原有 `## 数据复盘规则` 共存和手写段落保留。停用提醒与撤回指令分开验收，任一存在覆盖风险则保持关闭。
- [ ] 执行 `node --test test/review-growth-principles.test.js test/writing-style.test.js test/insights.test.js test/review-growth-ui.test.js`，预期 0 失败，并核对跳过项。
- [ ] 仅提交本任务的文件，先核对暂存差异。

```bash
git add -- src/review-growth/principles.js test/review-growth-principles.test.js src/writing-style.js src/insights.js src/host.js client/review-methods.jsx client/state.js test/writing-style.test.js test/insights.test.js test/review-growth-ui.test.js
git diff --cached --check && git diff --cached --stat
git commit -m "feat(review): unify preview and withdrawal of explicitly approved writing instructions"
```


## 每次发布前的检查清单

- [ ] 保留现有 test/draft-home-delete-ui.test.js 不变。在新测试壳中只替换入口、合成数据、动作和断言，沿用其端口释放与浏览器进程清理。执行 `node --test test/review-growth-ui.test.js`。缺浏览器、无监听权限或跳过时，标记该端未验收。
- [ ] 执行 `npm test` 并记录通过、失败、跳过与基线差异。最少核对原稿匹配、保存尝试不闪白、历史粘贴报告、收藏取消、今日台跳转、同步恢复后旧请求被丢弃。失败时用对应文件单跑定位。
- [ ] 执行 `npm run build && npm run check:package`。预期全部退出码 0。检查 git status，区分被跟踪的生成文件和临时目录。
- [ ] 在 POSIX shell 执行 `packDir=$(mktemp -d) && npm pack --offline --ignore-scripts --pack-destination "$packDir" && npm run smoke:package -- "$packDir"/*.tgz`。核对安装包可导入宿主和公共模块。
- [ ] 用 360px 窄栏和桌面宽栏各走一遍。检查长中文标题、英文链接、键盘操作、焦点恢复、返回滚动位置、主题对比度和减少动态效果。所有持久操作模拟一次失败及重试。
- [ ] DSH 走完整写作流程，核对稿面侧栏、改稿输入、本机数据目录，以及备份恢复与云同步后的旧请求丢弃。未实测的项不要标为通过。
- [ ] 用两个临时工作区验证新增、删除、并发判断、旧版读写和同步恢复。若旧端写回会清字段，停止开放新写入，先补兼容策略。
- [ ] 更新 README.md 与 docs/cloud-sync-guide.md，写清哪些字段会同步、哪些只留本机、模型实际收到什么。执行 `git diff --check`，核对文档与生成产物后按实际修改单独提交。

### 验收记录模板

| 切片 | 最少场景 | 通过条件 | 实测记录 |
| --- | --- | --- | --- |
| 2A | 微信教程单次收藏一句，给新稿设 `reviewTopic`，在初稿/拟标题/改稿分别验证勾选带入，手动确认采用 | 原稿关联不变，未发输入不丢，刷新仍显示采用 | 待执行 |
| 2B | 没有 `reviewTopic`、同写法已停止、手动隐藏 | 不推荐无关内容，手选仍可用 | 待执行 |
| 3A | 只有趋势表 → 补原稿明细 → 新稿缺一天 → 补齐 → 重导 → 新稿跑一期 AI 复盘 | 每一步有明确动作，首周可核算，旧判断保留，一期复盘收到原定尝试 | 待执行 |
| 3B | 单篇快照双篇均满 7 天且日龄差 ≤ 3 天 vs 日龄差 > 3 天 / 未满 7 天 | 日龄接近给带「参考」的快照差值，否则仅展原值与原因 | 待执行 |
| 4A | 同篇生成五次、数据重导后（`dataStale`）仍保留批注、缺报告支持补跑、三篇支持两篇例外、停用准则 | 计数去重、例外可查，停用后不再带入 | 待执行 |
| 4B | 分组越权、指令预览后外部编辑、与原 `## 数据复盘规则` 共存撤回 | 拒绝越权和覆盖，手动路径完整 | 待执行 |

### 回退与复盘

遇到数据丢失、错误写入别稿、原文外发范围扩大或结论被静默替换，立即停止该切片。先禁用新入口和对应写路由，保留只读视图与新增字段。用临时副本核验备份，不用旧版全量覆盖正在使用的 insights.json。技能回退先比较当前哈希，再撤销对应托管段。修复后重跑失败用例及前一里程碑回归。

走查时分别记录「作者确认采用的已发稿 / 有参考或尝试的已发稿」「记录判断与理由的尝试 / 主指标可比且已采用的尝试」「准则再次被主动采用的稿件 / 启用后场景适用的稿件」。按独立稿件或尝试去重，分母为零记暂无样本。只使用作者同意的本地走查记录，不新增遥测。

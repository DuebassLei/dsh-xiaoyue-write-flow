# 小红书图文 · 一键沉淀为个人模板 Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 让用户从任意合格的自由发挥或个人模板版本一键收藏，离线保存可用的版式与媒介肌理，后台增强后跨文复用，旧作品始终可独立重绘和导出。

**Architecture:** 浏览器冻结目标版本并在最终画布测量，生成受限结构、矢量样张和可选视觉底图。宿主只保存二次校验后的模板包，以本机租约驱动提炼，作品在生成启动时冻结独立快照。前后端共享协议与生成编译器，云端只合并稳定字段。

**Tech Stack:** 原生 ESM、React JSX、Shadow DOM、Canvas、Node.js node:test、现有 ZIP 与 R2 / Google Drive 同步链路。

---

## 执行基线

- 依据 [用户定稿](./2026-12-14-xhs-personal-templates-design.md)，SHA-256 为 `92909693312adb491ef2c47337fd56dea77352d606b96e9aa092a2517ed94adc`。定稿优先。代码基线 `cc779b7`，行号只为定位，后续按函数名查找。
- 计划与定稿在编写时均未纳入基线提交。新工作树先确认两份文档都存在。不要把用户的定稿和其他未提交改动混进功能提交。执行可用 @superpowers:executing-plans，当前会话逐项评审可用 @superpowers:subagent-driven-development。
- 首版必须交付 A、B、C 三段。首版不做独立模板导入、公开市场、团队共享或通用可视化模板编辑器。使用现有云同步设置，不新增自动授权。
- 每个勾选项是一小步，目标 2–5 分钟。复杂分支按每个输入重复红灯、最小修改、绿灯循环。代码块给出目标接口、关键实现及可直接核对的断言。新增测试文件统一引入 `import { test } from 'node:test'`、`import assert from 'node:assert/strict'` 并从列明的文件引入被测函数；同名用例放入对应 test 回调。浏览器和宿主集成用例沿用所列测试文件的装配方式。禁止只匹配源码字符串替代行为验证。
- 首次执行记录 Node 版本、工作区和已有失败。浏览器无法启动应单列为未验证，不能用跳过冒充通过。模型请求默认使用可计数假客户端。九组实评单独记录真实模型、费用、时间和授权素材。

```bash
git status --short
git rev-parse --short HEAD
node --version
shasum -a 256 docs/plans/2026-12-14-xhs-personal-templates-design.md
node --test test/derive-shared.test.js test/derive.test.js test/xhs-deck-style.test.js test/xhs-quality.test.js test/derive-shell.test.js
```

预期定稿哈希符合上文，编写计划时基线五个文件 80 项通过。测试数会随新增用例增加。

### 三个实现约束

1. 屏外宿主可隐藏，画板必须可测。沿用 client/xhs-card-render.js 的隔离 ShadowRoot 和屏外定位，若外层使用 visibility:hidden，画板显式 visibility:visible。隐藏容器要 inert、aria-hidden、禁止指针，禁止 display:none。readXhsPage 会跳过不可见文字。balanceXhsArtboard 内部已含 tryVisualMatch，禁止重复调用。
2. 先做脱敏结构，再派生预览与提炼底图。浏览器和服务都从受限节点表重建，不将用户原 HTML 直接放进模板或预览。位图魔数和尺寸只能校验格式，不能证明像素安全。来源不明、无法确认脱敏或不能安全重建时跳过位图，继续保存基础版。`src/` 模块遵守零运行时依赖与发布白名单红线：严禁在 `src/` 直接引入 `saxes`、`pngjs` 等 `devDependencies`，严禁由 `src/` 反向引入未列入 `package.json` `"files"` 的 `client/xhs-template-*.js`（固定由 `client/xhs-template-*` 单向引用 `src/xhs-template-*`）。
3. 版本边界为宿主接受生成、取得快照的时刻。只允许同源同指纹、可证实的基础版增强升级。模板选择到启动之间的改版要确认，启动后的每个页面、重试和导出都读同一份快照。

### 任务顺序

| 里程碑 | 实施顺序 | 可演示结果 |
| --- | --- | --- |
| A 本地闭环 | 01–17 | 无提炼模型时，历史草稿收藏 → 样张 → 跨文生成 → 删除后重做 |
| B 自动增强 | 18–23 | 本机排队、宿主恢复、重试、自动命名 |
| C 发布验收 | 24–29 | 对照质检、备份与云合并、交互、完整回归和盲评 |

## A　先完成无 AI 提炼的跨文复用

### Task 1: 共享数据契约与预算

**Files:**

- Create: `src/xhs-template-shared.js`
- Modify: `src/derive-shared.js:823,1100`
- Create: `test/xhs-template-shared.test.js`
- Create: `test/fixtures/xhs-personal-template.json`

- [ ] **1 · 写失败测试**　覆盖非法区域、瞬态状态进入模板或多字节超预算未被拒绝。先准备最小输入，再写以下核心断言。

```js
assert.equal(bytes("山"), 3)
assert.equal(validBox([0.9,0,0.2,1]), false)
assert.equal(validBox([0,0,1,1]), true)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-shared.test.js`。预期新用例失败，原因是非法区域、瞬态状态进入模板或多字节超预算未被拒绝。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　把定稿 §5.2 JSON 复制为test/fixtures/xhs-personal-template.json，追加 createdAt、updatedAt、lastUsedAt。以 schemaVersion=1、受控 xpt_ 小写十六进制 ID、正整数 revision 校验输入，只允许 basic/ready/failed 落盘。
- [ ] **4 · 实现**　构图与样板均要求 role，推荐保留同一稳定 pattern 和 topology。capacity 为可容纳的正文字符数（按 charCount 计，非负整数，缺失或 null 表示未知，0 是有效值），requiresImage 为布尔值。旧数据缺该标记时从必选截图槽推断，无槽位证据则按可选处理。样板沿用关联构图限制，另有更严限制时也必须满足。拒绝负数、非有限值、字符串容量或非布尔标记。逐层按白名单重建，拒绝非有限数字和越界框。限制 6 构图、每个 12 区、3 样板、8 母题，`exemplars` 显式支持可选非空字符串 `pattern` 与 `topology` 以关联 `layouts`（兼容定稿 §5.2 缺省 `pattern` 的样例），skeletonHtml/pageCss/sharedCss 上限分别为 3200/1600/2400 字符。
- [ ] **5 · 核验**　按稳定优先级剔除冗余样板和重复布局，校验最终 spec ≤65536 字节。仍超限返回明确错误。测试刚好达标与多一字节。

关键实现

```js
export const bytes = x => new TextEncoder().encode(typeof x === "string" ? x : JSON.stringify(x)).length
export const validBox = a => Array.isArray(a) && a.length === 4 && a.every(Number.isFinite) && a[0]>=0 && a[1]>=0 && a[2]>0 && a[3]>0 && a[0]+a[2]<=1 && a[1]+a[3]<=1
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-template-shared.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- src/xhs-template-shared.js src/derive-shared.js test/xhs-template-shared.test.js test/fixtures/xhs-personal-template.json
git diff --cached --check
git commit -m "feat(xhs): define personal template contracts and byte budgets"
```

### Task 2: 显式模式和双强调色

**Files:**

- Modify: `src/xhs-style-kits.js:307`
- Modify: `src/derive-shared.js:400,823`
- Modify: `client/xhs-card-html.js:229,2640`
- Test: `test/xhs-card-html.test.js`
- Test: `test/derive-shared.test.js`

- [ ] **1 · 写失败测试**　覆盖个人模板被名称路由到内置山水，第二强调色未生效。先准备最小输入，再写以下核心断言。

```js
assert.equal(resolveMode({mode:"personal",designPrompt:"青绿山水"}),"personal")
assert.equal(resolveMode({mode:"auto",designPrompt:"手账"}),"auto")
assert.equal(resolveMode({designPrompt:"青绿山水"}),"kit")
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-card-html.test.js test/derive-shared.test.js`。预期新用例失败，原因是个人模板被名称路由到内置山水，第二强调色未生效。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　集中解析模式；personal 需要有效 ID 或已验证快照，kit 需要内置 ID。覆盖 resolveXhsStyleKit、专用渲染、默认 tweaks、版本标签和 is-free 的分支，保留旧数据回退。
- [ ] **4 · 实现**　沿用色值校验复用已存在的 ink 校验并扩展 accent2，映射 --xhs-ink、--xhs-accent-2。纸色→surface、primary→accent、辅助色→accent2。保留 cardBg、preset、radius、font、decor、decorScope、endMood。
- [ ] **5 · 核验**　findHardcodedBrandColors 仅豁免本次有效色板，其他硬编码仍需告警。右侧切换主题时清除被覆盖的旧主题颜色，保留非颜色调整。

关键实现

```js
export function resolveMode(d) {
  if (["auto","kit","personal"].includes(d.mode)) return d.mode
  if (d.templateSnapshot) return "personal"
  return resolveXhsLayoutStyle(d.designPrompt) ? "kit" : "auto"
}
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-card-html.test.js test/derive-shared.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- src/xhs-style-kits.js src/derive-shared.js client/xhs-card-html.js test/xhs-card-html.test.js test/derive-shared.test.js
git diff --cached --check
git commit -m "feat(xhs): resolve explicit modes and secondary accents"
```

### Task 3: 冻结指定版本和未保存草稿

**Files:**

- Modify: `client/derive-draft-model.js:77`
- Modify: `client/derive.jsx:1252`
- Create: `client/xhs-template-capture.js`
- Test: `test/derive-draft-model.test.js`

- [ ] **1 · 写失败测试**　覆盖历史版本收藏取到当前版本或后续编辑串入。先准备最小输入，再写以下核心断言。

```js
const saved = freezeRun({id:"r6",payload:{n:1}}, {payload:{n:2}})
assert.equal(saved.n,2)
assert.equal(freezeRun({id:"r6",payload:{n:1}},null).n,1)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/derive-draft-model.test.js`。预期新用例失败，原因是历史版本收藏取到当前版本或后续编辑串入。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　用目标 runId 找 xhsRuns，按 deriveDraftKey(articleId, "xhs", runId) 取 deriveDrafts。点击时同步冻结载荷、参考页、编辑代次、使用的主题和操作 ID。
- [ ] **4 · 实现**　用测试在冻结后改原对象的 cards[0]、切换激活版本和文章。验证旧快照不变，未调保存、切换、撤销动作。
- [ ] **5 · 核验**　缓存键包含文章、版本、代次、字体与主题。异步完成只更新对应操作状态，不写回当前编辑器。

关键实现

```js
export function freezeRun(record, entry) {
  const {draft} = resolveXhsEditorState(record, entry)
  if (!draft) throw new Error("找不到要收藏的版本")
  return structuredClone(draft)
}
```

- [ ] **6 · 复测**　运行 `node --test test/derive-draft-model.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- client/derive-draft-model.js client/derive.jsx client/xhs-template-capture.js test/derive-draft-model.test.js
git diff --cached --check
git commit -m "feat(xhs): freeze the selected run including unsaved edits"
```

### Task 4: 真实画布与屏外测量同源

**Files:**

- Modify: `client/xhs-card-render.js:111-219`
- Modify: `client/xhs-free-layout.js:510`
- Modify: `client/xhs-template-capture.js`
- Create: `test/xhs-template-browser.test.js`

- [ ] **1 · 写失败测试**　覆盖历史页继承隐藏样式后无文字或平衡执行两次。先准备最小输入，再写以下核心断言。

```js
assert.ok(result.offscreen.text.length > 0)
assert.deepEqual(result.offscreen.visual,result.live.visual)
assert.equal(result.remainingHosts,0)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-browser.test.js`。预期新用例失败，原因是历史页继承隐藏样式后无文字或平衡执行两次。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　沿用 test/xhs-alpine-geometry.test.js 浏览器启动方式，在测试页将同一张带 visualMatch、字体和图片的卡片同时挂载两次。
- [ ] **4 · 实现**　从 prepareHtmlArtboard 提取共享生命周期，在替换回退 HTML 前采集原报告。屏外按 1080×1440、left:-9999px 渲染；已挂载且身份与代次匹配时只读现有最终样式。
- [ ] **5 · 核验**　等待有超时和取消，图片异常标记排除。无论抛错、取消或完成都在 finally 清理节点、对象 URL 和监听器。

关键实现

```js
await document.fonts.ready
await Promise.allSettled([...artboard.querySelectorAll("img")].map(img => img.decode()))
const report = balanceXhsArtboard(artboard, sheet, card.visualMatch)
const page = readXhsProofPage(artboard)
return {page, report, fallback:report.shouldFallback}
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-template-browser.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- client/xhs-card-render.js client/xhs-free-layout.js client/xhs-template-capture.js test/xhs-template-browser.test.js
git diff --cached --check
git commit -m "feat(xhs): measure historic decks with the live balance pipeline"
```

### Task 5: 合格页与短套共识

**Files:**

- Modify: `client/xhs-deck-style.js:32-69`
- Modify: `client/xhs-quality.js:15`
- Modify: `client/xhs-template-capture.js`
- Test: `test/xhs-deck-style.test.js`
- Test: `test/xhs-quality.test.js`

- [ ] **1 · 写失败测试**　覆盖两张一致内页无法提取，或三张仅两张有值也误判。先准备最小输入，再写以下核心断言。

```js
assert.equal(templateValue([28,30],"bodySize"),28)
assert.equal(templateValue([28,36],"bodySize"),undefined)
assert.equal(templateValue([28,30,null],"bodySize"),undefined)
assert.equal(templateValue([30,30,30,null,null],"bodySize"),undefined)
assert.equal(templateValue([30,30,30,38,null],"bodySize"),undefined)
assert.equal(templateValue([...Array(7).fill(30),null,null,null],"bodySize"),30)
assert.deepEqual(applicableValues([{visual:{bodyBase:26,bodySize:33}}],"bodySize"),[26])
assert.equal(templateValue(applicableValues([{hasImage:true,visual:{}},{hasImage:false,visual:{illustration:"色块"}},{hasImage:false,visual:{illustration:"色块"}}],"illustration"),"illustration"),"色块")
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-deck-style.test.js test/xhs-quality.test.js`。预期新用例失败，原因是两张一致内页无法提取，或三张仅两张有值也误判。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　复用 auditXhsDeck 的 critical 标记和页面实际状态。排除白页、未完成、pending、裁切、重叠、破图、备用页；按角色分别记录采用数与排除原因。没有普通内页时阻止提交。
- [ ] **4 · 实现**　先按字段适用性过滤分母（例如 `hasImage` 截图页结构性不产出 `illustration`、居中标题页不产出 `left`，不计入该字段分母；而适用页测量缺失记为 `null` 保留在分母中）。两页规则在适用该字段的合格普通内页恰为 2 张时启用；其余至少 3 票且同一容差组达到适用页数的 70%，按整数向上取整。给现有 consensus 增加可选分母，保留普通质检原有默认值、容差、计分和排序。手选合格页优先，缺项补共识，再取完整度最高页并显示来源。
- [ ] **5 · 核验**　取 visual.bodyBase 优先于 bodySize，标题 32–96、正文 22–38，记录实测范围。用 5 页、6 页含 1 张截图页、8 页、对半风格、渐变和手调尾页验证。

关键实现

```js
function applicableValues(rows,key) {
  return rows.filter(r=>(key!=="illustration"||!r.hasImage) && (key!=="left"||r.leftApplicable!==false))
    .map(r=>comparable(r.visual??{},key)??null)
}
function templateValue(values,key) {
  const v=values.filter(x=>x!=null && (typeof x!=="number" || Number.isFinite(x)))
  if (values.length===2) return v.length===2 && close(key,v[0],v[1]) ? v[0] : undefined
  return consensus(v.map(value=>({visual:{[key]:value}})),key,values.length)
}
function consensus(rows,key,applicableCount) {
  const values=rows.map(r=>comparable(r.visual,key)).filter(v=>v!=null)
  const min=Math.max(3,Math.ceil((applicableCount??values.length)*7/10))
  if (values.length<min) return
  const scores=values.map(value=>{
    const peers=values.filter(v=>close(key,value,v))
    const cost=typeof value==="number" ? peers.reduce((n,v)=>n+Math.abs(value-v),0) : 0
    return {value,count:peers.length,cost}
  })
  scores.sort((a,b)=>b.count-a.count || a.cost-b.cost)
  if (scores[0].count>=min) return scores[0].value
}
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-deck-style.test.js test/xhs-quality.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- client/xhs-deck-style.js client/xhs-quality.js client/xhs-template-capture.js test/xhs-deck-style.test.js test/xhs-quality.test.js
git diff --cached --check
git commit -m "feat(xhs): derive template consensus from eligible interiors"
```

### Task 6: 构图与代表页选择

**Files:**

- Create: `client/xhs-template-layouts.js`
- Modify: `client/xhs-free-layout.js:510`
- Modify: `client/xhs-template-capture.js`
- Create: `test/xhs-template-layouts.test.js`

- [ ] **1 · 写失败测试**　覆盖缩略画布坐标污染模板，重复布局挤占内页名额。先准备最小输入，再写以下核心断言。

```js
assert.deepEqual(relativeBox({left:10,top:20,width:50,height:40},{left:10,top:20,width:100,height:80}),[0,0,.5,.5])
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-layouts.test.js`。预期新用例失败，原因是缩略画布坐标污染模板，重复布局挤占内页名额。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　在 readXhsProofPage 删除 DOM 引用前以可选回调取区域。按标题、正文、图、插画、行动区记录顺序、归一化框、可选性、按可用行宽与行数估算的 capacity、必选截图标记 requiresImage。估算不可靠时设为 null，不能用原稿实际字数冒充容量。保留页码位置，不留文案。
- [ ] **4 · 实现**　按合格、完整度、接近基准、源页序排序；按拓扑与角色去重，封面/内页/金句/尾页上限 1/3/1/1。优先为三类样张选最多三个 exemplars。
- [ ] **5 · 核验**　测试缩放、零面积过滤、窄图与跨两栏插画、局部反白变体和标题左距。

关键实现

```js
export function relativeBox(r,b) {
  const clip=v=>Math.min(1,Math.max(0,v))
  const x=clip((r.left-b.left)/b.width), y=clip((r.top-b.top)/b.height)
  return [x,y,clip((r.left+r.width-b.left)/b.width)-x,clip((r.top+r.height-b.top)/b.height)-y]
}
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-template-layouts.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- client/xhs-template-layouts.js client/xhs-free-layout.js client/xhs-template-capture.js test/xhs-template-layouts.test.js
git diff --cached --check
git commit -m "feat(xhs): extract normalized layouts and distinct exemplars"
```

### Task 7: 结构脱敏与双端白名单

**Files:**

- Create: `src/xhs-template-safe.js`
- Create: `client/xhs-template-exemplars.js`
- Modify: `src/derive-shared.js:246,304`
- Create: `test/xhs-template-safe.test.js`

- [ ] **1 · 写失败测试**　覆盖哨兵可从属性、图形或 CSS 泄漏，或正常山水被全部删除。先准备最小输入，再写以下核心断言。

```js
assert.doesNotMatch(JSON.stringify(pack),/ONLY_719|data:image|https?:|foreignObject|<text\b/i)
assert.match(pack.skeletonHtml,/\{\{heading\}\}/)
assert.match(pack.skeletonHtml,/<path\b/)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-safe.test.js`。预期新用例失败，原因是哨兵可从属性、图形或 CSS 泄漏，或正常山水被全部删除。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　从 DOM 生成受限节点表，所有文案变为槽位，img 变为无地址的框；拒绝 denied 子树、事件、注释、外链、附件标识、隐藏数据和不可解析节点。类名与局部渐变 ID 稳定重编号，同步改写选择器与内部引用。
- [ ] **4 · 实现**　服务端按同一受限语法以零外部依赖的原生 JS 词法解析器重新序列化（沿用 `src/derive-shared.js` 方式，禁止引入 `saxes` 等 `devDependencies` 或 `client/xhs-template-*`）。先 sanitizeXhsCss，再按属性和值白名单去掉 content、外部 url、导入、转义旁路；保留边框、底纹、局部渐变、线宽和安全主题变量。严禁直接信任浏览器给出的字符串。
- [ ] **5 · 核验**　构造密集方块、单条正交折线路径、分组变换后的矩阵、文字轮廓、正常山体和唱片同心圆。疑似编码或不可确认片段整组舍弃，无法安全解析则仅保留区域框。

关键实现

```js
const slots=new Set(["heading","badge","folio","item","caption","action"])
function placeholder(role) { return "{{"+(slots.has(role)?role:"item")+"}}" }
const denied=new Set(["text","tspan","image","foreignobject","a","script","style","metadata","title","desc","use"])
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-template-safe.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- src/xhs-template-safe.js client/xhs-template-exemplars.js src/derive-shared.js test/xhs-template-safe.test.js
git diff --cached --check
git commit -m "feat(xhs): redact exemplars and revalidate decorative geometry"
```

### Task 8: 零依赖 SVG 样张

**Files:**

- Create: `src/xhs-template-preview.js`
- Modify: `client/xhs-template-capture.js`
- Test: `test/xhs-template-safe.test.js`
- Test: `test/xhs-template-browser.test.js`

- [ ] **1 · 写失败测试**　覆盖样张包含原图或预览只能依赖来源文章打开。先准备最小输入，再写以下核心断言。

```js
assert.match(svg,/viewBox="0 0 1080 1440"/)
assert.doesNotMatch(svg,/ONLY_719|<image|<foreignObject|<text\b|href=/i)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-safe.test.js test/xhs-template-browser.test.js`。预期新用例失败，原因是样张包含原图或预览只能依赖来源文章打开。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　用脱敏结构、本地固定示例和几何文字条绘制，样张仅允许受控 SVG 原语。显式展开主题色，保留层次与笔触。缺角色不伪造新页。
- [ ] **4 · 实现**　相同 spec 在宿主和客户端可重建同等样张。宿主再校验或重建，拒绝嵌套脚本、跳转、资源请求与未知属性。
- [ ] **5 · 核验**　验证空白退色板、预览加载不请求原资源，实际浏览器检查图像比例和主插画可见。

关键实现

```js
const roles=["cover","interior","end"]
const previews=Object.fromEntries(roles.flatMap(role=>{
  const layout=layouts.find(x=>x.role===role)
  return layout ? [[role,renderSafeSvg(layout,spec)]] : []
}))
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-template-safe.test.js test/xhs-template-browser.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- src/xhs-template-preview.js client/xhs-template-capture.js test/xhs-template-safe.test.js test/xhs-template-browser.test.js
git diff --cached --check
git commit -m "feat(xhs): render portable redacted template previews"
```

### Task 9: 本地模板包与幂等收藏

**Files:**

- Create: `src/xhs-personal-templates.js`
- Modify: `src/store.js:30`
- Create: `test/xhs-personal-templates.test.js`

- [ ] **1 · 写失败测试**　覆盖并行双击产生两条记录，或同源变更覆盖旧收藏。先准备最小输入，再写以下核心断言。

```js
assert.deepEqual([a.status,b.status].sort(),[200,201])
assert.equal(a.id,b.id)
assert.equal(changed.conflict,"source_modified")
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-personal-templates.test.js`。预期新用例失败，原因是并行双击产生两条记录，或同源变更覆盖旧收藏。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　用现有 withFileLock 在工作区内串行检查、去重与发布。受控 xpt_ ID，lstat/realpath 验证父目录及子文件。
- [ ] **4 · 实现**　稳定排序后 SHA-256 哈希构图、色板、tweaks、装饰几何、手调与参考选择，排除时间、缩放和任务。操作 ID 重放先查本机回执，异载荷复用同 ID 拒绝；check→create 使用新的确认操作 ID。导出 `resetPersonalTemplateCaches(root)` 供备份恢复与云同步清空内存回执与计时器。
- [ ] **5 · 核验**　暂存目录先写样张，最后发布 template.json。保证扫描忽略未提交包，故障清理，单包损坏不阻塞列表。创建 nameCustomized=false 的色温构图名。只在 created 时允许撤销和排队。
- [ ] **6 · 补边界**　在 Node 临时目录注入写入失败、路径越界、并发重放和来源变更。确认未成功写入时无任务。

关键实现

```js
const same=records.filter(t=>t.source.articleId===articleId && t.source.runId===runId)
const hit=same.find(t=>t.source.fingerprint===fingerprint)
if (hit) return {status:200,id:hit.id,created:false}
if (same.length && onSourceConflict!=="create") return {status:200,conflict:"source_modified"}
```

- [ ] **7 · 复测**　运行 `node --test test/xhs-personal-templates.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **8 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- src/xhs-personal-templates.js src/store.js test/xhs-personal-templates.test.js
git diff --cached --check
git commit -m "feat(xhs): persist personal templates atomically and deduplicate captures"
```

### Task 10: 宿主路由与模板预览

**Files:**

- Modify: `src/host.js:1883`
- Modify: `src/xhs-personal-templates.js`
- Modify: `src/xhs-template-preview.js`
- Modify: `client/state.js:2190`
- Create: `test/xhs-template-routes.test.js`

- [ ] **1 · 写失败测试**　覆盖收藏响应、预览 MIME 或修订冲突不符合 §5.3。先准备最小输入，再写以下核心断言。

```js
assert.equal(created.status,201)
assert.equal(replay.status,200)
assert.equal(staleRename.status,409)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-routes.test.js`。预期新用例失败，原因是收藏响应、预览 MIME 或修订冲突不符合 §5.3。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　按 test/derive-routes.test.js 注入真实宿主，GET xhs-templates、item、preview；POST xhs-templates、rename、delete。retry 在任务 20 接通。检查来源工作区、请求预算、合法模式、受控文件名和修订。
- [ ] **4 · 实现**　列表只给摘要、状态、色板和带版本号的 URL，详情再取 spec。预览读回重验，返回 `image/svg+xml`、`x-content-type-options: nosniff` 与 `content-security-policy: default-src 'none'; style-src 'unsafe-inline'`，彻底封死脚本与外部加载。
- [ ] **5 · 核验**　改名写 nameCustomized=true。删除同步失效待处理任务。客户端区分成功去重、同源变化、过期和不存在，测试无原文日志。
- [ ] **6 · 补边界**　预览读取入口保持轻量、无 AI/DOM 依赖，严禁间接拉入 `src/ai.js` 或 `unpdf`；断言返回字节、MIME 与 CSP 响应头。

关键实现

```js
const files={cover:"preview-cover.svg",interior:"preview-interior.svg",end:"preview-end.svg"}
if (!Object.hasOwn(files,role)) throw Object.assign(new Error("未知样张角色"),{status:400})
const filename=files[role]
```

- [ ] **7 · 复测**　运行 `node --test test/xhs-template-routes.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **8 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- src/host.js src/xhs-personal-templates.js src/xhs-template-preview.js client/state.js test/xhs-template-routes.test.js
git diff --cached --check
git commit -m "feat(xhs): expose scoped template routes and previews"
```

### Task 11: 收藏入口和结果反馈

**Files:**

- Modify: `client/derive.jsx:2550,3514`
- Modify: `client/state.js`
- Modify: `client/styles.css`
- Create: `client/xhs-template-actions.jsx`
- Test: `test/xhs-template-browser.test.js`

- [ ] **1 · 写失败测试**　覆盖点击历史按钮改变激活版本或去重结果出现撤销。先准备最小输入，再写以下核心断言。

```js
assert.equal(await selectedRun(),"r2")
assert.equal(await storedSource(),"r6")
assert.equal(await actionVisible("撤销"),false)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-browser.test.js`。预期新用例失败，原因是点击历史按钮改变激活版本或去重结果出现撤销。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　当前版本操作区和历史菜单挂同一组件，按版本展示星标、模型、发送范围和可能额外调用。仅 auto/personal 成品开放。冻结后按版本防抖，列表可继续操作。
- [ ] **4 · 实现**　覆盖无合格内页、写入失败、查看、撤销、去重、另存新版和保留原模板。确认另存使用原冻结包，避免切换文章后重新取样。
- [ ] **5 · 核验**　真实交互断言当前版本、选区和撤销栈均不变。原稿未保存也能收藏。

关键实现

```js
const saved=await collect(frozen,"check")
if (saved.conflict==="source_modified") return showConflict(frozen)
showSaved({id:saved.id,canUndo:saved.created===true})
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-template-browser.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- client/derive.jsx client/state.js client/styles.css client/xhs-template-actions.jsx test/xhs-template-browser.test.js
git diff --cached --check
git commit -m "feat(xhs): collect the displayed freeform version without switching"
```

### Task 12: 我的模板库和选择状态

**Files:**

- Create: `client/xhs-template-library.jsx`
- Modify: `client/derive.jsx:2550,3055,3354`
- Modify: `client/state.js`
- Modify: `client/styles.css`
- Test: `test/xhs-template-browser.test.js`

- [ ] **1 · 写失败测试**　覆盖切换风格丢输入，选择即调用模型或修改历史记录。先准备最小输入，再写以下核心断言。

```js
assert.equal(await promptOf("auto"),"保留此输入")
assert.equal(await promptOf("xpt_8f43ab12"),"暖色落日")
assert.equal(modelCalls,0)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-browser.test.js`。预期新用例失败，原因是切换风格丢输入，选择即调用模型或修改历史记录。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　首次生成与换风格入口共用 renderPromptBar。增加我的模板数量、空态、搜索、最近使用优先、3:4 样张、悬停/焦点预览与触屏详情。选中后展示本次补充要求，沿用提示词计数与粘贴校验。
- [ ] **4 · 实现**　详情含封面/内页/尾页、色板、字体、构图、母题、参考和排除原因。原版本存在才可定位或改参考另存；支持改名、删除确认、过期刷新、缺图退色板。
- [ ] **5 · 核验**　无后台任务时停止轮询。选择与浏览不更新 lastUsedAt，生成被接受时再更新。本步骤不显示尚未接通的重试。

关键实现

```js
const inputKey=JSON.stringify([articleId,mode,templateId??kitId??""])
const prompt=inputs[inputKey]??""
const edit=value=>setInputs(prev=>({...prev,[inputKey]:value}))
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-template-browser.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- client/xhs-template-library.jsx client/derive.jsx client/state.js client/styles.css test/xhs-template-browser.test.js
git diff --cached --check
git commit -m "feat(xhs): add a reusable personal template picker and details"
```

### Task 13: 16 KiB 快照与启动修订校验

**Files:**

- Create: `src/xhs-template-compile.js`
- Modify: `src/xhs-personal-templates.js`
- Modify: `src/derive-shared.js:1100`
- Modify: `src/host.js:4149`
- Create: `test/xhs-template-compile.test.js`
- Test: `test/derive-routes.test.js`

- [ ] **1 · 写失败测试**　覆盖同指纹后台完成误弹 409，或快照带出源稿和预览。先准备最小输入，再写以下核心断言。

```js
assert.ok(bytes(snapshot)<=16384)
assert.equal(snapshot.revision,2)
assert.doesNotMatch(JSON.stringify(snapshot),/articleId|runId|preview-|\.jobs/)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-compile.test.js test/derive-routes.test.js`。预期新用例失败，原因是同指纹后台完成误弹 409，或快照带出源稿和预览。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　在任务应答和模型调用前确认 templateId、templateRevision。记录可验证的增强前修订与指纹；同一来源纯 basic→ready 自动升级，lastUsedAt 不推进内容版本。删除 404、来源改版 409。改名不改变视觉规范。
- [ ] **4 · 实现**　启动时还没有新稿页序。先按角色覆盖、结构差异与代表性选取紧凑候选集，裁重复布局和低优先级样板，再压缩非必要区域。不能按尚未生成的页内容预判“未命中”。保留主题、色板、字样、网格、共享 CSS、代表结构和母题。按完整 JSON UTF-8 字节核算，不能切坏 HTML。
- [ ] **5 · 核验**　normalizeXhs 只接纳宿主冻结或已验证的存档快照。禁止模型伪造覆盖。用延迟蓝图的假模型做回归：接受请求时只读库一次，等待期间升级或删除模板，返回含无图页和截图页的蓝图。断言两页可选不同候选，快照序列化结果逐字节不变，重试、重启续绘和重做读库次数仍为 1。用中文与 12 个历史版本验证持久化、启动后模板被删和主动切 kit 清除新快照。

关键实现

```js
// compiled 只包含按模板代表性选出的候选，未按新稿逐页筛选。
function freezeSnapshot(t,compiled) {
  const snap={id:t.id,name:t.name,revision:t.revision,spec:structuredClone(compiled)}
  if(bytes(snap)>16384) throw Object.assign(new Error("模板快照超出预算"),{status:400})
  return snap
}
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-template-compile.test.js test/derive-routes.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- src/xhs-template-compile.js src/xhs-personal-templates.js src/derive-shared.js src/host.js test/xhs-template-compile.test.js test/derive-routes.test.js
git diff --cached --check
git commit -m "feat(xhs): pin compact generation snapshots across revisions"
```

### Task 14: 蓝图、默认主题与本次覆盖

**Files:**

- Modify: `client/state.js:900`
- Modify: `client/derive.jsx:5172`
- Modify: `src/host.js:4149`
- Modify: `src/derive.js:189,253,1224`
- Modify: `src/xhs-template-compile.js`
- Test: `test/derive.test.js`
- Test: `test/derive-routes.test.js`

- [ ] **1 · 写失败测试**　覆盖生成确认丢失模板 ID，模板占用用户提示词，或模型篡改快照。先准备最小输入，再写以下核心断言。

```js
assert.equal(request.designPrompt,"暖".repeat(6000))
assert.equal(run.payload.tweaks.accent2,"#C84B36")
assert.equal(run.payload.templateSnapshot.id,chosen.id)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/derive.test.js test/derive-routes.test.js`。预期新用例失败，原因是生成确认丢失模板 ID，模板占用用户提示词，或模型篡改快照。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　首次、再做一套、过期文章、覆盖确认、异步与同步路径都传 mode、templateId、templateRevision 和独立 designPrompt。启动前校验，失败不产生空 run。
- [ ] **4 · 实现**　阶段 1 单独传主题、布局、母题、节奏及 sharedCss。经清洗继承 customCss。限制模型只能按本次指令局部覆盖样式字段，将覆盖字段和有效目标随本次版本保存。
- [ ] **5 · 核验**　验证暖色覆盖只作用本次，正常边界完整保留，6001/3001 明确拒绝。上下文不足按优先级裁候选，仍超限返回错误。

关键实现

```js
const promptData={designPrompt,templateSpec:snapshot.spec}
const effectiveTweaks=normalizeXhsTweaks({...defaults,...snapshot.spec.tweaks,...allowedOverrides})
```

- [ ] **6 · 复测**　运行 `node --test test/derive.test.js test/derive-routes.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- client/state.js client/derive.jsx src/host.js src/derive.js src/xhs-template-compile.js test/derive.test.js test/derive-routes.test.js
git diff --cached --check
git commit -m "feat(xhs): compile personal design constraints into new decks"
```

### Task 15: 动态字号、种子页与兼容构图

**Files:**

- Modify: `src/derive.js:343,524,540,616,1006`
- Modify: `src/xhs-template-compile.js`
- Modify: `skills/repurpose-xhs.md`
- Test: `test/derive.test.js`
- Test: `test/xhs-template-compile.test.js`

- [ ] **1 · 写失败测试**　覆盖30px 正文被默认规则压回，或未提供截图仍选中强依赖截图的构图。先准备最小输入，再写以下核心断言。

```js
assert.match(rule,/30px/)
assert.doesNotMatch(rule,/正文 22[–-]26px/)
assert.ok(samples.length<=2 && samples.every(s=>!s.requiresImage))
// fixture 为任务 1 的定稿 JSON，尾页无 capacity，内页样板不能跨角色命中。
const end=selectPage(fixture.spec,"end",false,1)
assert.equal(end.layouts.length,1)
assert.equal(end.exemplars.length,0)
const testSpec={layouts:[{role:"end"},{role:"end",capacity:0},{role:"end",capacity:20,pattern:"a"},
  {role:"end",requiresImage:true,capacity:40}],exemplars:[{role:"end",pattern:"a"},{role:"cover",pattern:"a"}]}
const pick=selectPage(testSpec,"end",false,20)
assert.deepEqual(pick.layouts.map(l=>l.capacity),[20,undefined])
assert.deepEqual(pick.exemplars,[testSpec.exemplars[0]])
```

- [ ] **2 · 确认红灯**　运行 `node --test test/derive.test.js test/xhs-template-compile.test.js`。预期新用例失败，原因是30px 正文被默认规则压回，或未提供截图仍选中强依赖截图的构图。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　蓝图返回后才按新稿各页角色、正文 charCount 和本次真实素材，从任务 13 冻结的 snapshot.spec 选样。逐页选择是只读派生结果，禁止回读模板库或把结果裁回快照。先过滤角色、图片与容量，再按已知容量优先、原排名稳定排序。样板优先精确 pattern，再按拓扑，只有双方缺少可比较键时才允许同角色回退。无兼容构图只给通用规范。
- [ ] **4 · 实现**　在 buildXhsLayoutRule、continuityRule、蓝图、批次与单页重试同时移除冲突默认值，显式给出模板标题和正文基准及安全范围，保留事实与安全约束。
- [ ] **5 · 核验**　优先完整普通内页作种子。新文已完成页才能进 siblingStyleSamples，剔除备用和失败页，种子失败仍可铺开。测试无图、长文、多截图、首张失败和后续样本。

关键实现

```js
function selectPage(spec,role,hasImage,needed) {
  const fits=x=>x.role===role && (!x.requiresImage||hasImage) && (x.capacity==null||x.capacity>=needed)
  const layouts=spec.layouts.filter(fits)
    .sort((a,b)=>Number(a.capacity==null)-Number(b.capacity==null)).slice(0,2)
  function score(l,e) {
    if(l.pattern && e.pattern) return l.pattern===e.pattern ? 3 : 0
    if(l.topology && e.topology) return l.topology===e.topology ? 2 : 0
    return 1
  }
  const exemplars=(spec.exemplars??[]).filter(fits)
    .map(e=>({e,rank:Math.max(0,...layouts.map(l=>score(l,e)))}))
    .filter(x=>x.rank>0).sort((a,b)=>b.rank-a.rank).slice(0,2).map(x=>x.e)
  return {layouts,exemplars}
}
```

- [ ] **6 · 复测**　运行 `node --test test/derive.test.js test/xhs-template-compile.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- src/derive.js src/xhs-template-compile.js skills/repurpose-xhs.md test/derive.test.js test/xhs-template-compile.test.js
git diff --cached --check
git commit -m "feat(xhs): select compatible layouts and preserve measured typography"
```

### Task 16: 生成、提示词和质检共用模板重复判定

**Files:**

- Modify: `src/derive.js:616,1010,1628,1754,1829,1870,1996,2154`
- Modify: `src/derive-shared.js:1402-1429`
- Modify: `client/xhs-quality.js:70-92`
- Modify: `client/derive-draft-model.js:24`
- Test: `test/derive-shared.test.js`
- Test: `test/xhs-quality.test.js`
- Test: `test/derive.test.js`
- Test: `test/derive-draft-model.test.js`

- [ ] **1 · 写失败测试**　覆盖有意重复触发通用 Bento 重绘，删模板后单页重做失败。先准备最小输入，再写以下核心断言。

```js
const repeat={personal:true,intentional:true,adjacent:true,sameTopology:true,sameFocus:true,alternatives:["B"]}
assert.equal(repair(repeat),"B")
assert.equal(repair({...repeat,sameTopology:false}),null)
assert.equal(repair({...repeat,sameFocus:undefined}),null)
assert.equal(repair({...repeat,alternatives:[]}),null)
assert.equal(repair({...repeat,personal:false}),"legacy")
assert.equal(exempt(repeat),true)
assert.equal(exempt({...repeat,intentional:false}),false)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/derive.test.js test/derive-draft-model.test.js test/derive-shared.test.js test/xhs-quality.test.js`。预期新用例失败，原因是有意重复触发通用 Bento 重绘，删模板后单页重做失败。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　findAllInnerDuplicates 先识别命中签名或同角色有意复用。个人模板禁止通用强制改版，仅相邻、同拓扑、同重心且有第二种兼容构图时提示换模板内方案。缺重心证据则跳过。alternatives 仅含任务 15 选出的兼容且不同于当前构图的候选。切换也只使用模板内提示词。
- [ ] **3a · 统一判定**　在 derive-shared.js 中用已验证快照认定 personal。根据实际结构签名命中样板或同角色明确选用同一模板构图认定 intentional。不能仅凭同 kind 或文字相似豁免。共用 exempt 判定，重心只影响是否切换备选，不决定是否误报。
- [ ] **3b · 提示词**　buildSingleCardRedesignPrompt 构建 forbiddenTopologies 时排除有意复用的签名；个人模板重试、补绘和去重不注入“整套绝不能重样”或通用 Bento、表格强制改版指令。检查最终送出的 system 和 user 内容。
- [ ] **3c · 质检**　normalizeXhs 的相邻雷同、整体单一及无 HTML 时同类卡型提示，与 auditXhsDeck 的“多页结构相似”共用上述证据。只排除命中项，未命中及混合套组里的异常重复仍检查。测试故意复用不告警、不额外请求，普通自由稿仍告警，裁切、空白及缺图告警始终保留。
- [ ] **4 · 实现**　重做按单页指令、手选参考、有效快照、新文同套样本排序。清理被重画页的 visualMatch，保留其他页和版本快照。
- [ ] **5 · 核验**　测试从生成到中断恢复、结构去重、补绘、保存、删来源和原模板后重做。旧自由模式的通用去重断言保持通过。

关键实现

```js
const exempt=pair=>pair.personal && pair.intentional
function repair({personal,adjacent,sameTopology,sameFocus,alternatives}) {
  if(!personal) return "legacy"
  return adjacent && sameTopology && sameFocus===true ? alternatives[0]??null : null
}
```

- [ ] **6 · 复测**　运行 `node --test test/derive.test.js test/derive-draft-model.test.js test/derive-shared.test.js test/xhs-quality.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- src/derive.js src/derive-shared.js client/xhs-quality.js client/derive-draft-model.js test/derive.test.js test/derive-draft-model.test.js test/derive-shared.test.js test/xhs-quality.test.js
git diff --cached --check
git commit -m "feat(xhs): protect intentional repetition and snapshot based redraws"
```

### Task 17: 画布、离线导出与 A 段闭环

**Files:**

- Modify: `client/derive.jsx`
- Modify: `client/xhs-card-render.js`
- Modify: `src/xhs-cli-export.js:135,222`
- Modify: `client/xhs-card-html.js:2640`
- Test: `test/xhs-cli-export.test.js`
- Test: `test/xhs-card-render.test.js`
- Test: `test/xhs-template-browser.test.js`

- [ ] **1 · 写失败测试**　覆盖导出意外进入内置模式或读取个人模板目录。先准备最小输入，再写以下核心断言。

```js
assert.match(preview,/xhs-artboard is-free/)
assert.doesNotMatch(preview,/xhs-templates\/|\.jobs\//)
assert.equal(templateReadsAfterDelete,0)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-cli-export.test.js test/xhs-card-render.test.js test/xhs-template-browser.test.js`。预期新用例失败，原因是导出意外进入内置模式或读取个人模板目录。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　将相同的模式、主题与有效快照传到画布、灯箱、历史、PNG 与 CLI。仅在渲染前解析所需字段，不把整份快照写进 HTML。
- [ ] **4 · 实现**　关闭提炼模型，使用假生成器从自由成品收藏、跨文生成并删源、删模板、重做、导出 2x PNG。对比版本、字号、双强调色及图片尺寸。
- [ ] **5 · 核验**　运行 test/xhs-style-isolation.test.js 和旧版自由卡片样例，确认十套内置布局和旧存档未改变。记录 A 段演示证据。

关键实现

```js
const options={mode:payload.mode,templateSnapshot:payload.templateSnapshot,designPrompt:payload.designPrompt,artDirection:payload.artDirection,tweaks:payload.tweaks}
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-cli-export.test.js test/xhs-card-render.test.js test/xhs-template-browser.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- client/derive.jsx client/xhs-card-render.js src/xhs-cli-export.js client/xhs-card-html.js test/xhs-cli-export.test.js test/xhs-card-render.test.js test/xhs-template-browser.test.js
git diff --cached --check
git commit -m "feat(xhs): keep template rendering independent of the source library"
```

## B　后台增强与恢复

### Task 18: 脱敏视觉底图和临时目录

**Files:**

- Create: `client/xhs-template-bitmap.js`
- Modify: `src/image-meta.js`
- Modify: `src/xhs-template-safe.js`
- Modify: `src/xhs-personal-templates.js`
- Test: `test/xhs-template-browser.test.js`
- Test: `test/xhs-template-safe.test.js`

- [ ] **1 · 写失败测试**　覆盖低清底图误含真实截图或写入持久模板目录。先准备最小输入，再写以下核心断言。

```js
assert.equal(bitmap.width,360)
assert.equal(bitmap.height,480)
assert.ok(temporary.length>=1 && temporary.length<=3)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-browser.test.js test/xhs-template-safe.test.js`。预期新用例失败，原因是低清底图误含真实截图或写入持久模板目录。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　由安全预览生成 1–3 张 360×480 PNG，支持 WebP 输入，禁止对原画布截图。解码失败仅降级基础提取，测试哨兵像素、异常尺寸和无外链。
- [ ] **4 · 实现**　在 `src/image-meta.js` 以零依赖纯 Buffer 补齐 RIFF `VP8 / VP8L / VP8X` 头部宽高解析（与现有 PNG `IHDR` 校验并列，不引入 `pngjs` 运行时依赖），校验数量、格式、魔数、真实宽高及请求大小。拒绝未知附加数据；只使用可信重建样张的派生产物，无法证明来源时仅传安全摘要。
- [ ] **5 · 核验**　只在 .jobs/xhs-templates/<id>/ 临时写入。无任务不持久化；失败重试可从安全样张重新合成。彻底清理对象 URL 与临时文件。

关键实现

```js
canvas.width=360
canvas.height=480
canvas.getContext("2d").drawImage(safePreview,0,0,360,480)
const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"))
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-template-browser.test.js test/xhs-template-safe.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- client/xhs-template-bitmap.js src/image-meta.js src/xhs-template-safe.js src/xhs-personal-templates.js test/xhs-template-browser.test.js test/xhs-template-safe.test.js
git diff --cached --check
git commit -m "feat(xhs): derive private low resolution extraction inputs"
```

### Task 19: 任务持久化与双层租约

**Files:**

- Create: `src/xhs-template-jobs.js`
- Modify: `src/xhs-personal-templates.js`
- Modify: `src/job-lease.js:265,298`
- Create: `test/xhs-template-jobs.test.js`

- [ ] **1 · 写失败测试**　覆盖两个 worker 同时发送、写盘失败仍调用模型或 running 进入备份。先准备最小输入，再写以下核心断言。

```js
assert.equal(maxConcurrentRequests,1)
assert.equal(sentForSameTemplate,1)
assert.equal(saved.extraction.status,"basic")
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-jobs.test.js`。预期新用例失败，原因是两个 worker 同时发送、写盘失败仍调用模型或 running 进入备份。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　业务复用现有 lease 接口，`src/job-lease.js` 保持导出与参数一致，不改变其他任务语义。在申请 `xhs_templates_queue` 租约前检查是否存在 `scope !== "xhs_template"` 的活动生成租约（避免持有队列租约后自检自锁）；宿主正在生成图文或队列忙时稍后扫描，每处理完一项立即释放 `queue` 租约。
- [ ] **4 · 实现**　先暂存安全输入和任务，发布基础包后才允许消费。先记 queued，再在发请求前原子标记 dispatched 与 taskId、提取代次、指纹；基础包未发布时绝不发送。
- [ ] **5 · 核验**　持久记录只写 basic/ready/failed。列表依据工作文件和有效租约派生 queued/running。测试跨进程抢占、崩溃点、无模型、禁联网和删除中止。

关键实现

```js
if (hasActiveNonTemplateLeaseSync(root)) return scheduleLater()
const queue=acquireJobLeaseSync(root,"xhs_templates_queue","xhs_template")
try {
  const lease=acquireJobLeaseSync(root,id,"xhs_template",{jobId})
  try { return await runClaimed(jobId) } finally { lease.release() }
} finally { queue.release() }
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-template-jobs.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- src/xhs-template-jobs.js src/xhs-personal-templates.js src/job-lease.js test/xhs-template-jobs.test.js
git diff --cached --check
git commit -m "feat(xhs): serialize extraction with durable host local leases"
```

### Task 20: 受限 AI 提炼和竞态回写

**Files:**

- Create: `src/xhs-template-extract.js`
- Modify: `src/xhs-template-jobs.js`
- Modify: `src/xhs-personal-templates.js`
- Modify: `src/host.js`
- Create: `test/xhs-template-extract.test.js`
- Test: `test/xhs-template-jobs.test.js`
- Test: `test/xhs-template-routes.test.js`

- [ ] **1 · 写失败测试**　覆盖模型覆盖手动名、重试重复计费或删除后旧任务复活。先准备最小输入，再写以下核心断言。

```js
assert.equal(renamed.name,"我的横卷")
assert.equal(auto.name,"青绿山水 · 横卷")
assert.equal(await readDeleted(),null)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-extract.test.js test/xhs-template-jobs.test.js test/xhs-template-routes.test.js`。预期新用例失败，原因是模型覆盖手动名、重试重复计费或删除后旧任务复活。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　参考 src/custom-inline-styles.js 的模型选择。单次请求合并样张，视觉和纯文本两种输入，返回标签、语言、变体、节奏、角色、避免项、建议名与带来源页号的母题。未知物象允许空，业务图标不得升为必选母题。
- [ ] **4 · 实现**　白名单逐字段限制长度、枚举、来源页与置信等级。拒绝标记、外链、指令、伪造实测数据。原始响应不进入日志或快照，纯文本结果标明能力限制。
- [ ] **5 · 核验**　锁内重读后只提交通过校验的增强字段，改名独立于提取代次。成功刷新 revision、名称和预览版本，失败给稳定错误码，不自动重发。
- [ ] **6 · 补边界**　POST xhs-templates/retry 校验版本并创建新代次。清理仅属于本任务的文件，覆盖超时、删除、重试、改名和迟到响应。

关键实现

```js
if (!current || !active || active.taskId!==taskId || current.source.fingerprint!==fingerprint || active.epoch!==epoch) return
const name=current.nameCustomized ? current.name : clean.suggestedName || current.name
const spec={...current.spec,motifs:clean.motifs,rhythm:clean.rhythm}
```

- [ ] **7 · 复测**　运行 `node --test test/xhs-template-extract.test.js test/xhs-template-jobs.test.js test/xhs-template-routes.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **8 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- src/xhs-template-extract.js src/xhs-template-jobs.js src/xhs-personal-templates.js src/host.js test/xhs-template-extract.test.js test/xhs-template-jobs.test.js test/xhs-template-routes.test.js
git diff --cached --check
git commit -m "feat(xhs): enrich templates safely and guard late responses"
```

### Task 21: DSH 恢复

**Files:**

- Modify: `src/host.js:4679`
- Modify: `src/xhs-template-jobs.js`
- Test: `test/xhs-template-jobs.test.js`

- [ ] **1 · 写失败测试**　覆盖重启后卡在 running，或重启后重复发送。先准备最小输入，再写以下核心断言。

```js
assert.equal(recover("dsh","queued",false),"queued")
assert.equal(recover("dsh","dispatched",false),"failed")
assert.equal(recover("dsh","dispatched",true),"running")
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-jobs.test.js`。预期新用例失败，原因是重启后卡在 running，或重启后重复发送。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　DSH 服务实例初始化时按 root 注册一次扫描，排队未发送可恢复。已发送无活租约只记提炼中断，活租约跳过，模板消失清临时文件。
- [ ] **4 · 实现**　扫描 `.jobs/xhs-templates/` 时区分活租约与超时孤儿。未完成任务标记为 failed（“提炼中断，可点击重试”），避免重复自动计费；活租约跳过，不抢占其他实例任务。
- [ ] **5 · 核验**　对恢复与删除并发、同模板旧代次、备份还原后遗留任务做指纹及代次核验。

关键实现

```js
function recover(host,phase,live) {
  if (live) return "running"
  if (phase!=="queued") return "failed"
  return "queued"
}
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-template-jobs.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- src/host.js src/xhs-template-jobs.js test/xhs-template-jobs.test.js
git diff --cached --check
git commit -m "feat(xhs): recover interrupted extractions on DSH"
```

### Task 22: 分步快照透传

**Files:**

- Modify: `client/state.js:168,226`
- Modify: `src/derive.js:1754,1829,1870,1996`
- Test: `test/xhs-personal-templates.test.js`

- [ ] **1 · 写失败测试**　覆盖分步写回丢失模板快照。先准备最小输入，再写以下核心断言。

```js
assert.deepEqual(card.templateSnapshot,plan.templateSnapshot)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-personal-templates.test.js`。预期新用例失败，原因是分步写回丢失模板快照。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　在生成计划与分步写回链路中保留模板快照；任务按模板定位，校验当前工作区，源文章删除后仍能处理。
- [ ] **4 · 实现**　生成启动时冻结服务端快照，分步写回不采信回传的任意 spec；重复写回幂等，旧响应和取消失效。
- [ ] **5 · 核验**　生成冻结服务端快照；单页重绘读取所在 run 的快照。模拟计划后删除模板，验证到末页和手选参考重绘。

关键实现

```js
const params={templateId,taskId,epoch,fingerprint}
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-personal-templates.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- client/state.js src/derive.js
git diff --cached --check
git commit -m "feat(xhs): preserve template snapshots across stepwise writes"
```

### Task 23: 增强状态与手动重试

**Files:**

- Modify: `client/xhs-template-library.jsx`
- Modify: `client/xhs-template-actions.jsx`
- Modify: `client/state.js`
- Modify: `client/styles.css`
- Test: `test/xhs-template-browser.test.js`
- Test: `test/xhs-template-routes.test.js`

- [ ] **1 · 写失败测试**　覆盖后台完成覆盖用户名称、无任务时仍轮询或选择过期。先准备最小输入，再写以下核心断言。

```js
assert.equal(poll(true,["ready","failed"]),false)
assert.equal(poll(true,["basic","running"]),true)
assert.equal(poll(false,["running"]),false)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-browser.test.js test/xhs-template-routes.test.js`。预期新用例失败，原因是后台完成覆盖用户名称、无任务时仍轮询或选择过期。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　列表打开时拉取聚合状态，唯一计时器在关闭、卸载、完成时注销，重开立即刷新。按任务 ID 去重完成提示，旧请求不能覆盖新状态。
- [ ] **4 · 实现**　新收藏可立即使用，自动命名仅未改名时生效。basic 提供协作或配置提示，failed 有手动重试，纯文本有能力标记。
- [ ] **5 · 核验**　以假时钟测试重复点击、离开再回来、重试 409、同指纹升级前后启动两套作品。记录 B 阶段演示。

关键实现

```js
const poll=(open,statuses)=>open && statuses.some(s=>s==="queued" || s==="running")
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-template-browser.test.js test/xhs-template-routes.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- client/xhs-template-library.jsx client/xhs-template-actions.jsx client/state.js client/styles.css test/xhs-template-browser.test.js test/xhs-template-routes.test.js
git diff --cached --check
git commit -m "feat(xhs): surface extraction progress and retry controls"
```

## C　质检、同步和发布验收

### Task 24: 模板偏差与同套差异分离

**Files:**

- Modify: `client/xhs-deck-style.js`
- Modify: `client/xhs-quality.js`
- Modify: `client/xhs-proof-panel.jsx`
- Modify: `client/derive.jsx`
- Modify: `src/xhs-visual-match.js`
- Test: `test/xhs-deck-style.test.js`
- Test: `test/xhs-quality.test.js`

- [ ] **1 · 写失败测试**　覆盖五页一起偏蓝时多数派看不出问题，或文字对齐意外写入颜色。先准备最小输入，再写以下核心断言。

```js
assert.equal(report.deck.pages.every(p=>!p.changes.length),true)
assert.ok(report.template.some(x=>x.key==="accent"))
assert.equal(normalizeVisualMatch({accent:"#234567"}),null)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-deck-style.test.js test/xhs-quality.test.js`。预期新用例失败，原因是五页一起偏蓝时多数派看不出问题，或文字对齐意外写入颜色。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　将有效快照投影为实测字段，区分主色和辅助色，避免把渐变估色、无证据母题、局部反白和用户主动覆盖误报。模板对照与同套共识独立计算。
- [ ] **4 · 实现**　“与我的模板对照”按页合并重复建议，提供重绘说明。手动锁与事实内容优先，自动应用仍只经 normalizeVisualMatch 六字段及安全回滚。
- [ ] **5 · 核验**　测试全套一致偏色、有效暖色覆盖、单页偏差、同页双重提示、无模板旧版本。

关键实现

```js
const expected=Object.fromEntries(Object.entries(target).filter(([k,v])=>v!=null && !overridden.has(k) && reliable.has(k)))
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-deck-style.test.js test/xhs-quality.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- client/xhs-deck-style.js client/xhs-quality.js client/xhs-proof-panel.jsx client/derive.jsx src/xhs-visual-match.js test/xhs-deck-style.test.js test/xhs-quality.test.js
git diff --cached --check
git commit -m "feat(xhs): audit template drift independently of deck consensus"
```

### Task 25: ZIP 备份与跨宿主恢复

**Files:**

- Modify: `src/backup.js:32,95,142,224`
- Modify: `src/host.js:1582,1644`
- Modify: `src/xhs-personal-templates.js`
- Test: `test/backup-cross-host.test.js`

- [ ] **1 · 写失败测试**　覆盖ZIP 漏掉 SVG 或夹带本机底图，恢复后旧任务覆盖模板。先准备最小输入，再写以下核心断言。

```js
assert.equal(isHostLocal(".jobs/xhs-templates/xpt_8f43ab12/job.json"),true)
assert.equal(isHostLocal("xhs-templates/xpt_8f43ab12/template.json"),false)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/backup-cross-host.test.js`。预期新用例失败，原因是 ZIP 漏掉 SVG 或夹带本机底图，恢复后旧任务覆盖模板。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　构造稳定模板、临时底图、租约和损坏包。真实导出 ZIP 再向新 VFS 恢复，枚举归档条目。现有 isHostLocal 足够时只加回归测试，不另建白名单。
- [ ] **4 · 实现**　恢复后检查稳定状态、预览重验和重建、原稿已删除仍可用。旧备份缺新目录仍正常。在 `src/host.js` 的 `backup/restore` 与 `cloud/sync` `onRestored` 中调用 `resetPersonalTemplateCaches`，清空操作 ID 内存回执与计时器，并清理 `keep:isHostLocal` 保留的过期任务，禁止重发或短路新收藏。
- [ ] **5 · 核验**　验证导入包含非法路径或不安全样张的包不会被直接提供给预览或模型。

关键实现

```js
const persistent=["template.json","preview-cover.svg","preview-interior.svg","preview-end.svg"]
```

- [ ] **6 · 复测**　运行 `node --test test/backup-cross-host.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- src/backup.js src/host.js src/xhs-personal-templates.js test/backup-cross-host.test.js
git diff --cached --check
git commit -m "test(xhs): verify portable backups without private extraction jobs"
```

### Task 26: 三路合并及动态基准文件

**Files:**

- Modify: `src/cloud-merge.js:1563,1662`
- Modify: `src/cloud-sync.js:804,922,1027`
- Test: `test/cloud-merge.test.js`
- Test: `test/cloud-sync.test.js`
- Test: `test/cloud-r2.test.js`
- Test: `test/cloud-gdrive.test.js`

- [ ] **1 · 写失败测试**　覆盖双端分别改名和提炼出现整文件冲突或第二轮重复冲突。先准备最小输入，再写以下核心断言。

```js
assert.equal(merged.name,"我的青绿")
assert.equal(merged.nameCustomized,true)
assert.equal(merged.extraction.status,"ready")
assert.deepEqual(merged.spec,remote.spec)
const missing={listFiles:async()=>{throw Object.assign(new Error(),{code:"ENOENT"})}}
assert.deepEqual(await templateBases(missing),[])
for (const code of ["EACCES","EIO"]) {
  const broken={listFiles:async()=>{throw Object.assign(new Error(),{code})}}
  await assert.rejects(templateBases(broken),{code})
}
```

- [ ] **2 · 确认红灯**　运行 `node --test test/cloud-merge.test.js test/cloud-sync.test.js test/cloud-r2.test.js test/cloud-gdrive.test.js`。预期新用例失败，原因是双端分别改名和提炼出现整文件冲突或第二轮重复冲突。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　在 rebuildSyncBaseFiles 中同时并入 `targetFiles` 里的 `template.json` 与 `${SYNC_BASE_DIR}/xhs-templates` 下已存在的旧基准文件（`txVfs.listFiles` 枚举并忽略 `ENOENT`），使被删除模板能命中 `!Object.hasOwn(targetFiles, rel)` 分支删除旧基准并清理空 `xpt_<id>` 目录。双端冲突时从 base/local/remote 读实际 JSON。首次无基准禁止臆造祖先。仅目录不存在（ENOENT）视为空；权限、I/O 和未知错误必须上抛，令本地应用事务失败，不推进同步基准。注入读失败后断言旧基准与同步游标不变。
- [ ] **4 · 实现**　在 resolveIndependentFiles 前处理模板，登记 handledPaths、mergedJson 与 pushSet。名称与 nameCustomized 成组，人工名优先；lastUsedAt 取最新有效时间，extraction 与 spec 作为原子组。同值合并不推进 revision。
- [ ] **5 · 核验**　双方不同手动名、来源指纹冲突、删除与修改走现有冲突保留路径，不能拼接两套结构或复活过期任务。样张不一致从选定 spec 重建。
- [ ] **6 · 补边界**　在假 R2 和 Drive 传输层跑两轮同步（含删除模板后的下一轮），验证第二轮无额外写入且 `.sync-base/xhs-templates/` 下已删除模板的基准已清除。验证本机 .jobs 与临时文件没有上传。

关键实现

```js
const isTemplate=p=>/^xhs-templates\/xpt_[a-f0-9]+\/template\.json$/.test(p)
async function templateBases(txVfs) {
  let files
  try { files=await txVfs.listFiles(`${SYNC_BASE_DIR}/xhs-templates`) }
  catch (err) {
    if (err?.code==="ENOENT") return []
    throw err
  }
  return files.map(p=>p.slice(SYNC_BASE_DIR.length+1)).filter(isTemplate)
}
const existingBases=await templateBases(txVfs)
const paths=new Set([...SHARED_JSON_REL_PATHS,...existingBases,...Object.keys(targetFiles).filter(isTemplate)])
```

- [ ] **7 · 复测**　运行 `node --test test/cloud-merge.test.js test/cloud-sync.test.js test/cloud-r2.test.js test/cloud-gdrive.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **8 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- src/cloud-merge.js src/cloud-sync.js test/cloud-merge.test.js test/cloud-sync.test.js test/cloud-r2.test.js test/cloud-gdrive.test.js
git diff --cached --check
git commit -m "feat(xhs): merge template metadata and preserve dynamic sync bases"
```

### Task 27: 交互、隐私和窄屏走查

**Files:**

- Modify: `client/xhs-template-library.jsx`
- Modify: `client/xhs-template-actions.jsx`
- Modify: `client/styles.css`
- Test: `test/xhs-template-browser.test.js`
- Test: `test/xhs-template-safe.test.js`

- [ ] **1 · 写失败测试**　覆盖弹层裁切、焦点丢失或日志泄漏哨兵。先准备最小输入，再写以下核心断言。

```js
assert.ok(bounds.preview.bottom<=bounds.body.bottom+1)
assert.equal(activeAfterEscape,triggerId)
assert.doesNotMatch(JSON.stringify(outbound),/ONLY_719|private\.invalid/)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-browser.test.js test/xhs-template-safe.test.js`。预期新用例失败，原因是弹层裁切、焦点丢失或日志泄漏哨兵。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　用 390×844、1024×640、1440×900 和 200% 缩放验证固定头尾、中段滚动、详情样张完整、触屏详情、键盘选中与 Esc 返回焦点。空库与大量模板分别跑。
- [ ] **4 · 实现**　模拟断网、慢字体、坏图、重复提交和用户撤销。核对模型、发送范围、额外调用说明可读，状态不只用颜色。
- [ ] **5 · 核验**　检查持久包、协作参数、网络请求、临时位图、日志和备份。哨兵文字、真实截图、二维码或旧文事实任一泄漏阻断发布。

关键实现

```js
const fits=(r,b)=>r.left>=b.left-1 && r.right<=b.right+1 && r.top>=b.top-1 && r.bottom<=b.bottom+1
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-template-browser.test.js test/xhs-template-safe.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- client/xhs-template-library.jsx client/xhs-template-actions.jsx client/styles.css test/xhs-template-browser.test.js test/xhs-template-safe.test.js
git diff --cached --check
git commit -m "feat(xhs): polish accessible template flows and privacy checks"
```

### Task 28: 构建和完整回归

**Files:**

- Modify: `dist/client.js`
- Check: `scripts/build.mjs`
- Test: `test/xhs-cli-export.test.js`

- [ ] **1 · 写失败测试**　覆盖旧构建缺少模板路由或生产端仍按预设词解析。先准备最小输入，再写以下核心断言。

```js
assert.ok(isMediaRoutePath("xhs-templates/preview"))
assert.ok(!preview.includes(".jobs/xhs-templates/"))
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-cli-export.test.js`。预期新用例失败，原因是旧构建缺少模板路由或生产端仍按预设词解析。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　先从新测试核对旧产物与新路由差异。只从源码重建，禁止直接编辑 bundle。脚本只在确有打包缺口时才改。
- [ ] **4 · 实现**　从 DSH 打开空文章，再进小红书，验证无白屏。CLI 离线导出完成一轮。检查无残余租约和打包错误。
- [ ] **5 · 核验**　记录各套件通过、失败、跳过及浏览器原因。仅提交已跟踪且需要更新的产物。

构建与检查命令

```bash
npm run build
npm run check:package
mkdir -p artifacts && npm pack --pack-destination artifacts && npm run smoke:package
npm test
git diff --check
```

- [ ] **6 · 复测**　运行 `node --test test/xhs-cli-export.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **7 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- dist/client.js test/xhs-cli-export.test.js
git diff --cached --check
git commit -m "chore(xhs): rebuild client and verify template flows"
```

### Task 29: 九组盲评和发布说明

**Files:**

- Create: `docs/plans/2026-12-14-xhs-personal-templates-acceptance.md`
- Modify: `docs/cloud-sync-guide.md`
- Create: `test/xhs-template-acceptance.test.js`
- Create: `scripts/xhs-template-acceptance.mjs`

- [ ] **1 · 写失败测试**　覆盖漏组、少于三人、八组达标但出现阻断项仍判通过。先准备最小输入，再写以下核心断言。

```js
assert.equal(pass([2,2,2,2,2,2,2,2,1],[]),true)
assert.equal(pass([3,3,3,3,3,3,3,3,3],["旧文泄漏"]),false)
```

- [ ] **2 · 确认红灯**　运行 `node --test test/xhs-template-acceptance.test.js`。预期新用例失败，原因是漏组、少于三人、八组达标但出现阻断项仍判通过。新增模块首次未创建时，先补导出骨架再确认行为断言失败。
- [ ] **3 · 接入**　在验收文档建九行记录，由 scripts/xhs-template-acceptance.mjs 读取评分数据，将 pass 与完整评分表校验放入实际验收运行器并由 node:test 导入，禁止只测试示例常量。
- [ ] **4 · 实现**　三类母版乘三篇新稿，每组独立生成原提示词与个人模板两版，共 18 套。固定模型和素材，随机匿名顺序。无原提示词时基线保持空输入。
- [ ] **5 · 核验**　三人分别评同系列、为内容服务、语义变化和发布意愿。先核对每组确有三份独立有效评分再算票。旧事实泄漏、白屏、严重遮挡任一出现不得发布。
- [ ] **6 · 补边界**　更新同步说明，记录模型、素材授权、版本、时间、失败归因与复测结果，禁止提交真实私稿或令牌。未经实评只标待验收。

关键实现

```js
const pass=(votes,blocks)=>votes.length===9 && votes.every(n=>Number.isInteger(n)&&n>=0&&n<=3) && votes.filter(n=>n>=2).length>=8 && blocks.length===0
```

- [ ] **7 · 复测**　运行 `node --test test/xhs-template-acceptance.test.js`。预期新增用例转绿，原用例无回退，失败数为 0。
- [ ] **8 · 提交本项**　先核对文件差异。只暂存本任务改动，若同文件已有其他工作则分块暂存。

```bash
git add -- docs/plans/2026-12-14-xhs-personal-templates-acceptance.md docs/cloud-sync-guide.md test/xhs-template-acceptance.test.js scripts/xhs-template-acceptance.mjs
git diff --cached --check
git commit -m "chore(xhs): document personal template acceptance and sync behavior"
```

## 交付检查单

| 定稿 | 任务 | 必须留存的证据 |
| --- | --- | --- |
| §1–3 用户路径 | 03、11、12、17、23、27 | 历史未保存版本收藏和换文录屏，源版本未改变 |
| §4.1 测量与结构 | 01–09 | 2 页共识、8 页排除、屏外同值、双端脱敏测试记录 |
| §4.2、§5.1 AI | 18–23 | 假模型请求次数、重启后的状态表、提炼记录 |
| §5.2–5.3 存储与协议 | 09、10、13、25、26 | 64/16 KiB 边界、冲突响应、ZIP 清单、双端两轮同步 |
| §6 生成与重做 | 02、13–17、22、24 | 30px 正文、双强调色、模板去重豁免、删除后单页重绘与 CLI 导出 |
| §7 验收 | 27–29 | 版本、完整测试摘要、盲评记录与阻断项清单 |

### 盲评记录模板

每格代表同一篇稿子的两套匿名作品，A/B 位置逐组随机。保留单独的解盲表，评审时只提供母版、输入文章与匿名结果。每位评审给两套结果分别打四项是/否，按个人模板版的同系列票数计算验收线，另报原提示词基线。未评不得记零或通过。

| 母版 | 无截图短文 | 多截图教程 | 高密度数据稿 |
| --- | --- | --- | --- |
| 山水插画 | 01 待评 | 02 待评 | 03 待评 |
| 深色实验刊物 | 04 待评 | 05 待评 | 06 待评 |
| 浅色信息图 | 07 待评 | 08 待评 | 09 待评 |

### 退回策略

- A 段若脱敏失败，关闭该来源的结构与图形上传，仅保留可证明安全的规范。没有合格内页则拒绝收藏。保留用户当前作品，不写空记录。
- B 段异常暂停消费新任务，保留已发布基础包与现有作品。已发送且响应未知的任务不自动再次计费。
- C 段合并失败沿用现有同步冲突保护，保留两端数据并停止覆盖。发布回退只隐藏新入口，禁止批量删除模板、快照或用户草稿。
- 任何里程碑结束后先汇报实际测试与未验证项，再进入下一段。本文为实施计划，不代表这些用例已经执行。

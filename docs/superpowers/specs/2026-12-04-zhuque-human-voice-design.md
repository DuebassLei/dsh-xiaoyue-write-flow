# 小钥真人叙事与朱雀高人工率同源升级设计文档

- **日期**：2026-12-04（v3 · 终版，已合并全部工程复核修订）
- **范围定位**：中型跨端项目（涵盖全局写作 Skill 与全局规则同步 + `dsh-xiaoyue-write-flow detect` 唯一检测内核 + `dsh-xiaoyue-write-flow` 写稿/去 AI 味管线升级 + 本机个人风格带备份重应用 + 历史旧稿实测与留出泛化验证）

---

## 1. 背景与核心问题（Intent & Why）

目前作者日常写公众号长文使用全局 Skill `xiaoyue-writing-voice`（同时本机存在全局规则 `~/.factory/AGENTS.md` 与历史目录 `AGENTS.md`），并在 `dsh-xiaoyue-write-flow`（小钥写作工作流）中内置了 `skills/writer.md`、`skills/humanizer.md`、`skills/zhuque.md` 与 `src/pipeline.js` 的朱雀质检一键改稿管线。但实测发现，历史产出的公众号文章（位于 `/Users/xiaoyue/Downloads/小钥公众号文章`）在腾讯云朱雀 AI 检测（`zhuque-text/classify`）中**人工特征普遍仅 0%–6.5%（疑似 AI 高达 93%+）**，去 AI 味严重不到位。

与此同时，作者准备了 5 篇对标样本（位于仓库根目录 `./content`，作者为数字生命卡兹克、刘聪NLP；**仅作本地研究样本，须在 `.gitignore` 中加入 `/content/` 防止误提交**），实测朱雀人工特征达 **89.3%–100%（其中 4 篇为 100% 人工、0 段标红）**。

通过对两边共 15 篇文章（约 7.5 万字正文）做全量句法统计与朱雀分段打分对比，定位出真正的病根：

| 统计维度 | `./content` 真人标杆（5 篇，89%–100% 人工） | `小钥` 历史旧稿（10 篇，0%–6.5% 人工） | 根因诊断 |
| --- | ---: | ---: | --- |
| **逗句比（`，` ÷ `。`）** | **2.38** | **1.46** | 旧稿把句子切得过碎，呈现「精修文案短句」指纹；真人像聊天一样两三个逗号顺着呼吸往下接 |
| **冒号密度（每千字 `：`）** | **0.6** | **6.7**（11 倍） | 旧稿高频用冒号引出解释与清单（`表单只有三项：…`），是中文大模型极强的结构化生成信号 |
| **直角引号密度（每千字 `「」`）** | **0.1** | **3.0**（30 倍） | 旧稿给大量普通动词、按钮、概念框上 `「」`，高度撞车 Claude 中文输出特征 |
| **无逗号急停单句段占比** | **13.5%** | **22.9%** | 旧稿遍布「第一眼我愣了一下。」「是我。」这类刻意雕琢的剧本式急停短句 |
| **≥ 3 逗号长呼吸段占比** | **37.1%** | **27.2%** | 真人叙事包含大量一逗到底的因果、犹豫、动作连贯长句，且保留未修平的同词复现 |

此外还存在四个工程与规则层面的系统性漏洞：
1. **全局规则与新去 AI 味方向正面冲突**：本机 `~/.factory/AGENTS.md` 与 `/Users/xiaoyue/Downloads/小钥公众号文章/AGENTS.md` 在第 3、4、5、7、10 节仍明确要求「极短段落、大量单句成段」「按钮原话一律用「」」「开头示范『最值钱的地方不是 A，而是 B』」「每场景用短小结或金句收住」「对仗短句收尾」——若不同步更新，其他读取全局规则的 Agent 会持续产出高 AI 味写法。
2. **本机个人风格覆盖导致仓库 `skills/writer.md` 不生效**：本机 `~/.dsh/dsh-xiaoyue-write-flow/skills/writer.md` 是带 `managed_by: dsh-xiaoyue-write-flow-personal-style` 的托管覆盖文件，`loadSkill()` 优先读取它；且 `applyWritingStyle()`（`src/writing-style.js:296-301`）仅在文件非托管或被手工改过时自动备份，未改过的托管文件会被直接覆盖。因此必须在更新 `renderWriterSkill()` 后，**先手工备份，再完整重应用个人风格**。
3. **叙事平铺直叙缺起伏**：容易滑向「第一步怎么做、第二步怎么做」的无阻碍说明书，缺少像老朋友坐旁边谈心一样的「起心动念 → 动手遇阻/怀疑 → 排查解决 → 跑通喜悦 → 顺手底层思考」故事弧线，以及站在读者视角的逐段信息增量。
4. **检测纯文本污染与原始 Prompt 误丢**：`src/layout.js` 的 `detectionText()` 未剥离 HTML 注释（旧稿 3 处）、飞书反斜杠转义媒体行（如 `\[xxx\.mp4\]`，旧稿 6 篇出现）、`[图：`（36 处）与 `【待补：`（19 处）；同时 `plainMd` 用 `([\w-]*)` 解析代码块语言，将旧稿里的 17 个 ```` ```Plain Text ```` 截成 `plain`、6 个 ```` ```Bash ```` 截成 `bash`，因不在 `prompt/promptbox/text/''` 白名单内而把作者最像真人的原始 Prompt 整块丢弃。

---

## 2. 目标、非目标与反目标（Goals, Non-Goals & Anti-Goals）

### 2.1 目标（Goals）
1. **重构全局 `xiaoyue-writing-voice` Skill 并迁移对齐软链规范**：
   - 将现有真实目录 `/Users/xiaoyue/.gemini/config/skills/xiaoyue-writing-voice` **整体移动（`mv`）**至 `/Users/xiaoyue/.agents/skills/xiaoyue-writing-voice`，再在 `/Users/xiaoyue/.gemini/config/skills/xiaoyue-writing-voice` 建立指向 `../../../.agents/skills/xiaoyue-writing-voice` 的软链（与本机其他 Skill 方向保持一致，已确认 Codex 与 Droid 共同读取同一份真源）。
   - 融合作者人设、从旧 `writer.md` 迁入的接地气个人口头禅（**取消数量配额、剔除夸张易假词、彻底移除 `> 💡 思维引导`**）、朋友谈心故事弧线、逐段读者信息增量原则，以及从 `./content` 逆向提炼的「真人句法指纹」。
   - 内置轻量薄包装脚本 `scripts/zhuque-check.mjs`，**唯一调用 `dsh-xiaoyue-write-flow detect --json`**（无重复清洗兜底实现，找不到 CLI 时明确报错并提示安装/路径）。
2. **同步清理冲突的全局写作规则**：
   - 同步更新 `/Users/xiaoyue/.factory/AGENTS.md` 与 `/Users/xiaoyue/Downloads/小钥公众号文章/AGENTS.md` 的第 3、4、5、7、10 节，彻底消除与新真人句法冲突的旧条款；在 `style-guide.md` 顶部标注其为「历史 10 篇旧稿统计档案（句法规范已由新版 `AGENTS.md` 与 `xiaoyue-writing-voice` 取代）」。
3. **同步升级 `dsh-xiaoyue-write-flow` 小钥写作工作流（检测内核 + 写稿 + 去 AI 味一键处理 + 本机带备份重应用）**：
   - **保护第三方样本**：在 `.gitignore` 中添加 `/content/`（锚定仓库根目录）。
   - **单一真源检测内核（`src/layout.js` + `src/article.js` + `src/zhuque.js` + `src/syntax-metrics.js` + `src/cli.js`）**：
     - 不修改 `vendor/layout/layout.js`，在 `src/layout.js` 与 `src/article.js` 修补清洗、转义边界、Prompt 保留规则与段落对齐。
     - 在 `src/zhuque.js` 中保留 `order` 字段并新增片段到段落的反向映射 `blocks`。
     - 新增 `src/syntax-metrics.js` 计算句法体检指标，扩展 `dsh-xiaoyue-write-flow detect --json` 输出 `metrics` 与 `flaggedSegments`。
   - **升级默认与个人风格写稿底座（`skills/writer.md` + `src/writing-style.js`）**：
     - 剥离 `skills/writer.md` 中的小钥专属身份/口癖与 `> 💡 思维引导`，换上通用实战朋友谈心叙事 + 真人句法底座。
     - 更新 `src/writing-style.js` 的 `renderWriterSkill()` 注入真人句法底线；**先手工备份本机 `skills/writer.md`、`skills/headline.md` 与 `style-profile.json`**，再提取 `.profile` 通过 `dsh-xiaoyue-write-flow style apply -`（**不加 `--no-headline`**）重应用并核验 `writer.md` 生效及 `headline.md` 的「数据复盘规则」无损保留。
   - **升级去 AI 味管线（`skills/humanizer.md` + `skills/zhuque.md` + `src/pipeline.js`）**：
     - 清理 `humanizer.md` 中 6 处指向不存在的 `references/*.md` 悬空读取指令，改为内联正反句法范例。
     - 将「真人句法四刀」写入 `humanizer.md`、`zhuque.md` 及 `FIX_RULES` / `BATCH_RULES`，重新构建产物。
4. **真实旧稿闭环实测与留出泛化验证**：
   - 从 `/Users/xiaoyue/Downloads/小钥公众号文章` 选取 3 篇高 AI 味旧稿（基线 < 20% 人工）做闭环压测，改写输出到**同级目录** `/Users/xiaoyue/Downloads/小钥公众号文章-humanized/`。
   - 验收期间若迭代优化 Skill 规则，**最多迭代 3 轮**，且**事实零丢失与自然人声优先于分数**；规则定稿后，再额外选取 **1 篇未参与调规则的留出旧稿**实测复核泛化效果。

### 2.2 非目标（Non-Goals）
- 不修改 `vendor/layout/layout.js`（保持 `test/layout-golden.test.js` 对整页 HTML 与横幅 SVG 输出的 SHA-256 黄金锁零波动）。
- 不改造 `dsh-xiaoyue-write-flow` 前端 React 界面交互。
- 不开发依赖外部 LLM API Key 的独立后台改稿守护进程。

### 2.3 反目标（Anti-Goals：即使分数达标也视为失败）
- **严禁编造假困难、假报错或假情绪桥段**（不为了显得生动而硬写没发生过的反应）。
- **严禁为了凑配额硬塞口头禅或廉价网感词**（无情绪不硬加，硬塞同样触发朱雀判定）。
- **严禁修改或丢失原始事实、数字、原始 Prompt 与图片/视频链接**（原始 Prompt 代码块只参与检测打分，永不进入改写流程）。
- **严禁在命令历史或 Git 仓库里泄露明文朱雀 API Key**（不执行 `settings set --zhuque-key ...`，直接复用本机 `~/.dsh/dsh-xiaoyue-write-flow/settings.json`）。

---

## 3. 约束条件（Constraints）

1. **零新增依赖**：Node.js ≥ 20，全部使用 Node 原生模块，保持 `scripts/check-package.mjs` 的零依赖门禁通过。
2. **密钥与环境变量规范**：本机 `~/.dsh/dsh-xiaoyue-write-flow/settings.json`（权限 600）已存有朱雀 Key 与自定义 Endpoint，直接复用；`zhuque-check.mjs` 调用 CLI 时原样透传 `process.env`，由 `src/cli.js` 的 `resolveDataDir()` 统一处理 `DSH_HOME`。
3. **测试与构建门禁**：`npm test`、`npm run build`、`npm run check:package` 全绿；Skill 迭代遵循 `writing-skills` 的 RED-GREEN-REFACTOR 流程。
4. **旧稿零污染**：改写样本统一写入同级目录 `/Users/xiaoyue/Downloads/小钥公众号文章-humanized/`，不往原目录写入改写文件。

---

## 4. 方案比选与定案（Approaches）

| 方案 | 核心思路 | 优势 | 劣势 / 代价 |
| --- | --- | --- | --- |
| **方案一（已选定）**：「源头一体成型 + 统一检测 CLI 靶向闭环」同源架构 | 将人设口癖、谈心故事弧线、真人句法指纹融进 `xiaoyue-writing-voice`，通过薄包装脚本唯一调用 `dsh-xiaoyue-write-flow detect --json` 做句法体检 + 朱雀分段点杀；同源规则同步下沉至小钥写作工作流与全局 `AGENTS.md` | 初稿即具备高人工率，清洗/对齐逻辑全网唯一真源零漂移，直接复用 T3 当前对话模型免额外 LLM Key | 定稿前多跑 1–2 次检测命令（约 3–5 秒/次） |
| **方案二**：写稿 Skill 与独立去 AI 味 Skill 两阶段拆分 | 写稿只管故事与人设，另建独立去 AI 味 Skill 二次重构句法 | 非小钥稿件可单独调洗稿 Skill | 两阶段左右互搏：初稿仍产出高冒号碎短句，二次大改耗时翻倍且易洗丢气口 |
| **方案三**：独立全自动改稿 CLI 工具 | 后台脚本循环调外部 LLM API + 朱雀 API 批处理 | 适合无人值守批跑旧稿 | 需额外配外部 LLM Key，盲改破坏全文谈心连贯感 |

---

## 5. 详细设计（Detailed Design）

### 5.1 全局 Skill：`xiaoyue-writing-voice` 与全局规则同步

迁移操作：**移动（`mv`）**`/Users/xiaoyue/.gemini/config/skills/xiaoyue-writing-voice` → `/Users/xiaoyue/.agents/skills/xiaoyue-writing-voice`，再创建软链 `/Users/xiaoyue/.gemini/config/skills/xiaoyue-writing-voice -> ../../../.agents/skills/xiaoyue-writing-voice`。

```text
/Users/xiaoyue/.agents/skills/xiaoyue-writing-voice/
├── SKILL.md                      # 核心人设 + 谈心叙事引擎 + 真人句法指纹 + 闭环规程
├── references/
│   └── real-human-patterns.md    # 从 ./content 提炼的 8–12 组正反句法对照范例
└── scripts/
    └── zhuque-check.mjs          # 纯薄包装：唯一调用 dsh-xiaoyue-write-flow detect --json，无第二套清洗逻辑
```

#### A. 人设与口头禅使用原则（零配额、去夸张词）
- **身份底色**：15+ 年后端/云原生老程序员，重度 AI 工具与 Agent 实战玩家，像坐在读者旁边的老朋友边干活边聊，懂底层架构解耦，不端架子、不当教导主任。
- **彻底移除**：`> 💡 思维引导` 模块、`你可能会问`、`有人肯定想问`、`接下来才是重头戏`、`真正的重头戏还在下一步`，以及易滑向假经历/夸张腔的 `差点把电脑砸了`、`杀疯了`。
- **个人口头禅池（零硬性数量配额，只在真有对应情绪或判断时自然带出，没有情绪绝不硬塞）**：
  - **坦诚与插入**：`说实话`、`坦诚地讲` / `坦率地讲`、`讲道理`、`我个人觉得`、`这里多说一句`、`顺便提一下`、`老程序员碎碎念`
  - **遇阻与自嘲**：`折腾了好久`、`一脸懵`、`别问我怎么知道的`、`难顶`、`难绷`、`有点离谱`
  - **跑通与认可**：`真香`、`贼简单`、`直接看傻了`、`这个设计我很买账`、`亲测有效`
  - **工程动词**：`跑通`、`配一下`、`拉起来`、`调通`、`串起来`、`打通`、`手搓`、`翻车`、`鬼打墙`

#### B. 叙事引擎：「朋友谈心故事弧线」+「逐段读者信息增量」
1. **拒绝一路顺风的操作说明书**：每个核心实战章节按第一人称亲历推进——**起心动念/真实痛点 → 动手试探与阻碍 → 怎么排查解决 → 跑通那一刻的真实体感 → 顺手冒出的思考或取舍**。
2. **「不编假坑」双轨处理**：
   - 素材/原稿已有真实坑点（报错、方向反了、色调翻车等）：重点讲清怎么卡住、怎么救回来的。
   - 素材/原稿本身一步跑通：绝不编造假 Bug，改用**「动手前的怀疑/老经验预期差 → 现场试探 → 超出预期或顺手指出客观边界」**拉出波折；缺核心事实时留 `[可补：具体要补什么]`。
3. **逐段读者信息增量**：每一小段必须站在读者视角推进至少一项新东西（新事实/实测数据、新踩坑细节、新实操诀窍或新判断）；纯粹换词复述上一段的「段尾总结句」直接删掉，让段落自然停在事实或即时反应上。
4. **多案例故意不对称**：多案例实测必须拉开详略，不套同一份「背景 → 步骤 → 效果 → 总结」四段模板。

#### C. 从 `./content` 逆向提炼的「真人句法指纹」
1. **一逗到底的口语呼吸链（目标逗句比 ≥ 2.0，理想 2.2–2.8）**：用逗号和口语顺接词（`因为`、`所以`、`结果`、`而且`、`毕竟`、`反正`、`只不过`、`就是`）把因果和动作连成自然说话长句，避免把每半句话都用句号硬切。
2. **严控叙述冒号（目标每千字 `：` ≤ 1.5 个）**：除紧接独立代码块/引用块外，正文叙述优先用 `，就是`、`也就是`、`分别是`、`比如` 替代冒号 `：`。
3. **大幅减少直角引号 `「」`（目标每千字 `「」` ≤ 0.8 对）**：日常按钮、菜单、普通概念直接裸写融入句子，仅在专有作品名或首次点出特定术语时偶用。
4. **保留自然同词复现，压低剧本式独词急停段**：允许口语里自然的相邻复现（如 `提前拿到手了，拿到手之后……`），无逗号单句段占比控制在 **15% 以内**，≥ 3 逗号长呼吸段占比 **≥ 32%**。
5. **保留基础红线**：禁用二元对仗排比（`不是 A，而是 B`、`不仅……更是……`、`前者……后者……`）、三连排比、通稿词（`赋能`、`重塑格局`、`至关重要`、`与此同时`、`此外`）与对仗升华金句收尾。

#### D. `scripts/zhuque-check.mjs` 与无空档闭环状态机
- **纯薄包装架构（无第二套实现）**：
  - `scripts/zhuque-check.mjs` 仅负责定位并执行 `dsh-xiaoyue-write-flow detect <file.md> --json`（优先查 `XIAOYUE_WRITE_FLOW_CLI` 环境变量 → `PATH` 中的 `dsh-xiaoyue-write-flow` → 本机仓库 `/Users/xiaoyue/workspace/practice/dsh-xiaoyue-write-flow/bin/dsh-xiaoyue-write-flow.js`），原样透传 `process.env`（由 CLI 自己处理 `DSH_HOME`、`ZHUQUE_API_KEY` 与 `settings.json`），将返回的 JSON 格式化为终端友好的诊断报告（或支持 `--json` 原样透出）。
  - **若找不到 CLI，直接非零退出并打印清晰报错与安装/路径指引，绝不另写一套清洗或检测代码。**
- **无空档改写与停手状态机**（与 `zhuque.md` 噪声带纪律一致）：
  1. **`human >= 85%` 且无 `label=1` 硬 AI 段**：直接达标交付，附实测分数。
  2. **`80% <= human < 85%`，或 `human >= 85%` 但仍含 `label=1` 硬 AI 段**：仅对 `label=1` 段及 `conf >= 0.80` 的明显冒号/碎句/总结段做最多 **1 轮** 靶向微调（分数不升反降立即回退），随后交付。
  3. **`human < 80%`**：按「句法四刀」仅改 `label != 0` 标红段（`label === 0` 人工段一字不动；单段最多改 2 轮；任何段落改后置信度反升或总分下降立即回退至上一版）。
  4. **两轮停手兜底**：若真实写作稿在所有标红段均已改满 2 轮（或剩余标红均落入 `0.50–0.60` 噪声带）后仍未达 80%，**立即停手并保留历史最高分版本**，绝不硬塞口水词或编造经历，而是将剩余 1–3 个顽固片段原样列给作者口述重说。

#### E. 全局规则同步清单（完整覆盖第 3、4、5、7、10 节）
- 同步更新 `/Users/xiaoyue/.factory/AGENTS.md` 与 `/Users/xiaoyue/Downloads/小钥公众号文章/AGENTS.md`：
  - **保留**：作者真实人设、标题结构、图片标注（品牌橙 `#C9643E`）与商单归档规则；
  - **修改第 3 节（开头）**：移除「它最值钱的地方不是 A，而是 B」示范句及机械七步固定推进，改为自然痛点/场景切入；
  - **修改第 4 节（正文结构）**：移除「一两句短小结或金句收住」和固定 7 步模板，改为「朋友谈心故事弧线 + 逐段信息增量 + 多案例不对称 + 停在事实上」；
  - **修改第 5 节（写在最后）**：移除强制「加粗核心判断」与「对仗短句收束」，改为自然回扣与具体落地判断；
  - **修改第 7 节（句子与语言）**：移除「极短段落、大量单句成段」「不是 A 而是 B 高频对比」「按钮菜单一律框「」」，替换为新真人句法指纹；
  - **修改第 10 节（自查清单）**：与新 Skill 检查项及 `zhuque-check.mjs` 闭环对齐，并注明以 `xiaoyue-writing-voice` Skill 为主执行规范。
- 在 `/Users/xiaoyue/Downloads/小钥公众号文章/style-guide.md` 顶部补充档案说明：本文件为历史 10 篇旧稿的静态逆向统计档案，句法与去 AI 味执行规范已由新版 `AGENTS.md` 与 `xiaoyue-writing-voice` 取代。

---

### 5.2 `dsh-xiaoyue-write-flow` 小钥写作工作流同步升级规格

| 文件路径 | 改动职责与具体规格 |
| --- | --- |
| `.gitignore` | 新增 `/content/`（锚定根目录），防止第三方对标样本文章误提交入库。 |
| `src/layout.js` (`detectionText`) & `src/article.js` (`plainOf` / `blockKind` / `isCheckable`) | **修补检测纯文本清洗与段落对齐（不改动 `vendor/layout/layout.js`，保持 `test/layout-golden.test.js` 的 HTML/SVG 输出 SHA-256 黄金锁）**：<br>1. **仅在 fenced code block 之外**剥离 `<!--[\s\S]*?-->` HTML 注释并还原飞书常见 Markdown 转义符（`\[` `\]` `\.` `\_` `\+` `\-`），**严禁修改代码块内部字符**；<br>2. **可测的中文自然语言 Prompt 代码块保留规则（基于旧稿 6 个真实 Bash 块实测校准）**：在送入 `plainMd` 前遍历 fenced code block——若语言属于 `['prompt', 'promptbox', 'text', 'txt', 'plain', 'plaintext', '']`（覆盖 17 处 ```` ```Plain Text ````），一律归一化为 `prompt` 保留；若语言属于 `['bash', 'sh']`（覆盖 6 处 ```` ```Bash ````：3 个真 Prompt 中文占比 81.8%–100%，3 个脚本/目录树为 0%），**仅当同时满足三个条件时才归一化为 `prompt` 保留**：① 含中文字符不少于 **6 个**；② 中文字符（`/[\u4e00-\u9fff]/g`）占非空白字符数 **≥ 15%**（兼容夹杂长英文模型名或网址的中文 Prompt）；③ 以常见命令或注释开头的行（`/^\s*(#|[$>]\s|(npm|npx|node|git|cd|ls|mkdir|rm|cp|mv|curl|wget|export|dsh|pip|python|python3|brew|docker|cat|echo|chmod|sudo|sh)\b)/i`）占非空行数 **< 50%**（确保 `# 安装依赖\nnpm ci\nnpm run build` 等带中文注释的真脚本被剔除）；<br>3. 过滤 `[图：...]`、`【待补：...】`、`[视频...]`、`[xxx.mp4]` 占位行与独立 `---` 分隔线；<br>4. 同步在 `src/article.js` 的 `plainOf()` 中还原正文反斜杠转义，在 `blockKind()` / `isCheckable()` 中将纯 HTML 注释块、转义媒体块、`[图/待补/截图：...]` 占位块排除出待检段落；**`isCheckable()` 维持排除 `'code'` 块不变——原始 Prompt 代码块只参与朱雀检测打分，永不进入改写流程**。 |
| `src/zhuque.js` (`detect` & `mapSegments`) | 1. `detect()` 返回的每条 segment 保留 `order` 字段（`Number.isFinite(Number(seg.order)) ? Number(seg.order) : idx`）；<br>2. `mapSegments()` 保留既有返回值 `segments` 与 `covered` 不变，**新增返回 `segmentBlocks`**（或等价结构，记录每个朱雀片段映射命中的 1-based 段号数组 `blocks: number[]`），供 `cli.js` 输出 `flaggedSegments`。 |
| `src/syntax-metrics.js`（新增） & `src/cli.js` (`handleDetect`) | 1. 新增纯函数模块 `src/syntax-metrics.js`，对清洗后的纯文本计算 `commaToPeriodRatio`、`colonsPer1k`、`cornerQuotesPer1k`、`singleClauseParaPct`、`multiCommaParaPct` 与超标告警 `warnings`；<br>2. 扩展 `dsh-xiaoyue-write-flow detect --json` 返回对象：保留全部既有字段（`overall`、`flagged`、`coveredBlocks`、`totalBlocks`、`tokens`），**追加** `metrics` 与 `flaggedSegments`（按风险降序包含每条 `label !== 0` 片段的 `order`、`label`、`conf`、`text`、`blocks`），作为全链路唯一检测真源。 |
| `skills/writer.md` | 剥离「小钥 / 小钥 / n8n 专家」专属人设与个人口头禅，彻底移除 `> 💡 思维引导`；注入「老朋友谈心第一人称故事弧线 + 逐段读者信息增量 + 不编假坑双轨制 + 真人句法指纹」，严格保留 `# 标题`、`## 小标题 \| 英文关键词`、`[可补：...]`、`[截图：...]` 输出契约。 |
| `src/writing-style.js` (`renderWriterSkill`) + 本机带备份重应用 | 1. 在 `renderWriterSkill()` 的 `## 个人雷区与去 AI 味底线` 中追加核心真人句法底线（逗号顺接长呼吸口语链、严控冒号与直角引号、停在事实上不逢段总结），保持 `test/writing-style.test.js` 全绿；<br>2. **本机生效与备份步骤（写死）**：先手工复制 `~/.dsh/dsh-xiaoyue-write-flow/skills/writer.md`、`skills/headline.md` 与 `style-profile.json` 为带时间戳备份（`*.pre-upgrade-YYYYMMDD-HHMMSS.bak`）；再从 `style-profile.json` 取出 `.profile` 管道传给 `node bin/dsh-xiaoyue-write-flow.js style apply -`（**不加 `--no-headline`**，保持双 scope 启用）；最后核验新 `skills/writer.md` 包含新底线，且 `skills/headline.md` 保留原有 `## 数据复盘规则`（如有）。 |
| `skills/humanizer.md` & `skills/zhuque.md` | 1. 清理 `humanizer.md` 中 6 处指向不存在的 `references/*.md` 悬空读取指令，内联精炼的正反句法对照范例；<br>2. 将「句法指纹四刀」（拆叙述冒号、碎句合一逗到底口语链、去泛滥 `「」`、保留自然复现）列为最高优先级动作；<br>3. 更新 `zhuque.md` 的清洗说明、病因对照表与 4 条无空档停手状态机，与全局 Skill 保持一致。 |
| `src/pipeline.js` | 同步更新 `FIX_RULES` 与 `BATCH_RULES`，明确要求单段/批量改写标红段时同步做结构拆解与句法松绑（拆冒号、合碎短句为一逗到底口语链、删多余 `「」`、停在事实上），然后执行 `npm run build`。 |
| `test/` 新增与扩展单测 | 新增 `test/detection-text.test.js`、`test/syntax-metrics.test.js` 并扩展 `test/cli.test.js`（或新增 `test/zhuque.test.js`）：覆盖 HTML 注释、代码块外转义还原/块内原样保护、`Plain Text` 与 `Bash` 中文 Prompt 保留、**反例 `# 安装依赖\nnpm ci` 的 `bash` 块必须被剔除**、`[图：` / `【待补：` 剔除、Prompt 块永不进入 `isCheckable()`、`src/zhuque.js` 保留 `order` 与反向 `blocks` 映射、`dsh-xiaoyue-write-flow detect --json` 新增字段及 `layout-golden` 零回归。 |

---

## 6. 验收标准与留给实现者的自由度

### 6.1 验收标准（Verification）
1. **工程与门禁**：`npm test`、`npm run build`、`npm run check:package` 全绿；`git status` 确认 `/content/` 已被忽略、无任何明文密钥。
2. **本机生效验证**：
   - `~/.agents/skills/xiaoyue-writing-voice` 为真实目录，`~/.gemini/config/skills/xiaoyue-writing-voice` 为指向 `../../../.agents/skills/xiaoyue-writing-voice` 的有效软链；
   - `~/.factory/AGENTS.md` 与历史目录 `AGENTS.md` 的第 3、4、5、7、10 节已消除冲突，`style-guide.md` 已加历史档案说明；
   - `~/.dsh/dsh-xiaoyue-write-flow/skills/` 存在手工时间戳备份，重应用后的 `writer.md` 已含新句法底线，`headline.md` 保持启用且未丢复盘规则。
3. **Skill TDD、基准压测与留出泛化验证**：
   - 完成 `writing-skills` 的 RED-GREEN-REFACTOR 验证；
   - 从 `/Users/xiaoyue/Downloads/小钥公众号文章` 选取 3 篇基线 < 20% 人工的高 AI 味旧稿改写输出至 `/Users/xiaoyue/Downloads/小钥公众号文章-humanized/`，经 `dsh-xiaoyue-write-flow detect` 实测达到 ≥ 80%（力争 90%–100%）；若触发 Skill 规则调优，**最多迭代 3 轮**，且**原稿事实、数字、Prompt、媒体链接零丢失优先于分数**；若 3 轮用完仍有篇目未达 80%，停止继续调规则，如实报告各篇得分与残留未压下去的段落；
   - 规则定稿后，再额外抽取 **1 篇未参与调规则的留出旧稿**跑一遍闭环验证泛化性并如实汇报得分。

### 6.2 留给实现者的自由度（Left to the Builder）
- `src/layout.js`、`src/syntax-metrics.js` 与 `scripts/zhuque-check.mjs` 内部辅助函数的命名与拆分。
- 3 篇基准旧稿与 1 篇留出旧稿的具体选篇（均须来自基线 < 20% 人工的高难旧稿，优先包含《剪辑提示词我一直写不好…》与《写一篇公众号要在一堆窗口间来回跑…》）。
- `references/real-human-patterns.md` 中正反对照范例的具体选摘条数（控制在 8–12 组高信噪比条目内）。

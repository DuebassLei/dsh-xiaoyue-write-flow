# 小钥真人叙事与朱雀高人工率同源升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild `xiaoyue-writing-voice` and synchronize `dsh-xiaoyue-write-flow` + global `AGENTS.md` rules with a single-source-of-truth Zhuque detection & syntactic-metrics CLI so rewritten and new WeChat Official Account articles achieve ≥ 80%–100% human score on Zhuque while preserving first-person storytelling, per-paragraph info gain, and factual fidelity.

**Architecture:** Extend `dsh-xiaoyue-write-flow`'s existing `src/layout.js`, `src/article.js`, `src/zhuque.js`, and `src/cli.js` (`dsh-xiaoyue-write-flow detect --json`) with a zero-dependency `src/syntax-metrics.js` module so all cleaning, alignment, metrics, and Zhuque segment diagnostics come from one canonical implementation. Migrate `xiaoyue-writing-voice` to `~/.agents/skills/` (symlinked from `~/.gemini/config/skills/`), bundle a thin `scripts/zhuque-check.mjs` wrapper over `dsh-xiaoyue-write-flow detect`, synchronize `skills/writer.md`, `skills/humanizer.md`, `skills/zhuque.md`, `src/writing-style.js`, `src/pipeline.js`, and global `AGENTS.md`, then validate on 3 benchmark + 1 holdout old articles in `/Users/xiaoyue/Downloads/小钥公众号文章-humanized/`.

**Tech Stack:** Node.js ≥ 20 (ESM, zero runtime npm dependencies), `node:test`, `esbuild` (`npm run build`), Tencent Zhuque API (`zhuque-text/classify`).

**Spec:** `docs/superpowers/specs/2026-12-04-zhuque-human-voice-design.md`

## Global Constraints

- Node.js ≥ 20, zero new runtime npm dependencies (`scripts/check-package.mjs` enforces empty `dependencies`/`optionalDependencies`/`peerDependencies`).
- Do NOT modify `vendor/layout/layout.js` (`test/layout-golden.test.js` pins byte-for-byte HTML/SVG SHA-256 outputs).
- Never hardcode or commit plaintext Zhuque API keys into Git or shell history (`~/.dsh/dsh-xiaoyue-write-flow/settings.json` already stores key & endpoint with mode 600).
- Root-anchor `/content/` in `.gitignore` so third-party reference articles are never committed.
- Never overwrite original files in `/Users/xiaoyue/Downloads/小钥公众号文章/`; write all rewritten outputs to `/Users/xiaoyue/Downloads/小钥公众号文章-humanized/`.
- Preserved original Prompt code blocks participate in Zhuque detection text ONLY and are excluded from `isCheckable()` so they never enter the rewrite pipeline.
- All full-suite gates must pass: `npm test`, `npm run build`, , `npm run check:package`.

## Review Focus

1. **Shell script with Chinese comments inside ```` ```bash ```` fence**: e.g. `# 安装依赖\nnpm ci\nnpm run build` must NOT be misclassified as a natural-language Chinese Prompt and leaked into `detectionText()`. Pinned in Task 1 (`test/detection-text.test.js`).
2. **Backslash escapes inside fenced code blocks**: e.g. `\.` or `\[` inside a ```` ```Plain Text ```` or ```` ```js ```` block must stay verbatim while escapes outside code fences (like `\[Seedance video\.mp4\]` and `2\.0`) are unescaped. Pinned in Task 1 (`test/detection-text.test.js`).
3. **Zero-period or very short text in `analyzeSyntaxMetrics()`**: must not divide by zero or produce `NaN`/`Infinity` when computing `commaToPeriodRatio`, `colonsPer1k`, or percentages. Pinned in Task 2 (`test/syntax-metrics.test.js`).
4. **Local `style apply` preserving `headline.md` and `## 数据复盘规则`**: re-applying `~/.dsh/dsh-xiaoyue-write-flow/style-profile.json` without `--no-headline` must back up pre-existing files manually first and leave `headline.md` active with its insights section intact. Pinned in Task 3 verification steps.
5. **Missing CLI binary in `zhuque-check.mjs`**: when `XIAOYUE_WRITE_FLOW_CLI` points to a nonexistent path and `dsh-xiaoyue-write-flow` is absent, script must exit non-zero with a clear actionable error message instead of silently falling back to a second parser. Pinned in Task 4 (`scripts/zhuque-check.mjs` smoke test).

---

### Task 1: Detection Text Cleaning, Block Alignment & `/content/` Ignore

**Files:**
- Modify: `.gitignore`
- Modify: `src/layout.js:130-145`
- Modify: `src/article.js:67-95`
- Test: `test/detection-text.test.js` (create)

**Interfaces:**
- Consumes: `plainMd` from `../vendor/layout/layout.js` (untouched).
- Produces:
  - `detectionText(markdown: string, fixedLines?: string[]) => Promise<string>` in `src/layout.js`
  - `blockKind(text: string) => 'code'|'heading'|'quote'|'media'|'table'|'list'|'rule'|'comment'|'placeholder'|'para'` in `src/article.js`
  - `plainOf(text: string) => string` and `isCheckable(text: string) => boolean` in `src/article.js`

- [ ] **Step 1: Add `/content/` to `.gitignore`**

Append `/content/` to `.gitignore` and verify `git status --short` no longer lists `content/`.

- [ ] **Step 2: Write failing tests in `test/detection-text.test.js`**

```js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectionText } from '../src/layout.js'
import { blockKind, isCheckable, plainOf } from '../src/article.js'

test('detectionText strips HTML comments, Feishu escaped media, placeholders and rules outside code fences', async () => {
  const md = [
    '# 剪辑提示词我一直写不好',
    '',
    '<!--',
    '备选标题：',
    '1. AI 写稿时代',
    '-->',
    '',
    '前两天 ChatCut 发了 2\\.0，聊天里还有 chatcut\\_desktop 和 1 \\+ 1。',
    '',
    '\\[Seedance video\\.mp4\\]',
    '',
    '[图：导入 Markdown 的入口截图]',
    '',
    '【待补：一个具体的场景，比如上周四晚上十一点。】',
    '',
    '---',
    '',
    '如果你觉得今天这篇有收获，欢迎点赞。',
  ].join('\n')

  const plain = await detectionText(md, ['如果你觉得今天这篇有收获'])
  assert.doesNotMatch(plain, /备选标题|<!--/)
  assert.doesNotMatch(plain, /Seedance video\.mp4/)
  assert.doesNotMatch(plain, /导入 Markdown 的入口截图/)
  assert.doesNotMatch(plain, /待补/)
  assert.doesNotMatch(plain, /^---$/m)
  assert.doesNotMatch(plain, /欢迎点赞/)
  assert.match(plain, /ChatCut 发了 2\.0，聊天里还有 chatcut_desktop 和 1 \+ 1。/)
})

test('detectionText preserves Plain Text and Chinese-prompt Bash blocks verbatim, while dropping shell scripts with Chinese comments', async () => {
  const md = [
    '# 实测文章',
    '',
    '我发了一句原话：',
    '',
    '```Plain Text',
    '把目录里 \\[2026\\.md\\] 里的要点整理成表格，保留原数字。',
    '```',
    '',
    '接着又补了一句：',
    '',
    '```Bash',
    '给这条视频加逐词动态字幕，字幕风格清爽一点；结尾加一个 2 秒的产品定格画面。',
    '```',
    '',
    '安装命令如下：',
    '',
    '```bash',
    '# 安装依赖并构建',
    'npm ci',
    'npm run build',
    '```',
  ].join('\n')

  const plain = await detectionText(md, [])
  assert.match(plain, /把目录里 \\\[2026\\\.md\\\] 里的要点整理成表格，保留原数字。/)
  assert.match(plain, /给这条视频加逐词动态字幕，字幕风格清爽一点/)
  assert.doesNotMatch(plain, /npm ci|安装依赖并构建/)
})

test('article.js unescapes plainOf and excludes comments, placeholders, escaped media and code blocks from isCheckable', () => {
  assert.equal(plainOf('前两天 ChatCut 发了 2\\.0，实扣 37\\.67 积分。'), '前两天 ChatCut 发了 2.0，实扣 37.67 积分。')
  assert.equal(isCheckable('<!-- 备选标题：这是一段超过二十个字的注释内容，不应该进入检测队列 -->'), false)
  assert.equal(isCheckable('\\[Relaxed Coffee Meadowlark 4K\\.mp4\\]'), false)
  assert.equal(isCheckable('[图：这是一个超过二十个字的截图占位描述说明文字]'), false)
  assert.equal(isCheckable('【待补：一个具体的场景，比如上周四晚上十一点稿子写完了】'), false)
  assert.equal(blockKind('```Plain Text\n这是一段超过二十个字的作者原始提示词内容，绝不改写。\n```'), 'code')
  assert.equal(isCheckable('```Plain Text\n这是一段超过二十个字的作者原始提示词内容，绝不改写。\n```'), false)
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `node --test test/detection-text.test.js`
Expected: FAIL (HTML comment, `\[Seedance...\]`, `Plain Text` block, and `plainOf` assertions fail).

- [ ] **Step 4: Implement outside-fence preprocessing in `src/layout.js` and block/unescape alignment in `src/article.js`**

- In `src/layout.js` (`detectionText`):
  - Walk lines tracking fenced code blocks (` ``` ` / `~~~`).
  - **Outside fences**: strip HTML comments (`<!--[\s\S]*?-->` including multiline comments), unescape `\\([\\`*_{}[\]()#+\-.!])` → `$1`, drop standalone `---`/`***` rule lines, drop `[图：...]`, `[视频...]`, `【待补：...】`, `【可补：...】` placeholder lines.
  - **Inside fences**: never unescape inner characters. On closing fence, normalize fence header language to `prompt` if language is in `['prompt', 'promptbox', 'text', 'txt', 'plain', 'plaintext', '']` (matching first token of header, e.g. `Plain Text` → `plain`), OR if language is in `['bash', 'sh']` and `isChineseNaturalLanguagePrompt(buf)` returns `true` (CJK chars `/[\u4e00-\u9fff]/g` ≥ 30% of non-whitespace chars AND shell command/comment lines matching `/^\s*(#|[$>]\s|(npm|npx|node|git|cd|ls|mkdir|rm|cp|mv|curl|wget|export|dsh|pip|python|python3|brew|docker|cat|echo|chmod|sudo)\b)/i` < 50% of non-empty lines).
  - Pass preprocessed markdown to `engine.plainMd(...)`, then apply existing `fixedLines` and heading/quote prefix cleanup.
- In `src/article.js`:
  - Add helper `unescapeMarkdown(s)` (`String(s).replace(/\\([\\`*_{}[\]()#+\-.!])/g, '$1')`) and apply it in `plainOf(text)` and when checking media/placeholder patterns in `blockKind(text)`.
  - In `blockKind(text)`: return `'comment'` for pure `<!--[\s\S]*?-->` blocks, `'media'` for unescaped `[xxx.(mp4|mov|gif)]` or `[视频...]` blocks, `'placeholder'` for standalone `[图：...]`, `[截图：...]`, `[可补：...]`, `[可选：...]`, `【待补：...】`, `【可补：...】` blocks. Keep `'code'` excluded from `isCheckable(text)`.

- [ ] **Step 5: Run tests to verify pass and zero golden regression**

Run: `node --test test/detection-text.test.js test/layout-golden.test.js`
Expected: PASS (0 failures).

- [ ] **Step 6: Commit**

```bash
git add .gitignore src/layout.js src/article.js test/detection-text.test.js
git commit -m "fix(detect): clean Feishu escapes/comments/placeholders and preserve prompt blocks in detectionText"
```

---

### Task 2: Syntactic Fingerprint Metrics, Zhuque Reverse Mapping & `detect --json` Upgrade

**Files:**
- Create: `src/syntax-metrics.js`
- Modify: `src/zhuque.js:66-123`
- Modify: `src/cli.js:23,651-680`
- Test: `test/syntax-metrics.test.js` (create), `test/zhuque.test.js` (create), `test/cli.test.js:401-430`

**Interfaces:**
- Consumes: `detectionText` (`src/layout.js`), `createArticle` (`src/article.js`).
- Produces:
  - `analyzeSyntaxMetrics(plainText: string) => { paras: number, chars: number, avgParaLen: number, commaToPeriodRatio: number, colonsPer1k: number, cornerQuotesPer1k: number, singleClauseParaPct: number, multiCommaParaPct: number, warnings: string[] }` in `src/syntax-metrics.js`
  - `detect(...)` returns segments with `{ order: number, text: string, label: number, conf: number }` in `src/zhuque.js`
  - `mapSegments(article, segments)` returns `{ segments, covered, segmentBlocks: number[][] }` (parallel to `segments` input order, 1-based block numbers) in `src/zhuque.js`
  - `dsh-xiaoyue-write-flow detect <file.md> --json` returns `{ ok: true, overall, flagged, flaggedSegments, metrics, coveredBlocks, totalBlocks, tokens }` where `flaggedSegments` is sorted by severity (`label === 1` first, then `conf` desc) with `{ order, label, conf, text, blocks }`.

- [ ] **Step 1: Write failing tests in `test/syntax-metrics.test.js` and `test/zhuque.test.js`**

```js
// test/syntax-metrics.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyzeSyntaxMetrics } from '../src/syntax-metrics.js'

test('analyzeSyntaxMetrics flags high colon density, excessive corner quotes, and choppy single-clause staccato', () => {
  const aiText = [
    '第一眼我愣了一下。',
    '是我。',
    '表单只有三项：出镜人物、商品照片、补充说明。',
    '点击「开始生成」和「继续编辑」，再看「素材库」和「时间线」。',
  ].join('\n\n')
  const m = analyzeSyntaxMetrics(aiText)
  assert.ok(m.colonsPer1k > 1.5)
  assert.ok(m.cornerQuotesPer1k > 0.8)
  assert.ok(m.commaToPeriodRatio < 2.0)
  assert.ok(m.warnings.length >= 3)
})

test('analyzeSyntaxMetrics handles empty and period-free text without NaN or Infinity', () => {
  const empty = analyzeSyntaxMetrics('')
  assert.equal(empty.paras, 0)
  assert.equal(Number.isFinite(empty.commaToPeriodRatio), true)
  assert.equal(Number.isFinite(empty.colonsPer1k), true)

  const noPeriod = analyzeSyntaxMetrics('这一段只有逗号，没有句号，用来验证不会除以零')
  assert.equal(Number.isFinite(noPeriod.commaToPeriodRatio), true)
  assert.equal(noPeriod.commaToPeriodRatio, 2)
})
```

```js
// test/zhuque.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createArticle } from '../src/article.js'
import { detect, mapSegments } from '../src/zhuque.js'

test('detect preserves order and mapSegments produces reverse segment-to-blocks mapping', async () => {
  const res = await detect('第一段足够长用来测试映射功能正常。\n\n第二段也足够长用来测试反向映射。', {
    key: 'test-key',
    fetchImpl: async () => Response.json({
      status: 'success',
      labels_ratio: { 0: 0.5, 1: 0.5, 2: 0 },
      segment_labels: [
        { order: 2, text: '第二段也足够长用来测试反向映射。', label: 1, conf: 0.91 },
        { order: 1, text: '第一段足够长用来测试映射功能正常。', label: 0, conf: 0.12 },
      ],
    }),
  })
  assert.deepEqual(res.segments.map(s => s.order), [1, 2])

  const article = createArticle({
    markdown: '# 标题\n\n第一段足够长用来测试映射功能正常。\n\n第二段也足够长用来测试反向映射。',
  })
  const mapped = mapSegments(article, res.segments)
  assert.deepEqual(mapped.segmentBlocks, [[1], [2]])
  assert.equal(mapped.segments.length, 1)
  assert.equal(mapped.segments[0].block, 2)
})
```

- [ ] **Step 2: Extend `test/cli.test.js` detect assertions for `metrics` and `flaggedSegments`**

In `test/cli.test.js` around line 428, assert:
- `Array.isArray(detectRes.flaggedSegments)` and `detectRes.flaggedSegments.length === 1`
- `detectRes.flaggedSegments[0].order === 0`, `detectRes.flaggedSegments[0].label === 1`, `detectRes.flaggedSegments[0].conf === 0.88`, `detectRes.flaggedSegments[0].text.includes('本地优先')`, `Array.isArray(detectRes.flaggedSegments[0].blocks)`
- `typeof detectRes.metrics.commaToPeriodRatio === 'number'` and `Array.isArray(detectRes.metrics.warnings)`

- [ ] **Step 3: Run tests to verify they fail**

Run: `node --test test/syntax-metrics.test.js test/zhuque.test.js test/cli.test.js`
Expected: FAIL (`src/syntax-metrics.js` missing, `order`/`segmentBlocks`/`flaggedSegments`/`metrics` undefined).

- [ ] **Step 4: Implement `src/syntax-metrics.js`, update `src/zhuque.js` and `src/cli.js`**

- `src/syntax-metrics.js`: export `SYNTAX_THRESHOLDS` (`commaToPeriodRatioMin: 2.0`, `colonsPer1kMax: 1.5`, `cornerQuotesPer1kMax: 0.8`, `singleClauseParaPctMax: 15`, `multiCommaParaPctMin: 32`) and `analyzeSyntaxMetrics(plainText)`. Split non-empty paragraphs (`/\n+/`), skip heading-like single short lines (< 12 chars with no terminal punctuation), compute rounded metrics (safe denominator `Math.max(1, periods)` and `Math.max(1, chars)`), and emit concise Chinese warnings for each violated threshold (only when `chars >= 200` so tiny snippets don't spam false warnings, except explicit metric threshold checks when `chars > 0` — note: emit warnings whenever `paras > 0` and threshold exceeded so `test/syntax-metrics.test.js` deterministically catches small bad samples).
- `src/zhuque.js`:
  - In `detect()`: keep `order: Number.isFinite(Number(seg.order)) ? Number(seg.order) : idx` after sorting.
  - In `mapSegments(article, segments)`: initialize `segmentBlocks = segments.map(() => [])`, record `index + 1` in `segmentBlocks[segIdx]` whenever `overlaps(flat, seg.flat)` matches, and return `{ segments: rows, covered, segmentBlocks }`.
- `src/cli.js`:
  - Import `analyzeSyntaxMetrics` from `./syntax-metrics.js`.
  - In `handleDetect()`: compute `metrics = analyzeSyntaxMetrics(text)` and `flaggedSegments` from `result.segments` paired with `mapped.segmentBlocks`, filtering `seg.label !== 0`, sorting `label === 1` before `label === 2` then `conf` desc, and include both in `payload`.

- [ ] **Step 5: Run tests to verify pass**

Run: `node --test test/syntax-metrics.test.js test/zhuque.test.js test/cli.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/syntax-metrics.js src/zhuque.js src/cli.js test/syntax-metrics.test.js test/zhuque.test.js test/cli.test.js
git commit -m "feat(detect): add syntactic fingerprint metrics and flaggedSegments reverse mapping to CLI"
```

---

### Task 3: Synchronize `dsh-xiaoyue-write-flow` Skills, Rewrite Prompts, Build & Safe Local Personal Style Re-Apply

**Files:**
- Modify: `skills/writer.md`
- Modify: `skills/humanizer.md`
- Modify: `skills/zhuque.md`
- Modify: `src/writing-style.js:119-131`
- Modify: `src/pipeline.js:52-65`
- Test: `test/writing-style.test.js` (verify + add assertion for syntactic guardrails)

**Interfaces:**
- Consumes: `renderWriterSkill` (`src/writing-style.js`), `loadSkill` (`src/ai.js`), `bin/dsh-xiaoyue-write-flow.js style apply -`.
- Produces: Upgraded bundled skills (`writer.md`, `humanizer.md`, `zhuque.md`), upgraded `FIX_RULES`/`BATCH_RULES`, rebuilt `dist/`, and safely re-applied `~/.dsh/dsh-xiaoyue-write-flow/skills/writer.md` with manual timestamped backups.

- [ ] **Step 1: Add failing test in `test/writing-style.test.js` for syntactic anti-AI guardrails in `renderWriterSkill()`**

Append an assertion in `test/writing-style.test.js` (inside or right after `renderWriterSkill and renderHeadlineSkill preserve pipeline contracts and insights section`) verifying `writerMd` contains comma-chained breathing guidance (`逗号`) and low colon/corner-quote guidance (`冒号` and `直角引号` or `「」`).

- [ ] **Step 2: Run `node --test test/writing-style.test.js` to confirm failure**

Expected: FAIL on new assertion.

- [ ] **Step 3: Update `src/writing-style.js`, `skills/writer.md`, `skills/humanizer.md`, `skills/zhuque.md`, `src/pipeline.js`**

- `src/writing-style.js`: add 2 concise lines to `renderWriterSkill()` under `## 个人雷区与去 AI 味底线`:
  - `'正文尽量用逗号和口语顺接把因果动作连贯说清，避免连续切碎短句，也不要高频使用冒号解释或滥用「」框普通词'`
  - `'段落讲完事实或真实反应即可自然收住，不要每段结尾都补抽象总结或对仗金句'`
- `skills/writer.md`:
  - Remove all 小钥 / 「小钥」 / n8n 专属人设与个人口头禅列表（迁至全局 `xiaoyue-writing-voice`）；
  - Completely remove `> 💡 思维引导` and L2-3 思维引导检查；
  - Write clean reusable practitioner voice: first-person friend-next-to-you storytelling arc (`起心动念 → 遇阻/怀疑预期 → 排查解决 → 跑通喜悦 → 顺手思考`), no-fake-pitfalls dual track, per-paragraph user info gain, asymmetric multi-case pacing, and the 4 syntactic DNA rules (逗句比 ≥ 2.0, 冒号 ≤ 1.5/千字, `「」` ≤ 0.8/千字, natural word recurrence, stop-on-fact).
  - Preserve `# 标题`, `## 小标题 | 英文关键词`, `[可补：...]`, `[截图：...]` contracts.
- `skills/humanizer.md`:
  - Remove all 6 nonexistent `references/*.md` read directives;
  - Put the **4 Syntactic Cuts** (`拆叙述冒号改顺接`、`碎短句合并为 2–4 逗号口语呼吸链`、`删多余直角引号「」`、`保留自然同词复现`) at the very top as highest priority alongside structural de-AI, with 4–6 inline concrete before/after examples distilled from `./content` vs old articles.
- `skills/zhuque.md`:
  - Update Step 1 cleaning rules (`Plain Text`/`Bash` Chinese prompts preserved, outside-fence escape unescaping, HTML comment & `[图/待补：` stripping);
  - Update Step 3 cause table with the 4 syntactic triggers (colon density, choppy staccato, corner-quote flood, neat parallel endings);
  - Update Step 5 stop rules with the 4-branch gap-free state machine (`≥85% & no label=1` / `80–85% or ≥85% with label=1` / `<80%` / `max 2 rounds handback`).
- `src/pipeline.js`:
  - Update `FIX_RULES` and `BATCH_RULES` so single-block and batch rewrites explicitly instruct syntactic loosening (replace narrative colons with spoken connectors, merge choppy sentences into 2–4 comma breathing chains, remove unnecessary `「」`, stop on facts without summary, no forced slang or fabricated experience).

- [ ] **Step 4: Run full test suite, build & package check**

Run:
```bash
npm test && npm run build && npm run check:package
```
Expected: All unit tests PASS, builds succeed, package check succeeds.

- [ ] **Step 5: Safely back up and re-apply local personal style in `~/.dsh/dsh-xiaoyue-write-flow/`**

Run:
```bash
STAMP=$(date +%Y%m%d-%H%M%S)
STUDIO_DIR="${DSH_HOME:-$HOME/.dsh}/dsh-xiaoyue-write-flow"
cp "$STUDIO_DIR/skills/writer.md" "$STUDIO_DIR/skills/writer.md.pre-upgrade-$STAMP.bak"
cp "$STUDIO_DIR/skills/headline.md" "$STUDIO_DIR/skills/headline.md.pre-upgrade-$STAMP.bak"
cp "$STUDIO_DIR/style-profile.json" "$STUDIO_DIR/style-profile.json.pre-upgrade-$STAMP.bak"
node -e 'const fs=require("fs"),p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));process.stdout.write(JSON.stringify(p.profile))' "$STUDIO_DIR/style-profile.json" | node bin/dsh-xiaoyue-write-flow.js style apply -
```
Verify:
1. All 3 `.pre-upgrade-$STAMP.bak` backups exist.
2. `$STUDIO_DIR/skills/writer.md` contains the new comma/colon/corner-quote syntactic guardrail lines.
3. `$STUDIO_DIR/skills/headline.md` exists and still preserves any `## 数据复盘规则` section present in its `.bak` backup.

- [ ] **Step 6: Commit `dsh-xiaoyue-write-flow` changes**

```bash
git add skills/writer.md skills/humanizer.md skills/zhuque.md src/writing-style.js src/pipeline.js dist/ test/writing-style.test.js
git commit -m "feat(writing): upgrade writer/humanizer/zhuque pipeline with real-human syntactic DNA"
```

---

### Task 4: Migrate & Rebuild Global `xiaoyue-writing-voice` Skill, Bundle `zhuque-check.mjs`, Sync Global `AGENTS.md` (Skill TDD)

**Files:**
- Move: `/Users/xiaoyue/.gemini/config/skills/xiaoyue-writing-voice` → `/Users/xiaoyue/.agents/skills/xiaoyue-writing-voice`
- Symlink: `/Users/xiaoyue/.gemini/config/skills/xiaoyue-writing-voice` → `../../../.agents/skills/xiaoyue-writing-voice`
- Modify: `/Users/xiaoyue/.agents/skills/xiaoyue-writing-voice/SKILL.md`
- Create: `/Users/xiaoyue/.agents/skills/xiaoyue-writing-voice/references/real-human-patterns.md`
- Create: `/Users/xiaoyue/.agents/skills/xiaoyue-writing-voice/scripts/zhuque-check.mjs`
- Modify: `/Users/xiaoyue/.factory/AGENTS.md`
- Modify: `/Users/xiaoyue/Downloads/小钥公众号文章/AGENTS.md`
- Modify: `/Users/xiaoyue/Downloads/小钥公众号文章/style-guide.md` (top archive banner only)

**Interfaces:**
- Consumes: `dsh-xiaoyue-write-flow detect <file.md> --json` (Task 2).
- Produces:
  - `node ~/.agents/skills/xiaoyue-writing-voice/scripts/zhuque-check.mjs <file.md> [--json]` (thin wrapper, passes `process.env` through untouched, exits non-zero with install guidance if CLI missing).
  - Canonical `SKILL.md` + `references/real-human-patterns.md` accessible by Codex and Droid.

- [ ] **Step 1: RED Phase — Record baseline Zhuque & syntactic metrics on 3 benchmark + 1 holdout old articles**

Run `node bin/dsh-xiaoyue-write-flow.js detect <file> --json` on 4 candidate high-AI old articles from `/Users/xiaoyue/Downloads/小钥公众号文章/` (e.g. `剪辑提示词...`, `写一篇公众号...`, `我让 AI Agent 翻了一遍吃灰的邮箱...`, and holdout `Claude Code 额度没了...` or `给 AI 写了一堆规则...`) and record their exact baseline `overall.human`, `metrics`, and top flagged patterns.

- [ ] **Step 2: Move `xiaoyue-writing-voice` to `~/.agents/skills/` and create canonical symlink**

Run:
```bash
mv /Users/xiaoyue/.gemini/config/skills/xiaoyue-writing-voice /Users/xiaoyue/.agents/skills/xiaoyue-writing-voice
ln -s ../../../.agents/skills/xiaoyue-writing-voice /Users/xiaoyue/.gemini/config/skills/xiaoyue-writing-voice
ls -ld /Users/xiaoyue/.gemini/config/skills/xiaoyue-writing-voice /Users/xiaoyue/.agents/skills/xiaoyue-writing-voice
```
Expected: symlink points to `../../../.agents/skills/xiaoyue-writing-voice` and resolves cleanly.

- [ ] **Step 3: Create thin wrapper `scripts/zhuque-check.mjs` and verify both normal & missing-CLI error paths**

- Implement `scripts/zhuque-check.mjs` (Node native `node:child_process`, `node:fs`, `node:path`):
  - Resolve CLI strictly in order: `process.env.XIAOYUE_WRITE_FLOW_CLI` → `dsh-xiaoyue-write-flow` on `PATH` → `/Users/xiaoyue/workspace/practice/dsh-xiaoyue-write-flow/bin/dsh-xiaoyue-write-flow.js`.
  - If none found (or `XIAOYUE_WRITE_FLOW_CLI` points to nonexistent path), print clear stderr error with install/setup instructions and `process.exit(2)` (NO fallback cleaner).
  - Execute `<cli> detect <article.md> --json` passing `env: process.env` untouched (`DSH_HOME` handled by CLI).
  - If `--json` passed, print raw JSON; otherwise print concise Chinese diagnostic report: `overall` percentages, syntactic health table + warnings, and top flagged segments (`[label=AI|疑似 conf=0.xxx blocks=...] text`).
- Verify normal run: `node ~/.agents/skills/xiaoyue-writing-voice/scripts/zhuque-check.mjs "/Users/xiaoyue/Downloads/小钥公众号文章/剪辑提示词我一直写不好，直到把活交给了一个视频 Agent.md"` → prints overall score, metrics, and flagged segments.
- Verify missing-CLI error path: `XIAOYUE_WRITE_FLOW_CLI=/nonexistent/bin node ~/.agents/skills/xiaoyue-writing-voice/scripts/zhuque-check.mjs "/Users/xiaoyue/Downloads/小钥公众号文章/剪辑提示词我一直写不好，直到把活交给了一个视频 Agent.md"` → exits code 2 with actionable error message.

- [ ] **Step 4: Write `references/real-human-patterns.md` (8–12 before/after pairs from `./content` & old articles) and rebuild `SKILL.md` (GREEN Phase)**

- `SKILL.md` frontmatter follows `writing-skills`: `name: xiaoyue-writing-voice`, third-person trigger `description` starting with `Use when...` (no workflow summary in description, ≤ 1024 chars).
- Body implements all sections from Spec 5.1 (persona, zero-quota personal catchphrase pool without `差点把电脑砸了`/`杀疯了`/`> 💡 思维引导`, friend-next-to-you narrative arc, no-fake-pitfalls dual track, per-paragraph user info gain, 4 syntactic DNA rules, and mandatory `node ~/.agents/skills/xiaoyue-writing-voice/scripts/zhuque-check.mjs` 4-branch stop state machine).

- [ ] **Step 5: Synchronize `/Users/xiaoyue/.factory/AGENTS.md`, `/Users/xiaoyue/Downloads/小钥公众号文章/AGENTS.md` (Sections 3, 4, 5, 7, 10) and annotate `style-guide.md`**

- Remove all conflicting clauses in Sections 3, 4, 5, 7, 10 of both `AGENTS.md` files (`不是 A，而是 B` opening demo, per-scene short summary/epigram rule, forced bold conclusion + parallel ending sentences, ultra-short single-sentence paragraph rule, blanket `「」` on UI buttons) and align with `xiaoyue-writing-voice`.
- Prepend archive notice banner at top of `/Users/xiaoyue/Downloads/小钥公众号文章/style-guide.md`.

---

### Task 5: End-to-End Empirical Validation (3 Benchmark Articles + Max 3 REFACTOR Rounds + 1 Holdout Article)

**Files:**
- Create: `/Users/xiaoyue/Downloads/小钥公众号文章-humanized/<benchmark-1>.md`
- Create: `/Users/xiaoyue/Downloads/小钥公众号文章-humanized/<benchmark-2>.md`
- Create: `/Users/xiaoyue/Downloads/小钥公众号文章-humanized/<benchmark-3>.md`
- Create: `/Users/xiaoyue/Downloads/小钥公众号文章-humanized/<holdout-1>.md`
- Modify (only if REFACTOR finds genuine generalizable gaps, max 3 iterations): `~/.agents/skills/xiaoyue-writing-voice/SKILL.md` and mirrored `dsh-xiaoyue-write-flow/skills/*.md`

**Interfaces:**
- Consumes: `~/.agents/skills/xiaoyue-writing-voice/SKILL.md`, `scripts/zhuque-check.mjs`.
- Produces: 4 verified humanized articles in `/Users/xiaoyue/Downloads/小钥公众号文章-humanized/` + before/after Zhuque & syntactic metrics scorecard.

- [ ] **Step 1: Rewrite Benchmark Articles 1, 2, 3 using the new `xiaoyue-writing-voice` + `zhuque-check.mjs` closed loop**

For each of the 3 benchmark articles:
1. Rewrite into `/Users/xiaoyue/Downloads/小钥公众号文章-humanized/<filename>` applying the friend-next-to-you narrative arc, per-paragraph info gain, natural catchphrases, and 4 syntactic rules — **zero loss of original facts, numbers, original Prompts, or image/video placeholders**.
2. Run `node ~/.agents/skills/xiaoyue-writing-voice/scripts/zhuque-check.mjs <output.md>`.
3. Follow the 4-branch stop state machine (only rewrite `label != 0` segments; never touch `label === 0` segments; rollback any edit whose score worsens; max 2 rounds per segment).
4. Verify factual fidelity audit (all numbers, URLs, prompts, and media placeholders intact).

- [ ] **Step 2: REFACTOR Phase (capped at max 3 iterations)**

If any of the 3 benchmark articles stalls below `human >= 80%` or exhibits recurring loopholes, diagnose the root syntactic cause from Zhuque's `flaggedSegments`, tighten `SKILL.md` (and sync `dsh-xiaoyue-write-flow/skills/*.md` if applicable), and re-verify — strictly capped at **3 Skill-tuning rounds max**, never sacrificing factual fidelity or natural human voice for score.

- [ ] **Step 3: Unseen Holdout Generalization Test**

With the Skill frozen (no further edits to `SKILL.md`), rewrite **1 unseen holdout old article** into `/Users/xiaoyue/Downloads/小钥公众号文章-humanized/<holdout>.md`, run `zhuque-check.mjs` closed loop (respecting max 2 rounds/segment), audit factual fidelity, and record its honest before/after score.

- [ ] **Step 4: Final Full Verification Gate**

Run:
```bash
npm test && npm run build && npm run check:package && git status --short
```
Expected: All tests/builds/checks PASS; `git status --short` shows clean working tree with `/content/` ignored and zero plaintext secrets anywhere in tracked files.

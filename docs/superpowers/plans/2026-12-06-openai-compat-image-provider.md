# 自定义生图提供方（OpenAI 兼容）实现计划

> 执行方式：在本 worktree 内按任务顺序实现，每个任务先写失败用例再实现，任务完成即提交。

**Goal:** 新增 `openai-compat` 生图提供方，让用户自填任意 OpenAI 兼容 `/images/generations` 接口生成封面、插图与图库图片。

**Architecture:** 在 `src/cover-options.js` 注册提供方元数据；`src/settings.js` 新增 7 个 `compat*` 字段、校验与 `imageProviderConfig` / 就绪判断；`src/cover.js` 新增独立的 `generateCompatCover`。参考图降级集中在 `acceptsReferenceImage`（`src/cover-options.js`，前后端共用）和 `resolveCoverReferenceImage`。设置弹窗新增「自定义接口」分组。

**Tech Stack:** Node 20+ ESM、`node:test`、React（esbuild 打包）、现有 `writeJsonAtomic` / `withFileLock` / `normalizeImageFormat`，零新增依赖。

**Spec:** `docs/superpowers/specs/2026-12-06-openai-compat-image-provider-design.md`

**基线：** `npm test` 959 项全部通过（`cb81843`）。

---

## 实现修订（相对设计文档）

1. **尺寸由 `aspectRatio` 决定。** `generateCompatCover` 收到 `compat: { coverSize, inlineSize, extraBody, edits }` 与 `aspectRatio`，自行选尺寸：未传或 `47:20` 用 `coverSize`，`16:9` 用 `inlineSize`，`1:1` / `3:4` 在 `inlineSize` 非空时发 `1024x1024` / `1024x1536`，否则不发。调用方只需补传 `aspectRatio`，不用各自算尺寸。
2. **封面参考图降级放进 `resolveCoverReferenceImage`。** 它被 DSH 封面路由、CLI 两条封面路径共用。函数新增第 4 个参数 `provider`，未开图生图时返回 `{ referenceImage: null, referenceKind: null, referenceIgnored: true }`。
3. **测试连接与拉取模型只在 `src/host.js` 实现**（与 `chatgpt-sub/test` 一致）。

---

### Task 1：提供方注册与 `acceptsReferenceImage`

**Files:**
- Modify: `src/cover-options.js`
- Test: `test/openai-compat.test.js`（新建）

**Step 1: 写失败用例**

```js
import { COVER_PROVIDERS, INLINE_IMAGE_SIZES, acceptsReferenceImage, modelsFor, providerFormats, providerMeta } from '../src/cover-options.js'

test('openai-compat 注册与参考图能力', () => {
  assert.ok(COVER_PROVIDERS.some(p => p.id === 'openai-compat'))
  assert.deepEqual(modelsFor('openai-compat'), [])
  const meta = providerMeta('openai-compat')
  assert.equal(meta.freeModel, true)
  assert.equal(meta.fixedResolution, true)
  assert.equal(meta.keySetField, 'compatReady')
  assert.equal(meta.envKey, 'OPENAI_COMPAT_API_KEY')
  assert.deepEqual(providerFormats('openai-compat'), ['png', 'jpeg'])
  assert.equal(INLINE_IMAGE_SIZES['openai-compat'], '1536x1024')
  assert.equal(acceptsReferenceImage('openai-compat', { compatEdits: false }), false)
  assert.equal(acceptsReferenceImage('openai-compat', { compatEdits: true }), true)
  assert.equal(acceptsReferenceImage('openai', {}), true)
})
```

**Step 2:** `node --test test/openai-compat.test.js` → FAIL（`acceptsReferenceImage` 未导出）。

**Step 3: 实现**

```js
export const COMPAT_DEFAULT_SIZE = '1536x1024'
// COVER_PROVIDERS 追加
{ id: 'openai-compat', name: '自定义（OpenAI 兼容）' }
// COVER_PROVIDER_META 追加
'openai-compat': {
  id: 'openai-compat', name: '自定义（OpenAI 兼容）', subtitle: '任意 /images/generations 接口',
  freeModel: true, fixedResolution: true,
  modelField: 'compatModel', keyField: 'compatKey', keySetField: 'compatReady', baseUrlField: 'compatBaseUrl',
  envKey: ['OPENAI', 'COMPAT', 'API', 'KEY'].join('_'), baseUrlEnvKey: ['OPENAI', 'COMPAT', 'BASE', 'URL'].join('_'),
  defaultBaseUrl: '', description: '接入任意兼容 OpenAI Images API 的生图服务。',
  link: '', linkLabel: '', keyPlaceholder: '输入该服务的 API Key',
  missingKeyError: '请先在设置中完成自定义生图配置（地址、模型和 API Key）。',
  hint: '',
},
// INLINE_IMAGE_SIZES 追加 'openai-compat': COMPAT_DEFAULT_SIZE
export const acceptsReferenceImage = (provider, settings) =>
  provider === 'openai-compat' ? settings?.compatEdits === true : true
```

**Step 4:** 用例通过；`node --test test/cover.test.js` 仍全绿。

**Step 5:** `git commit -m "feat(cover): register openai-compat image provider"`

---

### Task 2：设置字段、校验、就绪与 `imageProviderConfig`

**Files:**
- Modify: `src/settings.js`
- Modify: `src/cover.js`（导出 `normalizeCompatBaseUrl`，与 `normalizeOpenAIBaseUrl` 放在一起）
- Test: `test/openai-compat.test.js`

**Step 1: 写失败用例**（临时目录 + `updateSettings` / `readSettings` / `publicSettings` / `hasImageProviderAuth`）

- `normalizeCompatBaseUrl`：`https://api.siliconflow.cn/v1/` → `https://api.siliconflow.cn/v1`；`.../v1/images/generations` 去尾；`http://127.0.0.1:8080/v1`、`http://localhost:3000/v1` 通过；`http://192.168.1.2/v1`、`ftp://x`、带账号密码的地址抛 400；不补 `/v1`（`https://relay.example.com` 原样保留）。
- `updateSettings({ compatBaseUrl, compatKey, compatModel: '  Qwen/Qwen-Image  ', compatCoverSize: '', compatInlineSize: '1024x576', compatEdits: true, compatExtraBody: '{"watermark":false}' })` 之后读回各字段；`settings.json` 落在 `image['openai-compat']` 下。
- 尺寸 `1024*576`、额外参数 `[1]`、`"x"`、`{"prompt":"a"}`、超过 4 KB 均抛 400。
- `publicSettings` 不含 `compatKey`，`compatKeySet` 为 true，三项必填齐全时 `compatReady` 为 true、缺模型时为 false。
- `hasImageProviderAuth(root, settings, 'openai-compat')`：缺任一项为 false；环境变量 `OPENAI_COMPAT_API_KEY` 可以替代 Key。
- `imageProviderConfig(settings, 'openai-compat')` 返回 `{ apiKey, model, baseUrl, compat: { coverSize, inlineSize, extraBody: { watermark: false }, edits: true } }`；`imageProviderConfig(settings, 'ark')` 的 `compat` 为 `null`。
- 未配置过的设置读出默认值：两个尺寸 `1536x1024`，`compatEdits` 为 false。

**Step 2:** 运行 → FAIL。

**Step 3: 实现要点**

```js
// SETTING_GROUPS 追加
{ id: 'openai-compat', fields: { key: 'compatKey', model: 'compatModel', baseUrl: 'compatBaseUrl', coverSize: 'compatCoverSize', inlineSize: 'compatInlineSize', edits: 'compatEdits', extraBody: 'compatExtraBody' } },
```

- `normalizeSettings` 中逐字段清洗（非法值回退默认值，读取时不抛错）。
- `updateSettings` 中逐字段校验（非法值抛 `{ status: 400 }`）；`compatExtraBody` 用 `parseCompatExtraBody(text)`：空返回 `{}`，否则 `JSON.parse`，要求普通对象、不含 `prompt`，原文不超过 4096 字节。
- `publicSettings` 增加 `compatBaseUrl`、`compatModel`、`compatCoverSize`、`compatInlineSize`、`compatEdits`、`compatExtraBody`、`compatKeySet`、`compatReady`。
- `hasImageProviderAuth`：`provider === 'openai-compat'` 时额外要求 `compatModel` 与地址（含 `baseUrlEnvKey` 覆盖）非空。
- 新增 `export function imageProviderConfig(settings, provider, env = null)`。

**Step 4:** 用例通过，`test/cover.test.js`、`test/settings-dialog.test.js` 不回归。

**Step 5:** `git commit -m "feat(settings): add openai-compat image provider fields"`

---

### Task 3：`generateCompatCover`

**Files:**
- Modify: `src/cover.js`
- Test: `test/openai-compat.test.js`

**Step 1: 写失败用例**（mock `fetchImpl` 记录 `calls`）

1. 文生图：URL 为 `${base}/images/generations`；请求体严格等于 `{ model, prompt: <含画幅引导>, n: 1, size: '1536x1024', watermark: false }`，不含 `response_format`、`output_format`、`background`；提示词末尾包含 `47:20`。
2. 额外参数 `{ size: '2048x872' }` 覆盖 `size`；`coverSize: ''` 时请求体没有 `size`。
3. `aspectRatio: '16:9'` 使用 `inlineSize`；`'1:1'` 在 `inlineSize` 为空时不发 `size`。
4. `edits: true` 加 data URL 参考图：走 `/images/edits`，body 是 `FormData`，`image` 字段是 Blob，额外参数中的对象值被 JSON 序列化。
5. `edits: false` 加参考图：抛错，`err.nonRetryable === true`，且没有发出请求。
6. 返回解析：`data[0].b64_json`、带 `data:image/png;base64,` 前缀的 b64、`images[0].url` 绝对地址、`/files/a.png` 相对地址（补全为 `origin + path`）；同源下载带 `authorization`，跨域下载不带。
7. WebP 字节提示 `output_format`；`{ task_id: 'x' }` 提示异步任务；HTML 响应体提示地址可能填错；401 / 404 / 429 文案；所有错误信息中都不出现 Key。
8. `generateCoverImage('openai-compat', ...)` 正确分发；JPEG 目标格式正确转换。

**Step 2:** 运行 → FAIL。

**Step 3: 实现要点**

- 把 `chatgptSubPromptWithAspect` 改名为 `promptWithAspect` 并原样复用（ChatGPT 订阅调用改为新名字，行为不变）。
- `compatSize(compat, aspectRatio)` 按「实现修订 1」选择尺寸。
- 文生图用 JSON；图生图用 `FormData` 并复用 `loadReferenceImage`。
- 响应先用 `res.text()` 读取再 `JSON.parse`，解析失败时报「返回的不是 JSON」。
- 下载复用 24 MB 流式上限的写法；同源判断为 `new URL(href).origin === new URL(base).origin`。跨域下载要求 https；同源时沿用 base 的协议（本机 http 可用）。
- 用魔数识别 WebP / PNG / JPEG，最后交给 `normalizeImageFormat`。
- 错误统一经 `providerDetail(…, apiKey)` 打码。

**Step 4:** 用例通过，全量 `npm test` 绿。

**Step 5:** `git commit -m "feat(cover): add OpenAI-compatible image generation adapter"`

---

### Task 4：调用方接入与参考图降级

**Files:**
- Modify: `src/custom-cover-styles.js`（`resolveCoverReferenceImage` 第 4 参数；`previewCustomCoverStyle` 改用 `imageProviderConfig`，并在不接受参考图时置空 portrait / style 参考）
- Modify: `src/custom-inline-style-preview.js`（`imageProviderConfig`、参考图置空、补传 `aspectRatio: '16:9'`）
- Modify: `src/inline-assets.js`（`generateInlineImage` 接收 `compat` 与 `acceptsReference`，后者为 false 时在拼提示词前置空风格参考图；对 compat 传 `aspectRatio: '16:9'`）
- Modify: `src/host.js`（`startCover` 解构出 `compat` 并只传给生图，不写入运行记录；`cover/generate` 与 `startInlineGeneration` 改用 `imageProviderConfig`，`resolveCoverReferenceImage` 传入 provider）
- Modify: `src/library-jobs.js`（`resolveImageProvider` 返回 `compat` 与 `acceptsReference`；`startLibraryGeneration` 在 `referenceRef` 存在且不接受参考图时抛 400；`libraryImageOptions` 对 compat 补 `aspectRatio`）
- Modify: `src/cli.js`（`handleCover` 改用 `imageProviderConfig(settings, provider, io.env)`，`resolveCoverReferenceImage` 传 provider）
- Test: `test/openai-compat.test.js`

**用例：**
- `resolveCoverReferenceImage(root, { usePortrait: true }, { portraitUrl: 'https://x/p.png', compatEdits: false }, 'openai-compat')` 返回 `referenceIgnored: true`；`compatEdits: true` 时原样返回。
- `generateInlineImage(diagram, { provider: 'openai-compat', compat, acceptsReference: false, ... })` 发出的请求为 JSON 文生图，`size` 等于 `inlineSize`。
- `startLibraryGeneration` 在不接受参考图时抛 `status: 400`，错误文案包含「未开启图生图」。
- `libraryImageOptions('openai-compat', 'square')` 带 `aspectRatio: '1:1'`。

**Step 5:** `git commit -m "feat(image): route openai-compat through cover, inline, library and CLI"`

---

### Task 5：测试连接与拉取模型路由

**Files:**
- Create: `src/compat-models.js`（`listCompatModels({ baseUrl, apiKey, fetchImpl })`、`rankImageModels(ids)`）
- Modify: `src/host.js`（`image-compat/test`、`image-compat/models`）
- Modify: `client/state.js`（`testImageCompat(patch)`、`listImageCompatModels(patch)`）
- Test: `test/openai-compat.test.js`

**行为：**
- 请求 `GET {base}/models`，带 `authorization`，`redirect: 'error'`，超时 15 秒。
- 200：返回 `{ ok: true, models: rank(ids).slice(0, 500), count }`。
- 404：返回 `{ ok: true, models: [], unsupported: true }`。
- 401 / 403：抛 400「鉴权失败」；其他非 2xx 抛 502 并附打码后的原因。
- 路由体可带 `compatBaseUrl`、`compatKey`；为空时使用已保存值（地址同样要经过 `normalizeCompatBaseUrl` 校验）；缺地址或 Key 时抛 400。
- `rankImageModels`：命中 `/image|img|flux|seedream|qwen-image|wan|kolors|sd|dall|kontext|imagen|cogview|hidream/i` 的排在前面，组内保持原顺序并去重。

**Step 5:** `git commit -m "feat(settings): test openai-compat connection and list models"`

---

### Task 6：CLI 参数

**Files:** `src/cli.js`、`test/cli.test.js`

- 在 `parseArgs` 选项、帮助文本和 `settings set` 映射中加入 `--compat-base-url`、`--compat-key`、`--compat-model`、`--compat-cover-size`、`--compat-inline-size`、`--compat-edits on|off`、`--compat-extra-body`。
- `patch.compatKey` 加入打码列表；`settings` 人读输出补充自定义接口的状态行。
- 用例：`settings set --compat-base-url https://relay.example.com/v1 --compat-key sk-x --compat-model m --compat-edits on --json` 读回正确，且 stdout 中不含 `sk-x`；`--compat-edits maybe` 报用法错误。

**Step 5:** `git commit -m "feat(cli): configure openai-compat image provider"`

---

### Task 7：设置弹窗

**Files:** `client/settings-dialog.jsx`、`client/settings-dialog-model.js`、`client/styles.css`、`test/settings-dialog.test.js`

- 模型层：草稿新增 `compat: { coverSize, inlineSize, edits, extraBody }`（`undefined` 表示未改）。`computeDirtyPages` 与 `buildSettingsPatch` 覆盖这 4 项；`freeModel` 提供方的模型同样走 `coverModels`；`buildSettingsPatch` 中 `compatModel` 去首尾空白。就绪统计通过 `keySetField: 'compatReady'` 自动生效。
- 界面：`apiProviders` 过滤掉 `freeModel`；新增「自定义接口」分组，宽卡片状态显示 `compatModel` 或「未配置」。选中后渲染 compat 表单：地址、Key、模型（`datalist` +「拉取模型列表」）、两个尺寸、图生图开关、折叠的额外参数（失焦时用 `JSON.parse` 原位校验）、测试连接与结果行。
- 用例：草稿只改 `compat.edits` 时 `cover` 页标脏，补丁包含 `compatEdits: true`；改模型时补丁中 `compatModel` 已去首尾空白。

**Step 5:** `git commit -m "feat(settings-ui): add custom OpenAI-compatible provider group"`

---

### Task 8：其他界面

**Files:** `client/app.jsx`（封面弹窗）、`client/inline-diagrams.jsx`、`client/custom-inline-style.jsx`、`client/library*.jsx`（图生图入口）、`client/image-canvas.jsx`（精修入口）

- 封面弹窗：`!acceptsReferenceImage(provider, settings)` 且已配置人物参考图时，显示提示行「当前提供方会忽略参考图」。
- 插图与插图风格弹窗：`freeModel` 时只读显示模型名；未就绪文案改为通用的「当前提供方还没完成配置」（订阅类文案保持不变）。
- 图库与画布：不接受参考图时，图生图与 AI 精修按钮 `disabled`，并给出 `title` 提示。

**Step 5:** `git commit -m "feat(ui): reflect openai-compat capabilities in cover, inline and library"`

---

### Task 9：文档

- README 服务表新增「自定义（OpenAI 兼容）」一行；数据外发说明加入自定义接口。
- `skills/dsh-xiaoyue-write-flow-cli/SKILL.md` 补充 CLI 参数。

`git commit -m "docs: document openai-compat image provider"`

---

### Task 10：验收

1. `npm test` 全绿，记录总数（基线 959 + 新增）。
2. `npm run build` 成功。
3. `npm run dev` 打开 `http://127.0.0.1:4173`，实际操作设置页：配置、测试连接（预览环境下用本地 mock 兼容服务）、保存后重开回显、额外参数报错、切换图生图开关；封面弹窗提示与图库按钮置灰；浅色、深色各截一张图。
4. 用本地 mock 兼容服务（node 脚本，监听 127.0.0.1，实现 `/v1/models` 和 `/v1/images/generations`）跑通一次真实 HTTP 封面生成；若用户提供真实 Key，再补一次真实服务冒烟。

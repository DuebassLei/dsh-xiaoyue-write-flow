# 自定义生图提供方（OpenAI 兼容）设计文档

- 日期：2026-12-06
- 状态：已确认
- 关联：[#12 设置里希望增加生文模型自定义和生图模型自定义功能](https://github.com/DuebassLei/dsh-xiaoyue-write-flow/issues/12)

## 1. 背景与意图

issue #12 的核心诉求是内置的生图提供方偏贵，希望能接入自己选的生图服务。

- **生文模型不做。** 改稿、标题、提示词等文本任务走 DSH 宿主的模型配置。本设计只覆盖生图。
- **底座选 OpenAI 兼容 `/images/generations`。** 硅基流动、各类中转站和自建网关普遍兼容这个接口，配置只需要地址、模型、Key、尺寸和少量额外参数，`/models` 也能用来做连通性检查和模型发现。
- **现有 OpenAI 提供方不能直接复用。** 它虽然能填自定义 API 地址，但模型限定在 6 个 GPT Image 型号，请求固定带 `output_format`、`background: opaque`，尺寸使用 `3008x1280` 等非标准值，硅基流动、各类中转等兼容服务大多不接受。

## 2. 目标、非目标与反目标

### 目标

- 新增一个独立的生图提供方「自定义（OpenAI 兼容）」，id 为 `openai-compat`，用户自填接口地址、API Key 和模型名。
- 覆盖现有全部生图入口：公众号封面、正文插图、自定义封面风格与插图风格试生成、图库生图、CLI。
- 支持封面与插图分别配置尺寸、可选的标准 `/images/edits` 图生图、额外参数 JSON、测试连接与拉取模型列表。
- 零新增运行时依赖，DSH 与 CLI 共享同一份设置。

### 非目标

- 不做生文模型自定义。
- 不做多渠道（同时保存多套兼容配置）。
- 不做 `/images/edits` 以外的图生图格式（硅基流动 JSON、魔搭异步任务、JSON 图片数组等）。
- 不支持 WebP 结果和异步任务型接口，遇到时给出明确提示。

### 反目标

- 不改动官方 OpenAI 提供方的请求、校验与文案，现有 OpenAI 用户零回归。
- 不在响应、日志或错误文案里输出 API Key。
- 不因参考图被忽略而让提示词与实际请求不一致。

## 3. 方案对比与决策

| 方案 | 做法 | 取舍 | 结论 |
| --- | --- | --- | --- |
| **A（采用）** | 新增独立提供方 `openai-compat` 与独立生图函数 `generateCompatCover` | 官方 OpenAI 路径不动；改动集中在新增代码和调用方取配置的入口 | **采用** |
| B | 给现有 OpenAI 提供方加「兼容模式」开关，放开模型、去掉 `output_format` / `background` | 改动最少，但尺寸校验、组织验证文案、模型白名单都要分支，回归风险落在现有 OpenAI 用户身上 | 放弃 |
| C | 把全部提供方重构为通用「渠道」模型 | 最灵活，但等于重写生图设置，与「不做多渠道」冲突 | 放弃 |

需求澄清结论：

| 问题 | 决定 |
| --- | --- |
| 参考图（图生图） | 始终走 `/images/generations`；设置里提供默认关闭的「支持图生图」开关，打开后带参考图的请求走标准 multipart `/images/edits` |
| 尺寸 | 封面、插图各一个可选尺寸，默认 `1536x1024`，留空则不发送 `size`；提示词末尾追加画幅引导 |
| 可选能力 | 额外参数 JSON、测试连接、拉取模型列表；不做多渠道 |
| 地址协议 | 必须 `https://`，仅本机地址（`localhost` / `127.0.0.1` / `::1`）允许 `http://` |
| API Key | 必填 |
| 未开图生图时的参考图 | 封面与插图在拼提示词前忽略参考图并继续生成；图库图生图与画布精修直接拒绝 |
| WebP 与异步任务 | 不支持，给出明确提示 |
| `response_format` | 不默认发送，兼容 `b64_json` 与 `url` 两种返回 |

## 4. 详细设计

### 4.1 提供方注册（`src/cover-options.js`）

- `COVER_PROVIDERS` 追加 `{ id: 'openai-compat', name: '自定义（OpenAI 兼容）' }`；`COVER_MODELS` 不加内置型号。
- `COVER_PROVIDER_META['openai-compat']`：
  - `subtitle: '任意 /images/generations 接口'`
  - `freeModel: true`（模型自由填写，`modelsFor('openai-compat')` 为空数组）
  - `fixedResolution: true`（封面弹窗不显示 1K / 1.5K / 2K，尺寸由设置决定）
  - `modelField: 'compatModel'`、`keyField: 'compatKey'`、`keySetField: 'compatReady'`、`baseUrlField: 'compatBaseUrl'`
  - `envKey: 'OPENAI_COMPAT_API_KEY'`、`baseUrlEnvKey: 'OPENAI_COMPAT_BASE_URL'`
  - `missingKeyError: '请先在设置中完成自定义生图配置（地址、模型和 API Key）。'`
- `INLINE_IMAGE_SIZES['openai-compat'] = '1536x1024'`，只用于登记提供方和计算画幅比例，实际发送值以设置为准。
- `providerFormats('openai-compat')` 返回 `['png', 'jpeg']`。

### 4.2 设置数据（`src/settings.js`）

存于 `settings.json` 的 `image['openai-compat']`，扁平字段沿用现有 `SETTING_GROUPS` 映射。

| 字段（分组内 / 扁平） | 默认值 | 校验 |
| --- | --- | --- |
| `baseUrl` / `compatBaseUrl` | 空（必填） | `https://`，或本机地址的 `http://`；不带账号密码、查询串和锚点；去掉末尾 `/`、`/images/generations`、`/images/edits`；不强制补 `/v1`；最长 500 字符 |
| `key` / `compatKey` | 空（必填） | 字符串，只留在本机 |
| `model` / `compatModel` | 空（必填） | 自由文本，去首尾空白，最长 200 字符 |
| `coverSize` / `compatCoverSize` | `1536x1024` | 空，或 `^\d{2,5}x\d{2,5}$` |
| `inlineSize` / `compatInlineSize` | `1536x1024` | 同上 |
| `edits` / `compatEdits` | `false` | 布尔 |
| `extraBody` / `compatExtraBody` | 空 | 空，或可解析为普通 JSON 对象的字符串；最大 4 KB；不得包含 `prompt` 键 |

- `publicSettings` 输出 `compatBaseUrl`、`compatModel`、`compatCoverSize`、`compatInlineSize`、`compatEdits`、`compatExtraBody`、`compatKeySet` 和 `compatReady`（三项必填都有值），不输出 Key。
- `hasImageProviderAuth` 对 `openai-compat` 要求地址、Key（含环境变量）、模型三项齐全。
- 新增 `acceptsReferenceImage(provider, settings)`：`openai-compat` 仅在 `compatEdits === true` 时返回 `true`，其余提供方保持现状返回 `true`。
- 新增 `imageProviderConfig(settings, provider, env = null)`，统一返回 `{ apiKey, model, baseUrl, extraBody, edits, coverSize, inlineSize }`，现有提供方只用到前三项。

### 4.3 生图请求（`src/cover.js` 新增 `generateCompatCover`）

签名：`generateCompatCover(prompt, { apiKey, model, baseUrl, size, extraBody, edits, format, referenceImage, aspectRatio, subject }, fetchImpl)`，并在 `generateCoverImage` 中分发。

- **文生图**：`POST {baseUrl}/images/generations`，JSON 请求体为 `{ model, prompt, n: 1, ...(size ? { size } : {}), ...extraBody }`。不发送 `response_format`、`output_format`、`background`；额外参数最后合并，可覆盖同名字段。
- **图生图**：仅当 `edits === true` 且传入 `referenceImage` 时，`POST {baseUrl}/images/edits`，multipart 字段为 `model`、`prompt`、`n`、`size`（有值时）、`image`（文件）；额外参数逐项转为表单字段，对象值先 `JSON.stringify`。参考图读取复用 `loadReferenceImage`（https 链接与 data URL）。
- **兜底**：`edits !== true` 却收到 `referenceImage` 时直接抛错并标记 `nonRetryable`。
- **尺寸**由调用方决定：

| 调用场景 | `size` |
| --- | --- |
| 封面、自定义封面风格试生成 | `coverSize` |
| 正文插图、自定义插图风格试生成 | `inlineSize` |
| 图库 `cover` 比例 | `coverSize` |
| 图库 `inline` 比例 | `inlineSize` |
| 图库 `square` / `portrait` 比例 | `1024x1024` / `1024x1536`；`inlineSize` 为空时也不发送 |

- **画幅引导**：把 `chatgptSubPromptWithAspect` 抽成通用的 `promptWithAspect`，封面 47:20、插图 16:9、图库按所选比例追加到提示词末尾。ChatGPT 订阅改为调用同一函数，行为不变。
- **超时与重试**：180 秒，不自动重试（生图非幂等，避免重复计费）。

### 4.4 返回解析

- 取 `body.data?.[0] ?? body.images?.[0]`。
- 优先 `b64_json`（去掉可能的 `data:image/...;base64,` 前缀，校验 24 MB 上限），其次 `url`。
- `url` 为绝对地址时直接使用；为相对路径时基于接口地址补全（先接口地址目录，再站点根）。与接口地址同源的下载带 `authorization`，跨域下载不带；下载同样限制 24 MB。
- 返回 `task_id` / `task_status` 等异步任务信封时，提示「该服务是异步任务型接口，暂不支持」。
- 结果只接受 PNG 与 JPEG，经 `normalizeImageFormat(raw, format)` 转为目标格式。识别到 WebP 时提示「服务返回了 WebP，可在额外参数里加 `"output_format": "png"`」。

### 4.5 错误文案

所有文案经 `providerDetail` 打码 Key 与 `Bearer` 令牌。

| 情况 | 文案要点 |
| --- | --- |
| 401 / 403 | 鉴权失败，检查 API Key 与模型权限 |
| 404 | 接口地址或模型名不对，检查地址是否填到 `/v1` |
| 429 | 触发限流或额度不足 |
| 返回 HTML 或非 JSON | 返回的不是 JSON，接口地址可能填错 |
| 其他 | `自定义生图{subject}生成失败（HTTP n）`，附 `error.message` / `message` 与请求 ID |
| 超时 | 生成超时，服务端可能仍在计费，避免立即重复提交 |

### 4.6 调用方接入与参考图降级

以下调用方改为通过 `imageProviderConfig` 取配置：`src/host.js`（封面、插图、两种风格试生成）、`src/inline-assets.js`、`src/custom-cover-styles.js`、`src/custom-inline-style-preview.js`、`src/library-jobs.js`（`resolveImageProvider` 与 `libraryImageOptions`）、`src/cli.js`。

| 场景 | 未开图生图时 |
| --- | --- |
| 封面人物参考图、自定义封面风格参考图 | 拼提示词前把 `referenceImage` / `runtimeReferenceImage` 置空，`coverPrompt` 收到 `hasReference: false`；运行记录写入提示「当前提供方未开启图生图，已忽略参考图」 |
| 正文插图风格参考图 | 拼提示词前置空 |
| 图库图生图、画布精修 | 返回 400：「当前生图提供方未开启图生图，可在设置中打开或换一个提供方。」 |

### 4.7 测试连接与拉取模型列表

- 路由：在 `src/host.js` 新增 `POST image-compat/test`、`POST image-compat/models`。
- 两者都请求 `GET {baseUrl}/models`（`authorization: Bearer`，超时 15 秒），不生图、不计费。
- 请求体可带弹窗中未保存的 `baseUrl` 与 `key`；`key` 为空时使用已保存的 Key。
- 测试连接：200 返回模型数量；404 返回「地址可达，但服务没有提供模型列表，请手填模型名」（不算失败）；401 / 403 / 网络错误给出对应文案。
- 拉取模型列表：解析 `data[].id`，名字含 `image`、`img`、`flux`、`seedream`、`qwen-image`、`wan`、`kolors`、`sd`、`dall` 等关键词的排在前面，最多 500 个，只作为下拉建议。

### 4.8 CLI（`src/cli.js`）

- `settings set` 新增 `--compat-base-url`、`--compat-key`、`--compat-model`、`--compat-cover-size`、`--compat-inline-size`、`--compat-edits on|off`、`--compat-extra-body <json>`；传空字符串表示清空。
- `cover --provider openai-compat` 可用，读取 `OPENAI_COMPAT_API_KEY` / `OPENAI_COMPAT_BASE_URL` 环境变量覆盖。
- `settings` 输出展示配置状态，Key 只显示「已配置」；`--compat-key` 纳入现有的密钥打码列表。

### 4.9 界面

**设置 → 生图模型**

- 在「API 密钥」「账号订阅」之后新增第三组「自定义接口」，用 `renderProviderCard(item, { wide: true })` 渲染一张宽卡片；状态区配置完成时显示模型名，否则显示「未配置」。
- 选中后的表单依次为：
  1. 接口地址（占位示例 `https://api.siliconflow.cn/v1`，说明「填到 /v1 为止」）
  2. API Key（沿用现有密码框与「已配置」状态）
  3. 模型名（文本框 + `datalist` 建议 +「拉取模型列表」按钮）
  4. 封面尺寸 / 插图尺寸（并排，说明「留空则不发送 size，由服务决定」）
  5. 支持图生图开关（说明「需要服务支持标准 /images/edits；关闭时封面会忽略人物参考图，图库图生图不可用」）
  6. 额外参数（JSON），折叠在高级项里，失焦校验并原位报错
  7. 测试连接按钮与内联结果
- `client/settings-dialog-model.js` 的 `computeDirtyPages`、`buildSettingsPatch`、`computeReadinessSummary` 覆盖新增字段。

**其他界面**

- 封面弹窗：已配置人物参考图但未开图生图时，提示「当前提供方会忽略参考图」。
- 正文插图弹窗、自定义插图风格弹窗：`freeModel` 提供方以只读方式显示设置中的模型名，并提供「去设置」链接。
- 图库：当前提供方不接受参考图时，图生图与画布精修按钮置灰并提示原因。
- 未就绪文案统一为「当前提供方还没完成配置」，替换 `inline-diagrams.jsx`、`custom-inline-style.jsx` 等处的「还没有 API Key」。

**文档**

- README「按需配置模型、检测、生图与图床」表格新增一行，数据外发说明补充自定义接口。
- `skills/dsh-xiaoyue-write-flow-cli/SKILL.md` 补充新的 CLI 参数。

## 5. 测试与验收

### 单元测试（`node:test`，`fetch` 全部 mock）

- `test/cover.test.js` 新增 `openai-compat` 组：
  - 文生图请求体只含 `model`、`prompt`、`n`、`size` 与额外参数，额外参数可覆盖 `size`；`size` 为空时不发送。
  - 开启图生图时走 multipart `/images/edits`，额外参数转为表单字段。
  - 未开图生图却收到参考图时抛 `nonRetryable` 错误。
  - 解析 `data[0].b64_json`、带 `data:` 前缀的 b64、`images[0].url`、相对路径 url；同源下载带鉴权头，跨域不带。
  - WebP、`task_id`、HTML 错误页、401 / 404 / 429 返回对应文案，且文案中不含 Key。
- `test/settings*.test.js`：地址校验（https 通过、本机 http 通过、局域网 http 拒绝、去掉 `/images/generations`）；尺寸格式；`extraBody` 对象校验、4 KB 上限、禁止 `prompt`；`publicSettings` 不泄露 Key；就绪判断；`acceptsReferenceImage`。
- 调用方：封面路由未开图生图时 `coverPrompt` 收到 `hasReference: false` 且请求不带图；图库图生图返回 400；插图按 `inlineSize` 发送；CLI `settings set` 与 `cover --provider openai-compat`。
- 路由：测试连接与拉取模型列表的 200 / 404 / 401 分支，以及图像类模型排序。
- 前端模型层：`settings-dialog-model` 的脏检查、补丁与就绪统计。

### 集成与回归

- 全量 `npm test`。基线：分支创建时 959 项全部通过，现有用例（尤其官方 OpenAI 组）不得变化。
- `npm run build`。

### 界面验收（`npm run dev` 本地预览，实际操作）

- 配置自定义提供方、测试连接、拉取模型列表、保存后重开确认回显。
- 额外参数填错 JSON 时出现原位提示。
- 切换图生图开关，确认封面弹窗提示与图库按钮状态随之变化。
- 浅色、深色两套皮肤各截一张图。

### 真实接口冒烟（可选）

- 用一个真实兼容服务（如硅基流动）各跑一次封面与插图生成；需要用户提供测试 Key。未执行时在交付说明中写明「真实接口未验证」。

### 完成标准

上述测试全部通过，界面验收截图齐全，README 与 CLI Skill 已更新。

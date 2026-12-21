# AGENT.md · 小钥写作工作流开发规范

本仓库同时提供 DeepSeek Harness（DSH）插件、独立 CLI 和模拟宿主的本地预览。三者共享业务逻辑和本地数据格式。技术栈：Node.js ≥ 20、JavaScript ESM、React 18 / JSX、esbuild、`node:test`。

## 开工顺序

1. **确认范围**：先看 `git status --short`，保留已有改动。按下表找到功能入口，读实现及邻近测试；涉及 Host、CLI 或落盘格式时，核对其他入口是否共用同一契约。
2. **评估与拆分**：接到新需求先评估目标、影响范围、依赖关系和风险，再决定拆分粒度；改动跨多个模块或体量较大时，按文件边界拆成互不依赖、可独立验证的子任务，并明确每个子任务的输入、产出和验证方式。
3. **多 Agent 并发执行**：拆分后的子任务用多个 Agent 并发处理；各 Agent 只改自己负责的文件，完成后汇报改动与验证结果，由主流程统一复核并跑验证。
4. **做最小修改**：沿用相邻代码的命名、格式和错误处理方式。通用业务规则放在 `src/`，由 Host 和 CLI 复用；界面交互与展示逻辑留在 `client/`。改源文件，不手改 `dist/`。
5. **重大改造后复核**：改动跨多个模块，或涉及并发与任务调度、持久化格式、公共入口、体量较大时，交付前必须单独做一轮 bug 复核：逐项检查边界条件、异常与中断路径、并发竞态、旧数据与接口兼容、既有测试契约；可另派 agent 独立审查，不能只以测试通过代替复核。确认的问题修复后重新跑验证。
6. **验证后交付**：按下方验证清单跑受影响的检查；用 `git diff --check` 和 `git diff --stat` 复核范围。交代改了什么、实际验证了什么、哪些检查未跑。未经要求，不提交、不推送、不发版。

## 按任务找入口

| 任务 | 先读 |
| --- | --- |
| 插件挂载、模块切换、全局状态 | [client/index.jsx](client/index.jsx) 注册宿主面板；[client/app.jsx](client/app.jsx) 组织工作台；[client/state.js](client/state.js) 管理客户端状态与请求；[client/styles.css](client/styles.css) 是公共样式入口。 |
| Web API、鉴权、接口错误 | [src/host.js](src/host.js) 的 `createHandler` 与对应业务模块；鉴权回归见 [test/host-auth.test.js](test/host-auth.test.js)。 |
| CLI 命令、参数与输出 | [bin/dsh-xiaoyue-write-flow.js](bin/dsh-xiaoyue-write-flow.js) → [src/cli.js](src/cli.js)；先看对应子命令的 `--help` 和测试。 |
| 稿件、设置与 JSON 持久化 | [src/store.js](src/store.js)、[src/settings.js](src/settings.js)、[src/fs-json.js](src/fs-json.js)；数据结构见 [README 配置与架构](README.md#配置与架构)。 |
| 写作提示词、公众号排版 | 模型与提示词加载看 [src/ai.js](src/ai.js) 和 [skills/](skills/)；公众号排版规则看 [vendor/layout/](vendor/layout/)。先确认工作区是否存在同名技能覆盖。 |
| 画室：单张、系列、漫图 | 界面与分镜状态看 [client/studio.jsx](client/studio.jsx)、[client/studio-model.js](client/studio-model.js)；服务看 [src/studio-routes.js](src/studio-routes.js)、[src/studio-store.js](src/studio-store.js)、[src/studio-runner.js](src/studio-runner.js)。 |
| 云同步、备份或发布 | 改同步与备份时看 [云端同步与备份配置指南](docs/cloud-sync-guide.md)；改安装包或发布流程时看 [CI 配置](.github/workflows/ci.yml) 和 [维护与发版指南](.github/RELEASING.md)。 |

## 开发约束

- **数据隔离**：宿主和 CLI 默认共享 `~/.dsh/dsh-xiaoyue-write-flow/`。本地预览使用模拟宿主与 `.dev/`；若环境已设置 `DSH_HOME`，预览会沿用它，测试前请确认路径指向隔离目录。CLI 实测写操作时显式传 `--data-dir <临时目录>`；自动化测试使用临时目录和模拟服务，不访问真实账号、模型额度或发布目标。
- **接口与数据兼容**：外部输入在接口层校验，沿用既有错误结构；写 JSON 优先复用 `writeJsonAtomic`。改字段时检查旧数据能否读取、其他入口能否继续使用。密钥由 Host 或 CLI 在本机使用，API 响应、日志、导出和测试夹具不应包含真实凭证。
- **界面稳定**：沿用现有 `ws-*` 样式和主题变量。涉及界面时验证默认/暗色主题与窄宽度；涉及 Tab、折叠或异步刷新时，检查焦点、滚动位置、公共按钮坐标和已填写草稿。画室的模式按钮和公共工作台不能再被分镜区顶动，分镜区在公共工作台之后渲染。
- **界面样式规范**：新增界面先复用所在表面的现有分区，不另造卡片。操作界面使用 `--bg`、`--card`、`--ink`、`--ink2`、`--ink3`、`--line`、`--hover`、`--accent`；分区用 1px `--line`，不用阴影、渐变、彩色边框或独立圆角卡片。中文标签使用 12–13px，不用英文大写眉题、胶囊标签或营销式说明。表单行用「固定标签 + 自适应控件」，选择框保持透明底，悬停才用 `--hover`；勾选框使用 14px 和 `accent-color: var(--accent)`。次级选项缩进在触发它的控件下方。按钮沿用 `ws-prep-small-btn` 或相邻表面的现有按钮，主操作只用一个 `is-primary`。备稿写作选项的实现基准是 `ws-prep-write-options`。
- **安装包约束**：发布包零运行时 npm 依赖；React 由宿主提供，构建期依赖由 [scripts/build.mjs](scripts/build.mjs) 按产物打包。客户端或本地解析工具的源文件变更后运行 `npm run build`，复核随仓库跟踪的 `dist/` 产物。`dist/` 构建不完全确定，改动只涉及 `src/`、`test/` 时不必重建；确需重建时先 `git diff --stat -- dist/` 确认差异来自本次改动。
- **CI 稳定**：CI 与 Release 在 Ubuntu、Windows、macOS 的 Node 20 和 22 上各跑一遍全量测试，Release 还会并发 10 个作业，机器负载远高于本地。新增测试不要依赖执行快慢和全局共享状态：等待异步任务用「轮询到终态 + 足够长的上限」，不要用固定小次数（历史上 40 次 × 10ms 的窗口在 CI 高负载下反复超时）；断言只针对本次结果集合，不要依赖 ID 生成顺序或字典序；涉及时间、随机、并发的用例先想清楚跨平台和跨 Node 版本是否仍成立。提交前在本地至少跑一遍受影响文件，发版前跑全量。
- **ID 生成**：新增 ID 时各段必须定宽（`padStart`），避免任何一段变长导致同毫秒内后生成的 ID 反而更小——这类顺序翻转只在计数器或时间戳跨位时偶发，本地几乎复现不出来，却会让 CI 间歇失败。产品侧排序一律按 `updatedAt`/`createdAt` 字段，不要按 ID 字符串排序。

## 本地启动与验证

首次启动：在根目录依次运行 `npm ci`、`npm run build`、`npm run dev`，再打开 `http://127.0.0.1:4173`。前端迭代可另开终端运行 `npm run watch`。脚本定义以 [package.json](package.json) 为准。

| 改动 | 验证 |
| --- | --- |
| 局部业务逻辑、接口、CLI | 先用 `node --test <具体测试文件>` 跑相关用例，例如 `node --test test/studio-routes.test.js`；新增或改变行为时补对应测试。 |
| JSX、CSS、交互 | `npm run build`，在浏览器按真实操作路径复测。仅构建成功不能证明布局或交互正确。 |
| 跨模块、共享数据或兼容性 | `npm test` 跑全量测试；跨平台验证优先用该入口，它会展开测试文件列表，无需依赖 shell 的通配符行为。重大改造先完成独立 bug 复核，修复确认的问题后再跑全量测试，并在交付说明中写明复核结论。 |
| 构建、依赖、包入口、发版 | `npm run check:package`；按发版指南生成安装包并跑 `npm run smoke:package`，确认不安装开发依赖也能运行。 |
| 仅改文档 | 核对路径、命令和事实，检查差异；无需重建应用。 |

<div align="center">
  <br>
  <img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/icon.png" width="76" height="76" alt="小钥工作台图标">
  <h1>小钥工作台</h1>
  <p><sub>XIAOYUE WRITE FLOW · LOCAL-FIRST EDITORIAL WORKBENCH</sub></p>
  <p><strong>灵感、成稿、生图、排版、发文、复盘——写公众号和小红书需要走的路，这一套工作台全包了，而且全都跑在你自己的电脑上。</strong></p>
  <br>
  <p>
    <a href="#安装入口"><img alt="DeepSeek Harness 0.2.x" src="https://img.shields.io/badge/DeepSeek%20Harness-0.2.x-2D2C2A?style=flat-square&labelColor=171716"></a>
    <a href="#安装入口"><img alt="CLI dsh-xiaoyue-write-flow" src="https://img.shields.io/badge/CLI-xiaoyue--write--flow-2D2C2A?style=flat-square&labelColor=171716"></a>
    <a href="#开发指南"><img alt="Zero Runtime Deps" src="https://img.shields.io/badge/Runtime-Zero%20Deps-2D2C2A?style=flat-square&labelColor=171716"></a>
    <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-FF5A2C?style=flat-square&labelColor=171716"></a>
  </p>
  <p>
    <a href="#安装入口">安装</a> &nbsp;·&nbsp;
    <a href="#系统功能">系统功能</a> &nbsp;·&nbsp;
    <a href="#开发指南">开发指南</a> &nbsp;·&nbsp;
    <a href="docs/review-growth-guide.md">复盘成长指南</a> &nbsp;·&nbsp;
    <a href="docs/cloud-sync-guide.md">云端同步指南</a> &nbsp;·&nbsp;
    <a href="#作者与交流">作者与交流</a> &nbsp;·&nbsp;
    <a href="SPONSOR.md">赞赏支持</a>
  </p>
</div>

<br>

<img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/hero.webp" alt="小钥写作工作流稿面首页：今日待办提醒、按工序状态归拢的文章卡片列表与旧纸头条" width="100%">

<p align="center">
  <sub>所有数据只存在本机 · 运行时不依赖任何 npm 包 · DSH 插件与独立 CLI 共用 <code>~/.dsh/dsh-xiaoyue-write-flow/</code>，需要多设备时用 R2 / Google Drive 同步。</sub>
</p>

<br>

---

## 安装入口

三种入口按你的环境挑一个就行。DSH 插件和独立 CLI 读写同一个本机目录 `~/.dsh/dsh-xiaoyue-write-flow/`（内置跨进程文件锁，可以同时开），配好 R2 / Google Drive 还能跨设备增量同步；如果连宿主都不想装，直接用桌面版：

| 入口方式 | 适合场景 | 文本模型方案 | 安装方式 |
| --- | --- | --- | --- |
| **DeepSeek Harness 插件** | DSH 桌面版 / 网页版用户 | 复用 DSH 宿主模型（支持按场景分槽位） | `dsh plugin --profile desktop add dsh-xiaoyue-write-flow` |
| **独立 CLI（`dsh-xiaoyue-write-flow`）** | Claude Code / Cursor / Codex / 自动化脚本 | 零依赖直跑排版、体检、推草稿与小红书导出 | `npm install -g dsh-xiaoyue-write-flow` |
| **桌面版（独立客户端）** | 不想装任何宿主，下载即用 | 直连 OpenAI 兼容接口（Ark / 百炼 / MiniMax 等） | 从 [GitHub Releases](https://github.com/DuebassLei/dsh-xiaoyue-write-flow/releases) 下载安装包，首次运行输入激活码 |

### DeepSeek Harness 插件

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的「插件 → 添加插件」中输入 **`dsh-xiaoyue-write-flow`** 一键安装；或使用命令行（需要 DSH `>=0.2.1-rc.5 <0.4.0`，纯 JS 引擎，macOS / Windows / Linux 通用）：

<table>
<tr>
<td width="50%" valign="top">

**桌面版**

```bash
dsh plugin --profile desktop add dsh-xiaoyue-write-flow
```

<sub>安装前请完全退出 DeepSeek Harness，完成后重新打开。</sub>

</td>
<td width="50%" valign="top">

**网页版**

```bash
dsh plugin --profile web add dsh-xiaoyue-write-flow
```

<sub>安装完成后重启 <code>dsh web</code> 即可在侧栏进入。</sub>

</td>
</tr>
</table>

<details>
<summary>查看插件窗口安装示意图</summary>
<br>
<p align="center">
  <img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/install.webp" alt="在 DeepSeek Harness 的添加插件窗口中输入 dsh-xiaoyue-write-flow" width="680">
</p>
</details>

### 独立 CLI 与外部 Agent

需要 Node.js 20+，不装任何宿主即可完整调用：

```bash
# 免安装试用
npx dsh-xiaoyue-write-flow --help

# 全局安装
npm install -g dsh-xiaoyue-write-flow
```

<details>
<summary><strong>源码构建、独立本地预览与卸载</strong></summary>

```bash
# 克隆并构建
git clone https://github.com/DuebassLei/dsh-xiaoyue-write-flow.git
cd dsh-xiaoyue-write-flow
npm ci
npm run build

# 从本地目录安装
dsh plugin --profile desktop add "$PWD"
```

```bash
# 独立本地预览（模拟宿主，测试数据隔离在 .dev/，浏览器打开 http://127.0.0.1:4173）
npm run dev
```

```bash
# 卸载插件
dsh plugin --profile desktop remove dsh-xiaoyue-write-flow
```

</details>

### 桌面版（独立客户端）

不需要 Node.js 命令行，从 [GitHub Releases](https://github.com/DuebassLei/dsh-xiaoyue-write-flow/releases) 下载对应系统的安装包安装即可：Windows 为 NSIS 安装程序，macOS 提供 arm64 / x64 两版 DMG，Linux 为 AppImage。桌面版自带完整工作台与全部工序；写作模型通过环境变量直连 OpenAI 兼容接口（Ark / 百炼 / MiniMax 等），不依赖 DeepSeek Harness。

<sub>**提示**：安装包未做代码签名，macOS / Windows 首次运行可能提示安全确认，允许即可；首次启动需输入 8 位激活码（可向作者索取）。</sub>

<details>
<summary>源码构建桌面安装包</summary>

```bash
npm ci
npm run build
```

再按目标平台执行 electron-builder（与 GitHub Actions 发版一致）：

```bash
# Windows（PowerShell，单行执行）
npx electron-builder --win nsis --publish never --config.extraMetadata.main=desktop/main.cjs --config.extraMetadata.environment.DESKTOP_ACTIVATION_SEED=<种子密钥>

# macOS / Linux
npx electron-builder --mac dmg --arm64 --publish never \
  --config.extraMetadata.main=desktop/main.cjs \
  --config.extraMetadata.environment.DESKTOP_ACTIVATION_SEED=<种子密钥>
npx electron-builder --linux AppImage --x64 --publish never \
  --config.extraMetadata.main=desktop/main.cjs \
  --config.extraMetadata.environment.DESKTOP_ACTIVATION_SEED=<种子密钥>
```

<sub>**注意**：`DESKTOP_ACTIVATION_SEED` 必须通过 `--config.extraMetadata.environment.*` 传入（与 CI 相同），它会被写进打包后 package.json 的 `environment` 字段，运行时由 `desktop/main.cjs` 读取注入。只设 shell 环境变量是无效的，漏掉这一项打出的安装包激活码校验会全部失效。种子密钥见仓库 Secrets 的 `DESKTOP_ACTIVATION_SEED`；生成激活码用 `node scripts/gen-activation.mjs`，同样读该环境变量。</sub>

</details>

<br>

---

## 系统功能

写过的稿子、配过的图、试过的排版风格，平时散落在十几个软件里，换一篇稿就要重新搬一遍。小钥写作工作流把这些环节接到了一起：一篇稿从选题到发布经过 01–06 六道工位，每一步的产物（纸条、改稿记录、图片、版本）都留在同一个工作区里，随时能回头改、能撤销。除了主线，还有独立的「画室」管单张图、系列套图和漫图；界面有 **5 套皮肤**（Editorial 纸面编辑部 / Classic 经典 / Landscape 山水 / Orbit 轨道 / Plain 素笺）× **5 套配色**随便换。复盘里验证过的写法和文风偏好，下一篇开稿时会自动带进来。

<img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/workflow.gif" alt="小钥写作工作流六道工序全链路闭环：01 备稿、02 稿面、03 视觉、04 排版、05 分发、06 复盘与复盘回流" width="100%">

<br>

### 01 · 备稿与商单闭环

> 想法先别急着丢。记下来、归好类、排上日期，接商单也不慌。

<img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/prep.webp" alt="备稿页：顶部快捷速记、左侧交稿时间表与商单袋、右侧图文纸条" width="100%">

<table>
<tr>
<td width="50%" valign="top">
  <strong>全局速记 <code>⌘J</code></strong>
  <p>任意页面按 <code>⌘J</code>（macOS）或 <code>Alt+Shift+J</code> 呼出浮窗，支持文字、<code>⌘V</code> 截图、拖拽图片与链接，关闭即回到原编辑选区。</p>
</td>
<td width="50%" valign="top">
  <strong>交稿时间表 × 商单袋</strong>
  <p>按交稿日期排布选题袋；开启「商单」展开甲方要点卡（合作方、卖点、必带项、禁忌红线），支持粘贴原文或导入 <strong>PDF / Word（<code>.docx</code>）</strong> 自动提炼。</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <strong>双轨外部成稿出口</strong>
  <p>既可站内 AI 带料起草或对照写作，也可一键导出确定性<strong>备料单 Markdown</strong> 去 Obsidian / 飞书 / Claude Code 写完，再拖入 <code>.md</code> 原地成稿并继承排期与商单约束。</p>
</td>
<td width="50%" valign="top">
  <strong>100% 离线确定性核心</strong>
  <p>除原文提炼、碎片聚类、带料起草 3 个显式 AI 按钮外，其余速记、归袋、排期占位与商单核对全部纯本地运行，零模型依赖。</p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
  <strong>热点选题</strong>
  <p>备稿页一键打开热榜抽屉，按综合热搜 / 科技开发 / 海外视野 / 新闻资讯 / 影音娱乐浏览 <strong>46 个平台来源</strong>（数据来自 <a href="https://yiktt.github.io/hotboard/" target="_blank" rel="noopener noreferrer">今日热榜</a>），支持切换地区、筛选与手动刷新，单条热点可一键存为纸条或直接建成选题袋。</p>
</td>
<td width="50%" valign="top">
  <strong>固定白名单 · 本机代理</strong>
  <p>热榜请求只由本机服务端按来源白名单代理，不接受任意 URL；5 分钟内存缓存、超时中止与响应体大小限制，上游异常统一返回友好提示，不暴露堆栈，热点链接仅允许 http/https。</p>
</td>
</tr>
</table>

<br>

### 02 · 稿面精修与双层质检

> AI 改稿最怕"越改越乱"。这里只动你点名的段落，改了什么、改前改后，都摊开给你看。

<img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/writing.webp" alt="成稿工作区：左侧对话改稿、中间纸面按段精修与组件插入、右侧五印进度与标题候选" width="100%">

<table>
<tr>
<td width="33.3%" valign="top">
  <strong>今日首页 &amp; 复盘回流</strong>
  <p>打开即见今日提醒与待办，同名稿与 7 天未动草稿自动折叠归拢。关联复盘实验后，侧栏顶部提示「本篇带着什么」，一键带入改稿对话。</p>
</td>
<td width="33.3%" valign="top">
  <strong>按段编辑 &amp; 定向改稿</strong>
  <p>导入 <code>.md</code> 直入稿纸，支持单段点击精修、左侧对话定向改段、文内查找替换、飞书图片自动转存，以及审稿版 <code>reimport</code> 影响预检。</p>
</td>
<td width="33.3%" valign="top">
  <strong>版本安全网</strong>
  <p>未保存段落本机自动暂存；随时查看任意一次改稿的逐字 Diff，支持单段退回与整步撤销，放心放手大改。</p>
</td>
</tr>
</table>

<br>

<img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/quality.webp" alt="朱雀质检与商单核对：正文标红、纸边批注改写与保留、视频装裱卡与右侧甲方要点笺" width="100%">

- **朱雀 AI 味质检**：支持 API 一键在线检测或拖入朱雀 PDF 报告；标红段落直出纸边批注与右侧队列，支持单段改写、多组并发批量处理、逐段看 Diff 或保留原样。
- **零成本本地发布体检**：即时拦下飞书临时图、本地/base64 图、未填占位、空标题或超 64 字标题等阻断项；对 33–64 字标题截断、手机端文字墙、外链、关联商单的**必带信息 / 禁忌红线**与自定义提醒词提供段落级定位（供人工复核，不代表微信审核结论）。

<br>

### 03 · 封面、插图、动画卡与暗房图库

> 封面插图不用来回切工具。生成、挑选、精修、插回正文，图片的每次迭代都有版本可查。

<table>
<tr>
<td width="50%" valign="top">
  <h4>封面印样 &amp; 正文插图展台</h4>
  <img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/cover-inline.webp" alt="封面印样档案：版本缩略条、1:1 裁切安全线、大图检视与原图下载" width="100%">
  <p>
    <strong>封面</strong>：<strong>8 套内置风格</strong>（含清新日漫 Q 版）+ 最多 <strong>30 套自定义风格</strong>；配套「封面印样档案」，支持 <strong>1:1 次条裁切安全框</strong>、大图检视与提示词复看。<br>
    <strong>插图</strong>：<strong>7 套内置画风</strong> + 最多 <strong>30 套自定义风格</strong>；先分析段落再出图，支持展台聚焦、<strong>单图重画与最近 5 版历史</strong>、大图内 A/B 对比。
  </p>
</td>
<td width="50%" valign="top">
  <h4>纯内联 SVG 动画卡</h4>
  <img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/svg-cards.webp" alt="正文中的 SMIL 动画 SVG 卡片" width="100%">
  <p>
    <a href="docs/assets/svg-card-layouts.png"><strong>12 种版式</strong></a>，支持悬停或方向键预览动画。除概念、步骤、拆解、对比、表格、柱状图、时间线和手机演示外，还能做环形关系、筛选漏斗、金句海报和问答手记。<br>
    100% 公众号白名单内联 SMIL 动画，无外链、无脚本；选择插入段落后，短段落默认在同一节内向前后各扩展最多 3 段。点击「生成素材」可查看原文、改为仅用当前段落或手动勾选，插入位置保持不变。
  </p>
</td>
</tr>
</table>

**图库印样与全屏暗房画布（Contact Sheet & Darkroom）**

<img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/darkroom.webp" alt="全屏暗房画布：标注图层、局部重绘与整图改写、前后拖动对比滑杆与版本链管理" width="100%">

<table>
<tr>
<td width="33.3%" valign="top">
  <strong>跨文章印样总览</strong>
  <p>按文章聚合封面、插图、正文图与独立「散页」（多图自动收折为扇形印样条）；保留上传原文件名，失效外链朱砂框标出，一键绑定封面 / 插图 / 备稿。</p>
</td>
<td width="33.3%" valign="top">
  <strong>7 大生图引擎</strong>
  <p>内置文生图 / 图生图（<code>2.35:1</code> / <code>16:9</code> / <code>1:1</code> / <code>3:4</code>），覆盖火山方舟、阿里云百炼、MiniMax、Google Gemini、OpenAI、<strong>ChatGPT 订阅通道</strong>与<strong>自定义 OpenAI 兼容接口</strong>；失败任务支持原参数一键重试。</p>
</td>
<td width="33.3%" valign="top">
  <strong>全屏暗房精修</strong>
  <p><strong>标注图层</strong>（框选、箭头、自动编号、马赛克、橡皮擦、文字，与原图分离存储）、<strong>局部重绘</strong>（mask 羽化无痕回贴，涂抹区外像素逐字节不变）与<strong>整图改写</strong>；前后拖动对比，一键「用到文章」同步版本链。</p>
</td>
</tr>
</table>

<br>

### 04 · 公众号排版、装裱组件与直推草稿箱

> 排版引擎是纯 JS 写的，样式全部落在公众号白名单内。预览里长什么样，发出去就是什么样，不用二次调整。

<img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/layout.webp" alt="公众号排版预览：15 套正文皮肤、15 色与自定义配色、开头横幅、配图框、文末标识、信息流预览与推送草稿箱" width="100%">

<table>
<tr>
<td width="33.3%" valign="top">
  <strong>15 套皮肤 × 15 色 + 自定义</strong>
  <p>涵盖标准、杂志、极简、极客、醒目、质感、手账、雅致、卡片、暗夜，以及<strong>画廊、瑞士、报刊、宋韵、黑金</strong>；支持自定义 Hex 主题色、小节英文副标题、开头横幅与<strong>正文 / 信息流双预览</strong>。</p>
</td>
<td width="33.3%" valign="top">
  <strong>出版级装裱组件</strong>
  <p>内置<strong>索引标签卡配图框</strong>（<code>![短标 | 解读]</code> 自适应居中）、<strong>10 套视频装裱卡</strong>（原色钛金属 / 典藏白页 / 悬浮视窗 / 松影剧场 + 月相银幕 / 水墨长卷 / 工程蓝图 + 导演监视器 / 田野磁带机 / 放映暗盒 3 套 SMIL 动态硬件装裱）、横滑图集、长图卡、长提示词卡与 <strong>5 套文末收尾印记</strong>（落日余晖 / 刊尾星印 / 余音终止 / 卷终朱印 / 瑞士终符）。</p>
</td>
<td width="33.3%" valign="top">
  <strong>一键复制 &amp; 直推草稿箱</strong>
  <p>零外部依赖本地即时渲染：既可一键复制全文直接粘入公众号编辑器，也可配置<strong>多个公众号凭证</strong>并在推送时选择目标账号，把排版正文与封面直接推送到对应草稿箱。</p>
</td>
</tr>
</table>

<br>

### 05 · 公众号贴图（小绿书）与一稿多发

> 一篇公众号母稿，能顺手变成小绿书和小红书图文。两个出口共用同一块图文画布：小绿书直推草稿箱且支持原地更新，小红书导出 2× 高清图文，还能派生出串推和通用 Markdown。

```mermaid
flowchart LR
  M["公众号母稿"] --> NP["贴图（小绿书）"]
  M --> D["一稿多发"]
  D --> XHS["小红书"]
  D --> MD["Markdown / 串推"]
  NP --> C["共享图文画布"]
  XHS --> C
  C --> PUSH["直推 / 增量更新公众号贴图"]
  C --> EXP["导出小红书 2× 高清图文"]
```

<img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/xhs.webp" alt="小红书图文与公众号贴图共享设计画布：多版本风格切换、瑞士大字报卡片网格、配图剪裁与整页样式调节" width="100%">

<table>
<tr>
<td width="33.3%" valign="top">
  <strong>10 套具名风格 + 自由发挥 + 参考图定制</strong>
  <p>内置瑞士山岳海报、复古科技报纸 / 纽约客专栏、瑞士大字报 + 荧光笔、Monocle 日系杂志、工业工具说明书、红笔手账备课本、工程实测报告、编辑部杂志画报、黑胶 × 潮流 Zine 与<strong>青绿山水 · 数字长卷</strong>，另有 AI 自由发挥；支持叠加自然语言想法与最多 <strong>10 张参考图</strong>。</p>
</td>
<td width="33.3%" valign="top">
  <strong>共享无限画布 × 多版同屏对比</strong>
  <p>公众号贴图与小红书共用 1080×1440 画布与版本历史；支持单行/网格缩放、点选图层直改字号样式、<strong>10 套配色 × 6 套背景装饰</strong>、无损插图剪裁与单页定向重设计；最多保留 <strong>12 轮设计快照</strong>，支持 <strong>4 版同屏对比</strong>。</p>
</td>
<td width="33.3%" valign="top">
  <strong>公众号贴图增量直推 &amp; 多平台派生</strong>
  <p>一键直推公众号「贴图（小绿书）」草稿箱，自动附带微信原生可点击 <code>#话题</code>；二次点「更新贴图」按单卡指纹<strong>原地增量同步</strong>（只改文案 0 重绘 0 重传，改单卡只传改动页）。同时支持 2160×2880 PNG / 整页 GIF 打包导出，以及<strong>即刻 / X 串推</strong>与<strong>知乎 / 掘金 / 博客 Markdown</strong> 派生。</p>
</td>
</tr>
</table>

<br>

### 06 · 排期日历、数据复盘与个人文风

> 排期管"这周发什么"，复盘管"哪类稿子数据好"。验证有效的写法会存进个人技能，下一篇直接按它来。

<table>
<tr>
<td width="50%" valign="top">
  <h4>一周排期日历</h4>
  <img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/schedule.webp" alt="一周排期日历：下一篇倒计时、七日排期与空版占位、过点待确认与待排搜索" width="100%">
  <p>待排稿件支持搜索与就绪筛选，拖拽排期或按天定时；备稿袋的目标日以虚线占位，过点未发自动标红，标记已发时记录真实发表时间。</p>
</td>
<td width="50%" valign="top">
  <h4>数据复盘 &amp; 个人写作风格</h4>
  <p>在「本期文章」展开任意文章，选择仅看数据、关联稿件或粘贴正文，也可以尝试读取公众号公开链接。点击生成后，写作模型会收到发表标题、统计指标、你选定的正文以及该篇已确认采用的写作尝试。单次点击收藏好句与点评，按稿件题材（<code>reviewTopic</code>）带入下一篇初稿、拟标题或改稿对话，并由你手动确认实际采用；发表后分层对照「首七天同口径」与「单篇明细快照（显式标出导出日龄）」并冻结判断快照。在「我的写法」中可纯本地手选跨篇批注与反例（可选开启 AI 分组提议：默认关闭，先看发送预览且每次最多 20 条，只发 <code>id / part / 短引文 / 摘要</code>，不含全稿、私有备注或其他收藏，模型仅返回 ID 分组），将验证过的习惯沉淀为按题材触发、可随时停用的个人写作准则；写进 <code>skills/writer.md</code> 或 <code>skills/headline.md</code> 与整体规律共用同一差异预览、哈希冲突检测、备份与单段撤回通道。单篇报告缓存留在本机，收藏、尝试、判断与已保留摘录随 <code>insights.json</code> 同步。</p>
  <img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/insights.webp" alt="数据复盘：编辑部摘要、核心指标、每日阅读趋势、流量来源占比与单篇明细补齐" width="100%">
  <p>导入公众号后台 XLS（数据趋势 / 用户增长 / 单篇明细），按题材与标题套路对比前 7 天表现，把「下一篇试什么」回流到稿面；内置<strong>朋友唠嗑、白描手记、犀利观点、慢热叙事、明白话科普、人味写作 6 套预设口吻</strong>可一键启用切换，也支持投喂 <strong>1–5 篇过往文章</strong>提炼个人写作口吻并固化为本地 Skill。完整的四阶段闭环、双口径规则与技能写入安全边界见 <a href="docs/review-growth-guide.md"><strong>复盘与个人写作体系指南</strong></a>。</p>
</td>
</tr>
</table>

<br>

### 画室 · 图片生成工坊

> 主线之外的独立生图入口，三种玩法：**单张图 / 系列统一风格套图 / 漫图**。每次出图由一份"配方"（画风、图型、主题色、影调等）驱动，一次最多 12 张；画风、图型、主题色与影调来自官方 `handraw-style` 资源包，成品能直接用作封面、正文插图或存进暗房图库。

<table>
<tr>
<td width="33.3%" valign="top">
  <strong>配方驱动的三种模式</strong>
  <p>画风（支持双画风融合）+ 图型 + 主题色 + 影调 + 比例 + 纯图/图文模式 + 补充说明组成一份<strong>可导入导出的配方</strong>：单张快出、系列 1–12 张（AI 分镜规划或手动草稿卡，可先出样张确认再跑剩余，支持 CSV 导入）、漫图 2–12 页（默认 SB-* 漫画分镜图型，逐页编辑与单页重规划）。<code>SC-021</code> 图型支持 7 种构图变体。</p>
</td>
<td width="33.3%" valign="top">
  <strong>资源包四层读取</strong>
  <p>内置 <strong>396 款画风（FA–FI 九组）、194 种图型（含 71 条漫画分镜与 24 条 Logo 版式）、36 组主题色与 16 种影调</strong>，取自 <a href="https://github.com/yang0/handraw-style"><strong>yang0/handraw-style</strong></a>（MIT，署名 yang0）；运行时按<strong>本地资源目录（只读）→ 本机缓存 → 内置资源 → 离线</strong>四层读取：插件自带元数据与缩略图开箱即用（环境变量 HANDRAW_BUILTIN=0 可关闭），也支持一键同步官方资源（GitHub 失败自动回退 Gitee 镜像）或导入 Release 附件的资源包 zip。本地已有自定义风格以「我的画风」并入画风采单。</p>
</td>
<td width="33.3%" valign="top">
  <strong>产出回写与精修</strong>
  <p>单并发任务、逐张落盘、失败隔离可单张重试；「设为封面」仅派生 47:20 副本且<strong>画室原图永不裁切</strong>，也可一键回写正文插图或图库。支持整图改写与带批注蒙版的局部重绘（旧图保留最近 5 版）、竖条拼长图导出、ZIP 导出与脱敏配方分享（不含密钥与上游图片）。</p>
</td>
</tr>
</table>

画室加载失败时会给出明确原因并每 4 秒自动重试；资源包未就绪时仍可浏览已有作品。设计细节见 <a href="docs/plans/2026-12-16-image-studio-design.md"><strong>画室图片生成设计文档</strong></a>。

<br>

### 外部 Agent 与 CLI

如果你使用 **Claude Code / Cursor / Codex / WorkBuddy** 等外部 Agent，不必背命令，直接复制下面这段话发给它完成初始化（支持 Skills 的 Agent 也可直接加载 [skills/dsh-xiaoyue-write-flow-cli/SKILL.md](skills/dsh-xiaoyue-write-flow-cli/SKILL.md)）：

```text
帮我全局安装 dsh-xiaoyue-write-flow（npm install -g dsh-xiaoyue-write-flow），跑一下 dsh-xiaoyue-write-flow --version 确认装好，再读一遍 dsh-xiaoyue-write-flow --help 和 dsh-xiaoyue-write-flow skills --json；以后我让你排公众号、做小红书图文、做 SVG 动画卡、做画室图片生成（单张/系列/漫图）、管个人写作风格或推草稿箱，都直接用 dsh-xiaoyue-write-flow（加 --json）。
```

装好之后，直接用自然语言指挥你的 Agent：

| 想做什么 | 直接这样说 |
| --- | --- |
| **排版预览** | 「把 `article.md` 用质感风 + 松柏金排成公众号 HTML，加开头横幅和文末关注卡，导出给我预览。」 |
| **推草稿箱** | 「先测一下公众号凭证，通了就把 `article.md` 连同 `cover.png` 直接推到草稿箱。」 |
| **转小红书** | 「把 `article.md` 做成一套小红书图文，先列风格让我挑，再导出 2× 高清卡片和文案。」 |
| **画室生图** | 「用画室给『城市夜晚的便利店』做一套 6 张统一风格的系列图，先出第一张给我确认。」 |
| **提取文风** | 「读一下我这三篇历史文章，总结我的个人写作风格，以后写稿都按这个口吻来。」 |

<br>

### 按需配置与云端同步

> 用到的外部服务（文本模型、朱雀质检、生图、图床）全部走你自己的账号，额度自己控制。API 密钥只存在本机 `settings.json`（权限 `600`），界面和请求里都不会出现明文。

| 服务 | 用途 | 配置入口 |
| --- | --- | --- |
| **DeepSeek Harness 模型** | 改稿、标题、横幅、封面/插图提示词、画室系列与漫图分镜规划、风格分析与一稿多发 | 在 DSH 宿主配置模型，并在插件中按场景分配槽位 |
| **朱雀 API / PDF 报告** | 在线检测 AI 味或导入 PDF 报告逐段定位 | 「设置 → 朱雀质检」填入 EdgeOne Makers API Key（或环境变量 `ZHUQUE_API_KEY`），或直接拖入报告 PDF |
| **火山方舟 / 阿里云百炼 / MiniMax / Google Gemini / OpenAI** | 封面、正文插图与图库生图 / 局部重绘 | 「设置 → 生图模型」按需切换提供方并填写 API Key |
| **ChatGPT 订阅通道** | 通过本机 OAuth 登录直接调用订阅额度生图 | 「设置 → 生图模型 → ChatGPT 订阅」（凭证仅存于本机） |
| **自定义生图接口（OpenAI 兼容）** | 接入任意兼容 `/images/generations` 的网关、中转站或本地服务 | 「设置 → 生图模型 → 自定义（OpenAI 兼容）」，支持分设封面/插图尺寸、附加 JSON 参数、拉取模型列表、按需开启 `/images/edits` 图生图，亦支持 `OPENAI_COMPAT_API_KEY` 与 `OPENAI_COMPAT_BASE_URL` |
| **Cloudinary / Cloudflare R2 图床** | 转存飞书图片、上传本地图片、图库「用到文章」回写正文 | 「设置 → 图片图床」配置 Cloudinary 或公网 R2 图床 |
| **公众号凭证（可多账号）** | 把排版正文或贴图直推公众号草稿箱 | 「设置 → 公众号凭证」可添加多个公众号账号并指定默认账号，排版与贴图推送时可切换目标账号 |
| **云端同步与快照（R2 私有桶 / Google Drive）** | 多设备文件级增量同步、整包快照备份与可选端到端加密密钥同步 | 「设置 → 工作区备份与恢复」，详见 [云端同步与备份配置指南](docs/cloud-sync-guide.md) |

**封面人物与服装**：开源版默认不带人物参考照。如需本人出镜，可在「设置 → 人物形象」上传正脸半身照（需先配置 Cloudinary）或填写公网 HTTPS 图片地址，服装支持沿用参考图、简约纯色上衣或自定义描述。

<br>

---

## 开发指南

### 常用命令

```bash
npm ci
npm run build             # 构建 DSH 客户端 dist/client.js
npm run watch             # 监听客户端变更并自动重建
npm run dev               # 启动独立本地预览（http://127.0.0.1:4173）
npm test                  # 运行自动化测试
npm run check:package     # 校验零运行时依赖契约与版本同步
npm pack                  # 构建并打包可安装的 tgz
```

### 目录结构

| 目录 | 职责 |
| --- | --- |
| `client/` · `dist/` | React 工作台界面、5 套界面皮肤 × 5 套配色与 DSH 构建产物 |
| `src/` | Host 接口、文章流水线、图库暗房、生图/模型适配、排期与 XLS 解析 |
| `bin/` | 独立 CLI 入口 `dsh-xiaoyue-write-flow` |
| `vendor/layout/` | 纯 JS 微信公众号排版引擎（零运行时依赖） |
| `skills/` | 随插件分发的内置写作、视觉与 CLI 技能 |
| `test/` | 核心逻辑、组件渲染与 Host 接口自动化测试 |

### 数据目录与技能覆盖

所有数据默认存放在 `~/.dsh/dsh-xiaoyue-write-flow/`（可通过 `DSH_HOME`、`XIAOYUE_WRITE_FLOW_DATA_DIR` 或 CLI `--data-dir` 指定路径）：

| 文件或目录 | 用途 |
| --- | --- |
| `index.json` | 稿件索引、当前焦点与全局排版偏好 |
| `articles/<id>/article.json` · `history.json` | 单篇稿件正文与独立改稿历史 |
| `prep.json` · `prep-assets/` | 备稿选题袋 / 商单袋、纸条与本地图片附件（支持 24 小时孤儿清理） |
| `images/` | 图库散页、暗房精修版本链、标注图层与 `images/index.json`（上限 2000 张） |
| `covers/` · `cover-styles/` | 封面印样档案与最多 30 套自定义封面风格 |
| `inline-images/` · `inline-styles/` | 正文插图资产（含最近 5 版历史）与最多 30 套自定义插图风格 |
| `insights.json` · `style-profile.json` | 复盘报表 / 实验记录与个人写作风格档案 |
| `image-studio/` | 画室任务目录（`jobs/<jobId>/job.json`、作品原图与改图历史）与官方资源包本机缓存（`pack-cache/`） |
| `settings.json` | 工作区配置、UI 皮肤偏好、画室资源目录（`studio.packDir`）与服务凭证（权限 `600`） |
| `skills/` | 用户自定义覆盖技能与复盘沉淀规则 |

**技能本地覆盖**：将同名文件放入数据目录的 `skills/` 下即可覆盖内置提示词，支持 [写作](skills/writer.md)、[标题](skills/headline.md)、[去 AI 味](skills/humanizer.md)、[朱雀流程](skills/zhuque.md)、[开头横幅](skills/banner.md)、[串推派生](skills/repurpose-thread.md)、[小红书派生](skills/repurpose-xhs.md)，以及 [封面技能](skills/xiaoyue-cover-banner/SKILL.md)、[正文插图技能](skills/xiaoyue-inline-diagram/SKILL.md) 与 [SVG 动画卡技能](skills/wechat-svg-cards/SKILL.md)。

### 安全边界与发版

Host 接口通过宿主鉴权，页面仅读取凭证配置状态，密钥仅由 Host 本机调用；模型返回的改稿指令全部经过白名单与段号校验。日常质检与标签发版由 GitHub Actions 自动执行，完整发版步骤见 [维护与发版指南](.github/RELEASING.md)。

<details>
<summary><strong>CLI 全部 14 个子命令速查（均支持 <code>--json</code>、<code>--help</code> 与标准输入 <code>-</code>）</strong></summary>

| 子命令 | 作用 | 常用示例 |
| --- | --- | --- |
| `prep` | 管理备稿纸条、选题袋/商单袋与外部 Markdown 原地成稿 | `dsh-xiaoyue-write-flow prep bag create "Cursor 实测" --sponsored --partner "Cursor" --date 2026-11-26 --json` |
| `check` | 零成本发布防踩坑体检（支持 `--bag` / `--article` 商单核对） | `dsh-xiaoyue-write-flow check article.md --bag <bagId> --json` |
| `layout` | 将 Markdown 排成公众号 HTML（支持横幅、配图框、视频卡、文末标识与关注卡） | `dsh-xiaoyue-write-flow layout article.md --style neo --theme forest --banner banner.json --follow-card --out preview.html --json` |
| `svg-card` | 渲染单张公众号 SMIL 动画 SVG 卡片 | `dsh-xiaoyue-write-flow svg-card svg-steps --title "写作流程" --line "收集素材" --line "起草改稿" --out card.html --json` |
| `detect` | 调用朱雀文本检测并定位标红段落 | `dsh-xiaoyue-write-flow detect article.md --json` |
| `cover` | 生成 2.35:1 封面（支持 `--prompt-only` / `--prompt-file` 免生图模型 Key 闭环） | `dsh-xiaoyue-write-flow cover article.md --style felt --out cover.png --json` |
| `draft` | 校验公众号凭证或直接推送排版稿件到草稿箱（`verify` / `push`，支持 `--account` 选账号） | `dsh-xiaoyue-write-flow draft push article.md --account <账号id> --style neo --theme forest --cover cover.png --json` |
| `derive` | 一稿多发与公众号贴图直推（`markdown` / `thread` / `xhs`，其中 `xhs` 含 `options` / `apply` / `render` / `push` / `history` / `use`，10 套具名风格、2× PNG 导出与增量原地更新） | `dsh-xiaoyue-write-flow derive xhs push <articleId> --json` |
| `studio` | 画室图片工坊（`options` / `catalog` / `sync-pack` / `single` / `plan` / `series` / `comic` / `list` / `show` / `retry` / `continue` / `cancel` / `apply` / `edit` / `stitch`，最多 12 张，作品回写封面/插图/图库） | `dsh-xiaoyue-write-flow studio series --topic "城市夜晚" --count 6 --layout-mode ai --json` |
| `style` | 管理个人写作风格（`status` / `presets` / `list` / `switch` / `analyze` / `preview` / `apply` / `restore`，含 6 套内置预设口吻一键切换） | `dsh-xiaoyue-write-flow style presets --json` |
| `articles` | 管理共享稿件库（`list` / `get` / `import`） | `cat article.md \| dsh-xiaoyue-write-flow articles import - --json` |
| `insights` | 导入公众号后台 XLS 并汇总复盘指标 | `dsh-xiaoyue-write-flow insights summary --range 30 --json` |
| `settings` | 查看或更新工作区配置（作者 / 标语 / 默认排版 / 体检词 / 服务凭证） | `dsh-xiaoyue-write-flow settings set --author "你的名字" --slogan "一句话标语" --json` |
| `skills` | 查看当前生效的技能文件路径（个人覆盖或内置） | `dsh-xiaoyue-write-flow skills --json` |

```bash
# 备稿 → 外部写作 → 原地成稿 → 预检推草稿箱 完整示例
dsh-xiaoyue-write-flow prep list --json
dsh-xiaoyue-write-flow prep note "开头直接拿真实翻车录屏切入" --bag <bagId> --image shot.png --json
dsh-xiaoyue-write-flow prep bag export <bagId> --out brief.md --json
dsh-xiaoyue-write-flow prep bag promote <bagId> --markdown final.md --operation-id <id> --json
dsh-xiaoyue-write-flow draft push final.md --article <articleId> --dry-run --json
```

</details>

<br>

---

## 作者与交流

我是**小钥**，平时在公众号和小红书分享 AI 工程实践与内容工具。这个「小钥写作工作流」最初就是为我自己每天写稿做的——备稿灵感散落、改稿来回搬运、生图精修与小红书一稿多发太耗时间，踩过的坑都一点点做进了这套工作台里。

用得顺手或不顺手，欢迎提 [Issue](https://github.com/DuebassLei/dsh-xiaoyue-write-flow/issues) 或 PR，也欢迎加微信交流玩法与需求（备注「**小钥写作工作流**」）、关注公众号「**小钥AI**」；如果这套工具确实帮你省下了时间，也欢迎通过 [赞赏页](SPONSOR.md) 请作者喝杯咖啡：

<div align="center">
<table>
<tr>
<td align="center" width="220">
  <img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/wechat-author.jpg" width="172" alt="作者微信：小钥"><br>
  <sub><b>小钥</b> · 加好友请备注「小钥写作工作流」</sub>
</td>
<td align="center" width="220">
  <img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/wechat-sponsor.jpg" width="172" alt="微信赞赏码：小钥"><br>
  <sub><b>请作者喝杯咖啡</b> · <a href="SPONSOR.md">自愿赞赏支持</a></sub>
</td>
<td align="center" width="220">
  <img src="https://raw.githubusercontent.com/DuebassLei/dsh-xiaoyue-write-flow/main/docs/assets/wechat-official.jpg" width="172" alt="公众号二维码：小钥AI"><br>
  <sub><b>小钥AI</b> · 微信扫一扫关注公众号</sub>
</td>
</tr>
</table>
</div>

<br>

---

## 许可证与致谢

本项目采用 [MIT 许可证](LICENSE) 开源。感谢 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 提供插件宿主能力，排版引擎源自 [DuebassLei/xiaoyue-write-flow](https://github.com/DuebassLei/xiaoyue-write-flow)（MIT）。

<p align="center">
  <br>
  <sub>备稿、成稿、生图、排版、发布、复盘——都在这里 · MIT</sub>
</p>
# 排版配色：自定义主色 设计

日期：2026-12-03 · 分支：feat/layout-redesign（排版预览重设计之后）

## 1. 为什么

排版只有 15 套固定配色。作者想让文章和自己公众号的品牌色一致，现在只能挑一个「差不多」的。目标：用户只选一个主色，其余浅底、色块、线条、荧光笔由系统按现有 15 套的规律推出来，效果和内置配色一样稳。

## 2. 目标 / 非目标 / 反目标

- 目标：排版预览右栏「配色」里多一个「自定义」，选一个主色，正文、横幅、一稿多发卡片、SVG 卡片都跟着换。
- 目标：对比度不够时自动加深，并告诉用户。
- 非目标：「暗夜」风格下自定义主色的对比度调整；用户逐个改 soft / tint / line / mark；保存多套自定义配色；在设置页把自定义设成全局默认；CLI 的 `--theme` 支持自定义（CLI 不变）。
- 反目标：自定义色让正文看不清（白底上主色对比度低于 3:1）；没用自定义时排版输出有任何一个字节变化。

## 3. 做法

考虑过三种：

| 做法 | 说明 | 取舍 |
|---|---|---|
| A. 服务端派生一套 `custom` 配色，和内置配色走同一条路 | 引擎收到主色就临时加一个 `custom` 条目，正文占位色替换、横幅按配色出图、`D.palette` 全部复用 | 改动集中，横幅能跟着换色；换主色要重排一次（iframe 重载） |
| B. 只在页面里换正文颜色 | 页面脚本把 TOK 换成自定义色 | 不用重载，但横幅是服务端按配色画好的，不会变色；一稿多发、SVG 卡片也拿不到 |
| C. 让用户填完整五个色 | 不推导 | 门槛高，容易配出难看的组合 |

选 A。

## 4. 推导规则

纯函数 `deriveCustomTheme(hex)`，放 `src/custom-theme.js`，服务端、引擎、前端共用（引擎已经从 `../../src/` 引模块，前端也已从 `../src/` 引模块）。

另导出 `normalizeHex(s)`：只收 6 位十六进制（不收 3 位简写），可带可不带 `#`、大小写不限，返回大写带 `#` 的 `#RRGGBB`，不合法返回 `null`。所有存储、比较、`bodyKey` 都只用规范化后的值。

输入：规范化后的 `#RRGGBB`。输出：`{ main, soft, tint, line, mark, darkened }`，全是大写 `#RRGGBB`。

1. 主色对白色的对比度（WCAG 相对亮度公式）低于 3:1 时（WCAG 大字和图形标准；主色只用在标题、编号、线条、强调上，正文文字是深灰。内置配色最浅的品牌橙是 3.91:1，不会被加深），在 HSL 里保持色相和饱和度，逐步降低亮度，直到达到阈值；`darkened = true`。否则原样，`darkened = false`。
2. 用（可能加深后的）主色和白色按比例混合：`soft` = 主色 5%，`tint` = 主色 15%，`line` = 主色 43%。每个通道四舍五入取整。比例取自 15 套内置配色的中位数（实测 soft 0.035–0.063、tint 0.111–0.201、line 0.311–0.535；navy、forest 的 line 是金色，不参与）。
3. `mark`（荧光笔）：主色色相在 30°–75°（含边界，偏黄、橙黄）且饱和度不低于 10% 时用浅蓝 `#CEE9FD`（和琥珀一致，琥珀色相约 35°），否则用暖黄 `#FCE7A6`（和品牌橙一致）。
4. 非法输入抛错；调用方在信任边界先用 `normalizeHex` 校验。

测试要钉住：
- 中间调内置主色（blue、teal、rose、amber、morandi、mist、matcha）推出的 soft / tint / line 与内置值每通道差不超过 10。
- `#FFD400` 被加深、`darkened` 为真、mark 为浅蓝，加深后对白色对比度不低于阈值。
- 15 套内置主色全部不加深；`#2952B6` 的 mark 为暖黄。
- `normalizeHex('c9643e') === '#C9643E'`，`normalizeHex('#C9643')`、`normalizeHex('red')` 为 `null`。

## 5. 存储与接口

- 文章的 `layoutPreferences` 扩成 `{ style, theme, color? }`。`color` 是用户最近一次应用的自定义主色，和 `theme` 独立保存：切回内置配色时保留，再点「自定义」直接用它。`theme === 'custom'` 时必须有合法 `color`。
- `state.lastLayoutPreferences` 同样带 `color`，新文章继承。
- `POST layout/preferences`：
  - 校验顺序：先 `style`、`theme`（`theme` 允许 `'custom'`），失败沿用现有 400「请选择有效的正文风格和配色。」；再 `color`。
  - `color` 可选，给了就用 `normalizeHex`，不合法返回 400「请选择有效的自定义颜色。」。合法就存（不管 `theme` 是不是 `custom`）。
  - `theme === 'custom'` 而请求和已存的都没有合法 `color`，返回同一个 400。
  - 没给 `color` 时保留已存的。
  - 存的是用户选的原色（规范化后），不是加深后的色：加深每次推导，规则改了也能跟上。
- `resolveLayoutPreferences(settings, article)`：返回 `{ style, theme, color }`。`theme === 'custom'` 只在有合法 `color` 时算数，否则回落到设置里的配色再到 `orange`；`color` 是文章存的规范化原色或 `null`。
- 新增 `themeColors(prefs)`（放 `src/layout.js`）：`custom` 返回 `deriveCustomTheme(color)` 的五色，其他返回内置五色。所有要五色的地方都走它，不再直接 `THEME_COLORS[theme]`。
- 设置页（`src/settings.js`）的全局默认配色不接受 `custom`，不变。
- 文章视图里的 `xhsPalette` 用 `themeColors`（`main` 是加深后的值，和正文一致）；`effectiveLayoutPreferences` 带 `color`。一稿多发和稿面块预览自动跟上。
- SVG 卡片：`src/svg-cards.js` 把 `color` 传下去；`src/layout.js` 的 `renderSvgCard` 入口放行 `custom`（有 `color` 时）；引擎 `renderSvgCard(kind, title, lines, { style, theme, customColor })` 在 `custom` 时用推导五色；`client/svg-cards.jsx` 的缓存 key 和 `previewKey` 都加上 `color`。
- `renderWechatHtml` 等其他按 `THEMES.includes` 过滤配色的入口：有 `color` 时同样放行 `custom` 并透传 `customColor`。实现者 grep `THEMES.includes` 逐个处理，不漏。
- 复盘（`src/insights.js`）：所有自定义色合成一组 `custom`，名称显示「自定义」，不按色值拆（色值太散，拆了没有对比意义）。
- CLI 不变：`--theme` 仍只收 15 个 id，CLI 也不读文章存的配色（现状如此，`resolveLayoutPreferences(settings)` 不传文章），所以 CLI 永远不会碰到 `custom`。

## 6. 引擎

- 导出的 `THEMES` 常量不许改。每次渲染建局部配色表：`const themes = customColor ? { ...THEMES, custom: { name: '自定义', ...deriveCustomTheme(customColor) } } : THEMES`，函数里原来读 `THEMES` 的地方（约 1731、1747、1767、1768、1793、1794、1802）改读局部表。
- `renderPage(source, { ..., customColor })`：给了 `customColor` 时 `D.palette`、`D.names`、横幅按配色出图（`perTheme`）都包含 `custom`。`theme === 'custom'` 但没给 `customColor` 时按非法配色回落品牌橙并提示（现有行为）。
- 同一文件里其他按配色渲染的函数（`renderSvgCard` 约 1814、约 1827 起的那个函数）同样接 `customColor`、同样用局部表。
- 页面脚本 `PAGE` 字符串不许改：页面现有逻辑已按 `D.palette` 的键工作（`info().palettes` 来自 `Object.keys(D.palette)`，`setStudioOptions` 按 `D.palette[saved.theme]` 切换），`custom` 作为普通键就能用。
- 没给 `customColor` 时输出逐字节不变，golden 测试不改期望。
- `src/layout.js` 的 `renderLayout` 透传 `customColor`；宿主（`host.js` 约 1356）有 `color` 就传。

## 7. 界面（排版预览右栏「配色」）

- 色点网格改为 8 列 × 2 行：15 个内置配色 + 第 16 个「自定义」。色点缩到 26px、间距 8px（8×26+7×8=264px，放得进 300px 的右栏内容区和窄屏 600px 列），选中圈规则不变。
- 第 16 个色点由面板自己追加，不依赖页面：`info.palettes` 里有 `custom` 就用它的颜色；没有就画「+」样式圆（细线描边、不填色）。选中判断：`info.theme === 'custom'`。
- 「自定义」色点填的颜色、「配色」标题旁显示的值，都是加深后的 `main`（和正文实际用的一致）。
- 改色面板：不用浮层，在色点网格下方就地展开（`aria-expanded` 挂在触发它的按钮上），不会被右栏滚动区裁切，也不用避让视口。内容：
  - 原生 `<input type="color">` 加一个 hex 文本框（失焦或回车生效，走 `normalizeHex`）。
  - 一排五个小色块，实时显示 `deriveCustomTheme` 推导出的 main / soft / tint / line / mark。
  - `darkened` 为真时一行提示（`--ink2`，不用警告色）：「这个颜色在白底上太浅，已自动加深到 #XXXXXX，正文才看得清。」
  - 「应用」主按钮、「取消」文字按钮。Esc 等同取消。
  - 初始值：已有 `color` 就用它，否则用当前配色的主色。
- 何时展开：
  - 没设过 `color` 时，单击「自定义」色点展开面板；`theme` 不变，直到点「应用」。
  - 设过 `color` 且未选中时，单击色点 = 切到自定义（和内置配色一样走 `onSelect(style, 'custom')`，页面内切换，不重排）。
  - 已选中时再单击色点，或点「配色」标题右侧的文字按钮「改色」，展开面板。
- 「应用」：
  - 颜色（规范化后）和已存 `color` 相同：等同 `onSelect(style, 'custom')`，收起面板。
  - 颜色不同：不经过页面桥（页面里还没有新色），直接 `act('layout/preferences', { id, style, theme: 'custom', color })`，收起面板，进入重载状态（按钮禁用直到就绪）。`bodyKey` 变化触发 iframe 重载；新页面的 `setStudioOptions` 按已存的 `theme: 'custom'` 切过去（新页面 `D.palette` 里已有 `custom`）。乐观态 `picked` 在这条路径上设为 `{ style, theme: 'custom' }`，失败时清掉。
- 选回任何内置配色：和现在一样页面内切换，不重排，`color` 保留。
- 「配色」标题右侧：选中自定义时显示「自定义 · #XXXXXX」再跟「改色」；其他配色照旧只显示名字。
- 触发重排：`client/state.js` 的 `bodyKey` 加入 `layoutPreferences?.color ?? ''`，只有自定义色变化才重载。

## 8. 边界与失败

- hex 文本框输入非法：框下 `--bad` 文字「请输入 6 位十六进制颜色，例如 #C9643E」，「应用」禁用。
- 服务端 400：toast 显示服务端文字，面板不收起。
- 重排失败：沿用现有排版失败状态。
- 深色主题（小钥写作工作流）：改色面板用现有面板 token；色块是颜色本身，不随主题变。
- 正文的「暗夜」风格：加深后的主色在深色底上可能偏暗。内置的墨黑、藏青金也有同样情况，本次不处理（非目标）。

## 9. 验收

- `npm test` 全绿，golden 期望不变。
- 新增测试：§4 列出的推导和 `normalizeHex` 用例；`themeColors` 对 custom 和内置；`layout/preferences` 接受合法 custom、拒绝非法 color；`resolveLayoutPreferences` 对缺 color 的 custom 回落；引擎给 `customColor` 时 `D.palette.custom` 存在且横幅有 `custom` 键、不给时与 golden 一致。
- 浏览器（4181）：选 `#FFD400` 看到加深提示，正文、横幅、一稿多发卡片都换色；切回品牌橙不重载、再点自定义不重载；刷新后自定义色仍在；SVG 卡片预览换色（缓存不命中旧图）；1024、375 宽色点一行 8 个不换行。

## 10. 留给实现者

- 加深的步长和 HSL/RGB 换算的具体写法。
- 改色面板的具体间距，跟随右栏现有 token。
- 「+」样式圆的具体画法（CSS 即可）。

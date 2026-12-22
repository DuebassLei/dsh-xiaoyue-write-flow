import { normalizeXhsTweaks } from './derive-shared.js'
import { isPersonalXhsTemplateId } from './xhs-template-shared.js'

// 基于实测高水准样例提炼的小红书内置视觉 Design Kit：
// 将强模型的高级排版原语沉淀为内置 CSS 类（定义在 client/xhs-card-html.js）+ 精简结构范例 + 专属纸面与主色默认参数，
// 让 10 套预设风格在骨架、肌理、边框语言与纸张色温上彻底拉开辨识度，同时保留一键切换全局配色主题的能力。

export const XHS_STYLE_KITS = [
  {
    id: 'alpine',
    name: '瑞士山岳海报',
    pattern: /瑞士山岳|山岳铁路|alpine railway/i,
    defaultTweaks: {
      preset: 'tech',
      surface: '#F4EEDF',
      cardBg: '#FCF9F2',
      accent: '#D94826',
      radius: 6,
      font: 'noto',
    },
    guidance: [
      '以输入 alpineReference 中对应 kind 的 HTML、SVG 与 CSS 为构图基准。沿用雪峰、路线、车厢和版心比例，使用当前页原文替换文案槽。条目按内容增减，图片槽仅使用本篇真实图片，无图时收起图框。',
      '【严格结构契约】每一页根元素都必须保留 ap-layout 类，且必须原样保留 alpineReference 中对应 kind 的类名前缀（cover 用 p1-*、list 用 p2-*、steps 用 p3-*、metrics 用 p4-*、quote 用 p5-*、grid 用 p6-*、end 用 p7-*、compare 用 p8-*），严禁按当前页码改名。全部参考样式已内置，默认不输出 <xhs-page-style>（留空即可），把输出预算留给完整的 <xhs-card>，避免截断。无原图用 noImage 对应布局。',
      '【主题联动配色】天空用 var(--alpine-sky)、雪峰用 var(--alpine-blue)、远山用 var(--alpine-far)、缆车线与站点圆点用 var(--alpine-rail) / var(--cable-red)，严禁硬编码十六进制色值或背景色，确保用户在右侧切换配色主题时全套即时联动。补充布局可用 .alpine-landscape 在正常文档流中绘制山脊。',
      '【封面与对比度红线】封面（cover）严禁插入文章截图或悬浮图框，保持纯山岳缆车海报构图；米白天空区文字必须用深墨色或朱红色（严禁白字落浅底），深蓝山体区文字必须用纯白 #FFFFFF（严禁深字落深山）；跨山脊边界的标签必须带不透明浅底胶囊；尾页所有正文与页脚 CTA 必须排在底部山脉上方的天空区，不压进深色山体。',
      '封面与尾页使用宽幅山景。总览按文章实际章节布置站点。案例页优先放大原文截图，仅在步骤下方呼应路线。数据页突出一个真实数字，山体缩到角落。',
      '封面沿用参考 SVG 的远近山脊、雪面切角和朱红双索缆车。短标题可仅用一行 .t2，长标题按语义分成 .t1 与 .t2，英文产品名、版本号与数字单位保持完整。两行标题在天空区内排完，副题和底部看点不重复。',
      '容量：封面标题两行分别最多10、8字；眉标8字一行、图注24字两行。列表3–4站，每站名6字、说明18字两行；步骤3步，每步标题6字、说明24字两行；对照每栏标题8字、描述32字三行；主指标前后值各最多6个字符，公用单位最多4个字符，较长数字按原文精度换算或另起行，预留右侧山体；下方数据最多3行，每项说明20字；引语32字三行；矩阵最多4格，每格标题8字、说明24字；尾页优先3–4条，最多5条，每条尽量控制在20字以内。长稿先提炼。封面山体占50%–65%，内页15%–30%，数据页仅角落。',
      '引语页突出原句；尾页 .p7-list 直接放入 .p7-main，保留内置 38px 正文及弹性行高，禁止额外占位、固定清单高度、缩小正文或在清单和页脚之间添加空白。正文、图注与页脚独立于山体，留足底边。',
      '【纵向满度控制】内容页（list / metrics / steps / compare）严禁下半张出现超过 25% 的大块纯色空洞：条目说明要写足 1–2 行实测细节（不要只写三四个字的短语），若截图偏扁或条目仅 3–4 条，应适当拉大行距、补充底部实测批注条或让主区垂直居中舒展，确保画面上下均衡。',
    ].join('\n'),
  },
  {
    id: 'newyorker',
    name: '复古科技报纸 / 纽约客专栏',
    pattern: /纽约客|new\s*yorker|复古.*报纸|苹果印刷|报纸分栏/i,
    defaultTweaks: {
      preset: 'editorial',
      surface: '#F5F0E6',
      cardBg: '#FAF7F0',
      accent: '#9E2A2B',
      radius: 2,
      font: 'serif',
    },
    guidance: [
      '# 内置风格原语包（复古科技报纸 / 纽约客专栏，优先复用以减少 CSS 体积）',
      '- 可直接使用的内置类：.ny-masthead（顶部粗+细双线报头，放 3 段等宽刊期元信息）、.ny-kicker（暗红强调眉标）、.ny-serif-title（高反差衬线大标题）、.ny-pullquote（上下细线或底边粗线拉出引言）、.ny-dropcap（首字下沉，用于正文首段首字）、.ny-cols（竖线分割报纸双栏，子列用 .ny-col）、.ny-fig（细黑框报刊插图 + .ny-fig-cap 等宽 FIG 图注）、.ny-ledger（极简横向油墨比例条）、.ny-endmark（杂志结语方块 ■）。',
      '- 媒介骨架铁律：每一页都要像一版真正的印刷大报局部——必须有 .ny-masthead 双线报头、竖线分栏（.ny-cols）或首字下沉（.ny-dropcap）叙事段落，数据用 .ny-ledger 横向油墨条；禁止排成现代互联网 App 的 01/02/03/04 等距条列清单，禁止圆角卡片与红黄绿假窗口框。',
      '- 双线 .ny-masthead 仅放栏目、b 包裹的 THE DISPATCH、真实页码。正文 .cd-main.spread-main.ny-press，封面加 is-opening，长标题或图文较多加 is-dense。h1.ny-serif-title.spread-title 下接 .ny-deck 导语，文末 .ny-pullquote 抽出一句结论。禁用虚构刊期、日期。',
      '- 短对照和封面用 .ny-cols 下接两篇 .ny-col，每篇 strong 短标题和 p 正文。只在首段用一次 .ny-dropcap。单条超过 46 字改 .ny-stories 通栏，图片单独占 .ny-fig.spread-image。数据用 .ny-figures 逐行排原值和单位，不画无依据的比例。',
      '- 防溢出红线：单页正文总字数克制精炼，预留底部 ≥ 64px 安全区，严禁底部文字与 .cd-footer 重叠。',
      '- 对比页用 .ny-cols，按原顺序保留全部 2–6 项。每项不超过 26 字可并排，有长项则整组通栏，奇数末项独占一行。每项用 .ny-col，长文改用 .ny-stories。不得补造缺失的对照数据。',
    ].join('\n'),
  },
  {
    id: 'swiss',
    name: '瑞士大字报 + 荧光笔批注',
    pattern: /瑞士.*荧光笔|瑞士海报|大字报|荧光笔批注/i,
    defaultTweaks: {
      preset: 'bold',
      surface: '#FAFAFA',
      cardBg: '#FFFFFF',
      accent: '#E03131',
      radius: 0,
      font: 'noto',
    },
    guidance: [
      '# 内置风格原语包（瑞士大字报 + 荧光笔批注，优先复用以减少 CSS 体积）',
      '- 页眉 .cd-header.print-head.sw-head.sw-proof 左侧短栏目，右侧 .sw-folio 自带红笔圈注，不再叠加手绘元素。正文用 .cd-main.spread-main.print-sheet.sw-poster。封面或引语页追加 is-opening，长标题、带图多条目页追加 is-dense。真实图片独占 .spread-image，页脚 .cd-footer.print-foot 放署名与总页数，页码只在上方出现一次。',
      '- 把原文最有力的一句放大。若有不超过 7 字的关键数值或短结论，用 .sw-anchor 内嵌 .hl-mark，后接 h1.spread-title；否则仅用 h1.spread-title，选一个短语划明黄荧光笔。禁止把页码当主视觉、虚构数字或整段涂黄。标题下用 hr.sw-heavy-rule。',
      '- 开放网格 .spread-rows.sw-grid 下每项 .spread-row.print-entry.sw-cell，strong 短题、span 正文。对比、矩阵与数据页给网格追加 spread-pairs，短数值用 .spread-value，结语用 .spread-note.sw-note。保留强烈黑白反差和直角，不加卡片。',
      '- 防溢出红线：保持鲜明留白与字号极差，底部预留 ≥ 64px 安全区，严禁正文压住页脚。',
    ].join('\n'),
  },
  {
    id: 'monocle',
    name: 'Monocle 日系深度杂志',
    pattern: /monocle|知日|日系.*杂志|暖纸留白/i,
    defaultTweaks: {
      preset: 'editorial',
      surface: '#FAF6EE',
      cardBg: '#FFFFFF',
      accent: '#8C5A2B',
      radius: 4,
      font: 'serif',
    },
    guidance: [
      '# 内置风格原语包（Monocle 日系深度杂志，优先复用以减少 CSS 体积）',
      '- 页眉 .cd-header.print-head.mo-issue-bar。正文用 .cd-main.spread-main.print-sheet.mo-journal。封面或引语页追加 is-opening，长标题、带图多条目页追加 is-dense。真实图片独占 .spread-image，页脚 .cd-footer.print-foot 放署名与总页数，页码只在上方出现一次。',
      '- 暖纸、宋体题、无衬线正文。标题区 .mo-title-block 左侧 div 放 h1.spread-title 与 .spread-lead，右侧 .mo-giant-num 淡色页码独占一列，不压标题。下方 .mo-body-with-rail 左侧 .mo-rail 竖排眉批限 8 字，右侧 .mo-column 放图文，空图位收起。禁止黑底、假窗口、装饰性引号。',
      '- 右栏用 .spread-rows，每项 .spread-row.print-entry.mo-hairline-item，strong 短题与 span 正文。标题超过 8 字追加 mo-stacked 上下排。仅对比和矩阵且每项不超过 38 字时给容器追加 spread-pairs，格内标题与正文上下排。数据页每条独占一行。尾页改用 .spread-rows.mo-letter-end 排成书信，.spread-note 落款与右栏对齐。',
      '- 防溢出红线：单页留白充裕，底部预留 ≥ 64px 安全区，严禁文字贴边或重叠页脚。',
    ].join('\n'),
  },
  {
    id: 'manual',
    name: '工业工具说明书',
    pattern: /工业.*说明书|工具说明书|规格参数栏/i,
    defaultTweaks: {
      preset: 'tech',
      surface: '#F1F0EB',
      cardBg: '#FFFFFF',
      accent: '#EA580C',
      radius: 4,
      font: 'noto',
    },
    guidance: [
      '# 内置风格原语包（工业工具说明书，Braun / Teenage Engineering 硬件手册质感）',
      '- 页眉 .cd-header.print-head.ind-head 内放 .ind-tag 铭牌和栏目，自带安全橙斜纹。正文用 .cd-main.spread-main.print-sheet.ind-manual。封面或引语页追加 is-opening，长标题、带图多条目页追加 is-dense。真实图片独占 .spread-image，页脚 .cd-footer.print-foot 放署名与总页数，页码只在上方出现一次。',
      '- 标题区 .ind-title-block 左侧 .ind-giant-num 工序号，右侧 div 放 h1.spread-title 与 .spread-lead。冷灰纸、直角、实线、无衬线字。仅在原文明确提供输入、处理、输出时使用 .ind-io-bar，避免虚构参数与假状态，禁用终端窗口。',
      '- 封闭规格表 .spread-rows.ind-frame，每项 .spread-row.print-entry.ind-spec-row 下用 strong 参数名和 span 参数值。对比、矩阵和数据页给表格追加 spread-pairs，短数值用 .spread-value。底部 .spread-note.ind-tear-note 用虚线和橙方块标注原文注意事项。',
      '- 防溢出红线：参数行精炼紧凑，正文 ≥ 22px，底部预留 ≥ 64px 安全区，严禁内容溢出页脚。',
    ].join('\n'),
  },
  {
    id: 'notebook',
    name: '红笔手账备课本',
    pattern: /手账|备课本|红笔.*批注|笔记线条质感/i,
    defaultTweaks: {
      preset: 'editorial',
      surface: '#FCF9F0',
      cardBg: '#FFFDF8',
      accent: '#C83E31',
      radius: 10,
      font: 'noto',
    },
    guidance: [
      '# 内置风格原语包（红笔手账备课本，Kokuyo 康奈尔活页备课本 × 和纸胶带 × 红笔重点批注）',
      '- 【整页活页骨架契约】每一页最外层只放一个 `<div class="nb-paper">...</div>`（已内置左侧活页装订圆孔、米黄柔和横线底纹与三层叠纸厚度阴影，会自动撑满整张卡片，严禁在 .nb-paper 外面再包多余内边距框！），内部标准三段为：`<div class="cd-header">`（放 `.nb-head-row` 双线科目页眉 + 可选 `.nb-washi` 和纸胶带分类贴）+ `<div class="cd-main">`（主体笔记）+ `<div class="cd-footer">`（页码与小记）。',
      '- 可直接组合的协调原语：.nb-head-row（双线科目/页码顶栏）、.nb-washi（半透明虚线切口和纸胶带分类条）、.nb-photo（顶部带胶带贴条的实拍相片框，内部放 `<img>` 与 `.nb-photo-cap` 图注，严禁用红黄绿 Mac 窗口框）、.nb-cornell（0.36fr:0.64fr 康奈尔左右双栏：左栏放提问/线索词、右栏放详细拆解）、.nb-summary-box（底部 5mm 方格坐标纸「📌 课后批注 / 实测小结」框）、.nb-sticky（柔和奶黄便利贴，可配 `.is-blush` 浅珊瑚粉、`.is-sage` 浅豆绿避免同色单调）、.nb-index-grid + .nb-index-card（顶部四色分类边条的 2×2 索引卡网格）、.nb-check-item（虚线底边备课勾选单）、.nb-tear-cta（尾页底部虚线撕纸行动条）、.nb-red-circle（手绘红圈重点词）、.nb-highlight（荧光黄涂抹短词）。',
      '- .nb-head-row 仅写栏目和真实页码各一次。正文 .cd-main.nb-notes；封面标题 76–86px、正文 30–34px。每页只选一个核心短语做 .nb-highlight 或红笔圈注；纸胶带、印章、便签择一，留出干净的书写区。无依据时省略标签和总结。',
      '- 【各页型满度与防空洞铁律（严禁下半页出现大片空横线！）】：',
      '  1. 封面（cover）：`.nb-head-row` + 大标题（仅圈 1 个核心痛点词 `.nb-red-circle`）+ `.nb-photo` 胶带贴图（若无原图则放 `.nb-cornell` 核心看点）+ 底部 `.nb-summary-box` 提炼 2–3 条备课导读，撑满整页；',
      '  2. 金句 / 痛点页（quote）：绝不能只写两行大字留出半页空白！必须采用「三层康奈尔读书笔记」——上半大号摘抄原句（配 `.nb-highlight` 荧光划重点），中部接 `.nb-cornell` 左右双栏拆解「为什么卡住 vs 实际上怎么破」，底部压一块 `.nb-summary-box` 方格纸课后顿悟；',
      '  3. 数据 / 对比页（metrics / compare）：上方用醒目对比数字或 `.nb-cornell` 前后对照，中部展开 3–4 条完整实测细节（每条写满 1–2 行），底部配 `.nb-summary-box` 或 `.nb-sticky`（可混用 `.is-sage` / `.is-blush`）收口；',
      '  4. 矩阵与清单页（grid / list）：矩阵页优先用 `.nb-index-grid > .nb-index-card` 四色索引卡，清单页用 `.nb-check-item` 勾选行 + 底部方格小结；严禁连续两页都画 2×2 黄色方块；',
      '  5. 尾页（end）：上方总结标题 + 中部 3–4 条完整 `.nb-check-item` 今晚行动清单 + 底部 `.nb-tear-cta` 虚线撕纸互动条收尾。',
      '- 【视觉协调红线】：红笔色与 `.nb-stamp` 印章要克制点睛——全套最多只在封面或尾页盖 1–2 次 `.nb-stamp`，严禁每页右上角都贴同一个倾斜红印章！正文以温润深炭墨色为主，每页红笔圈注/荧光高亮不超过 2 处，确保整本手账清爽耐看。',
      '- 对比页用 .nb-duo，按原顺序保留全部 2–6 项。每项不超过 26 字可并排，有长项则整组通栏，奇数末项独占一行。每项用 .duo-item，短题 strong、说明 p，短文双栏时给容器追加 duo-pairs。不得补造缺失的对照数据。',
    ].join('\n'),
  },
  {
    id: 'tech',
    name: '工程实测报告',
    pattern: /工程实测报告|终端日志.*实测|指标仪表盘.*代码终端窗/i,
    defaultTweaks: {
      preset: 'tech',
      surface: '#F3F6FB',
      cardBg: '#FFFFFF',
      accent: '#2563EB',
      radius: 14,
      font: 'noto',
    },
    guidance: [
      '# 内置风格原语包（工程实测报告，硬核 Lab Benchmark + CLI 终端 + Bento 仪表盘）',
      '- 可直接使用的内置类：.tc-term（深色 #0F172A 代码/日志终端窗，含 .tc-term-bar 顶栏与等宽命令输出行）、.tc-kpi-grid（紧凑 Bento 指标网格）、.tc-kpi-card（带细边框与顶栏微标的实测数据卡）、.tc-meter + .tc-meter-fill（横向耗时/积分实测对比条）、.tc-diff-table（结构化 BEFORE vs AFTER 对照表）、.tc-chip（等宽状态胶囊）。',
      '- 页眉 .cd-header.spread-head.tc-head 放短栏目和页码，正文 .cd-main.spread-main.tc-report，页脚 .cd-footer.spread-foot。封面正文再加 is-opening，用 .spread-title 黑体大标题与 .spread-lead 蓝色结论。下半页 .tc-term.spread-rows 用 .tc-term-bar 刻度栏，下接 2–3 条 .spread-row，每条 strong 短标签、span 原文记录。不要仿窗口按钮或虚构日志。',
      '- 步骤页以输入和输出为主，截图独立放 .spread-image。对照与数据页用 .spread-rows.spread-pairs 双栏，突出原始数值和单位。仅同单位、同基准的非负数值可用等比例条形图，缺数据时只排文字。有图且条目多时正文加 is-dense。',
      '- 防溢出红线：终端日志控制在 3–5 行精炼关键句，底部预留 ≥ 64px 安全区，严禁溢出画布。',
    ].join('\n'),
  },
  {
    id: 'editorial',
    name: '编辑部杂志画报',
    pattern: /杂志画报风|编辑部杂志画报/i,
    defaultTweaks: {
      preset: 'editorial',
      surface: '#FAF7F2',
      cardBg: '#FFFFFF',
      accent: '#C85A32',
      radius: 12,
      font: 'serif',
    },
    guidance: [
      '# 内置风格原语包（编辑部杂志画报，Kinfolk / 人物画册级视觉叙事）',
      '- 可直接使用的内置类：.ed-kicker（带短横线点缀的画报眉标）、.ed-serif-hero（大号高反差衬线主标题）、.ed-asym（0.34fr:0.66fr 非对称画册双栏，左栏放导语/小字注解、右栏放正文或画幅）、.ed-dropquote（上下双线围合的画册级大号金句跨页块）、.ed-fig + .ed-fig-cap（干净无顶栏的画册图版与底部斜体/小字展签图注）。',
      '- 页眉 .cd-header.spread-head 放 .ed-kicker 和小页码，正文 .cd-main.spread-main.ed-feature，页脚 .cd-footer.spread-foot。封面、引语页正文加 is-opening，.spread-title.ed-serif-hero 自带陶红大引号，标题分两三行，不叠加水印和引号。用 .spread-lead 排一句副题。',
      '- 内页 .spread-rows 下每条 .spread-row.ed-asym，左侧 strong 短题，右侧 span 正文。收尾 .spread-note 与右栏对齐。真实图片独占 .ed-fig.spread-image，图下可配 .ed-fig-cap，不加窗口顶栏。有图且条目多时正文加 is-dense。',
      '- 防溢出红线：克制每页字数，宁少勿挤，底部预留 ≥ 64px 安全区。',
    ].join('\n'),
  },
  {
    id: 'vinyl',
    name: '黑胶唱片 × 潮流 Zine',
    pattern: /黑胶|唱片|vinyl|潮流.*zine|拼贴/i,
    defaultTweaks: {
      preset: 'bold',
      surface: '#F6F2EC',
      cardBg: '#FFFFFF',
      accent: '#E11D48',
      radius: 6,
      font: 'noto',
      decor: 'none',
    },
    guidance: [
      '# 内置风格原语包（黑胶唱片 × 潮流 Zine，100% 全出血深黑唱片封套 + 尾页全出血黑白拼接）',
      '- 全出血根容器铁律（消灭外圈浅色白边与双层缩进）：第 1 页至倒数第 2 页最外层固定包裹 <div class="vn-sleeve">...</div>（已内置全出血深黑底 var(--xhs-dark)、白字与 58px 64px 50px 标准安全边距，严禁再在 pageCss 里给外层或子容器重复写 background: var(--xhs-dark) 或额外套 60px 外层 padding）；最后一页尾页最外层固定包裹 <div class="vn-finale">...</div>，内部用上半 <div class="vn-dark-top">...</div> + 下半 <div class="vn-finale-light">...</div> 实现 100% 贴边上下黑白拼接（半露黑胶 SVG 压在黑白交界线上，上方引言右侧预留间距避开黑胶圆盘不压字）。',
      '- 可直接使用的内置类：.vn-sleeve（全出血深黑唱片封套根容器）、.vn-finale + .vn-dark-top + .vn-finale-light（尾页全出血上下黑白拼接三件套）、.vn-wm（右上角 200px 巨型低透明 0.085 背景页码水印，请直接用 .vn-wm 勿自造无透明度的纯白大字）、.vn-sticker（微倾 -2.4° 高饱和撞色贴纸，如 SIDE A · TRACK 01 / INSERT · TAKE 1 / LOUDNESS DATA）、.vn-ribbon（微倾 -1.8° 全宽撞色斜切色带）、.vn-tape（微倾半透明虚线胶带）、.vn-sleeve-shot（宽幅唱片内页实测图框，横向撑满内容区展示架构图/软件截图，白底深字图注）、.vn-polaroid（通栏宽白边相框）、.vn-eq（5 柱音频均衡器，内放 5 个 <i>）、.vn-bar-row / .vn-bar-track / .vn-bar-fill（红/黑/浅粉三色「LOUDNESS DATA 响度能量条」）、.vn-spec-strip（底部深黑三栏 TRACK A / B / C 规格栏）、.vn-track（黑胶曲目单细线清单行）。',
      '- 封面铁律：在 .vn-sleeve 内，左侧放超大跨行粗体标题（≥ 84px）配微倾 .vn-sticker，右上角放半露在画布真边缘的大号内联 SVG 黑胶唱片（同心沟槽 + var(--xhs-accent) 中心圆标）与标题形成对角张力，绝不留大片空黑；底部配音频声波折线 SVG。',
      '- 配图宽幅主视觉铁律（消灭邮票小图）：凡携带 imageUrl 的内页，一律在 .vn-sleeve 内采用「上下堆叠宽幅构图」——使用 .vn-sleeve-shot 让实测截图/流程图横向撑满内容区（宽度占内容区 85%–100% / ≥ 880px，height: auto，max-height: 520px，object-fit: contain），把曲目行或精炼步骤排在图框下方；严禁排成「左文字 + 右侧 300px 窄栏挂小拍立得」的左右双栏邮票图！',
      '- 正文 .cd-main.vn-playlist，封面唱片用 .vn-record，避免与水印重叠。曲目 .vn-track 配 .vn-track-no，每行标题 34px、说明 29px，编号只出现一次。数据页每项用 .vn-reading，左 span 放指标名，右 strong 放原值与单位。禁止虚构百分比和固定比例条。结论 .vn-ribbon 独占一行。',
      '- 页码水印与防撞红线：右上角巨型水印（.vn-wm）必须严格填写当前真实页码 pageNumber（如第 4 页必写 04，严禁误写成章节号 TRACK 03 的 03）；底部斜切色带（.vn-ribbon）必须独占一行放在页脚上方，严禁塞进页脚栏与 SIDE A / 02 页码同行挤压重叠。',
      '- 对比页用 .vn-duo，按原顺序保留全部 2–6 项。每项不超过 26 字可并排，有长项则整组通栏，奇数末项独占一行。每项用 .duo-item，短题 strong、说明 p，短文双栏时给容器追加 duo-pairs。不得补造缺失的对照数据。',
    ].join('\n'),
  },
  {
    id: 'shanshui',
    name: '青绿山水 · 数字长卷',
    pattern: /青绿山水\s*[·・]\s*数字长卷|^青绿山水$|^shanshui$/i,
    defaultTweaks: { preset: 'emerald', surface: '', cardBg: '', accent: '', radius: 4, font: 'noto' },
    guidance: [
      '青绿山水 · 数字长卷。温白纸面、松烟宋体大标题、朱日、青绿远近三重山和一叶小舟。每页保留一段山水，沿江变换视角。使用 var(--xhs-accent) 叠色，朱日用 #C83E31。',
      '文字全部使用 HTML，与山水 SVG 分区。对比用两岸双栏，流程沿江编号，数据突出原文数值，金句大号独排，尾页以归舟和原文提问收束。插图不能盖字，真实截图通栏完整展示。',
    ].join('\n'),
  },
  {
    id: 'archive', name: '午夜档案', pattern: /午夜档案|档案报告|调查报告|midnight archive/i,
    defaultTweaks: { preset: 'dark', surface: '#101318', cardBg: '#171B22', accent: '#5DD6FF', accent2: '#F28C38', radius: 4, font: 'mono' },
    guidance: ['# 午夜档案：深夜编辑部与调查报告视觉系统', '- 使用深色档案纸面、冷蓝高亮线、等宽编号和少量警示橙。每页保留 .ma-layout 与一个 .ma-file-index 档案锚点。', '- 优先使用 .ma-evidence、.ma-timeline、.ma-warning 和 .ma-rule 原语；开放式信息区优先，不把所有内容塞进圆角白盒子。', '- 橙色只用于警示、重点数字和结论；数据必须来自原文，禁止虚构 ACTIVE、READY 或百分比。正文保持高对比，尾页用档案结案条收束。'].join('\n'),
  },
  {
    id: 'soft-editorial', name: '米白杂志', pattern: /米白杂志|soft editorial|生活方式杂志|暖纸杂志/i,
    defaultTweaks: { preset: 'editorial', surface: '#F7F1E8', cardBg: '#FCF9F3', accent: '#8E3B32', accent2: '#CBA47A', radius: 2, font: 'serif' },
    guidance: ['# 米白杂志：高级生活方式编辑部视觉系统', '- 使用温暖米白纸面、高对比衬线标题、细分割线和非对称版心。必须保持大面积呼吸留白，拒绝 App 式圆角卡片堆叠。', '- 优先使用 .se-layout、.se-kicker、.se-rule、.se-pullquote 与 .se-caption 原语；图片尽量宽幅呈现，图注像真实杂志说明。', '- 酒红只做编辑标记与重点句，正文使用墨色；尾页用浅纸编者按或行动建议收束，不使用黑底。'].join('\n'),
  },
  {
    id: 'urban-poster', name: '城市画报', pattern: /城市画报|urban poster|城市海报|展览海报/i,
    defaultTweaks: { preset: 'bold', surface: '#F4F0E8', cardBg: '#FFFFFF', accent: '#D91E5B', accent2: '#2457D6', radius: 0, font: 'noto' },
    guidance: ['# 城市画报：展览海报与街头编辑视觉系统', '- 使用大色块、粗网格、超大标题和不对称错位构图，每页只保留一个主视觉冲突点。', '- 优先使用 .up-layout、.up-block、.up-index、.up-tape 和 .up-grid 原语；图片可以双色调或粗裁切，但正文必须清晰可读。', '- 只设置一个主冲突色，其他装饰降级为黑白或浅灰；禁止同时堆叠多个彩色组件和无意义标签。'].join('\n'),
  },
  {
    id: 'field-journal', name: '自然博物志', pattern: /自然博物志|field journal|田野记录|自然观察|博物志/i,
    defaultTweaks: { preset: 'emerald', surface: '#F2F0E7', cardBg: '#F9F8F1', accent: '#356B4A', accent2: '#B27A3D', radius: 3, font: 'serif' },
    guidance: ['# 自然博物志：博物馆图鉴与田野记录视觉系统', '- 使用低饱和植物绿、岩石灰、土黄和旧纸白。标题采用经典衬线体，页面像真实的观察记录或标本卡。', '- 优先使用 .fj-layout、.fj-specimen、.fj-label、.fj-scale 与 .fj-note 原语；图像带细边框和事实图注，不能像科技仪表盘。', '- 每页最多一处手工标注感，颜色克制；分类、测量、地点和日期只能使用原文事实，尾页以观察结论或自然提问收束。'].join('\n'),
  },

]

export const XHS_DESIGN_STYLE_OPTIONS = Object.freeze([
  {
    id: 'auto',
    label: '自由发挥',
    tagline: 'AI 按文章题材定制',
    designPrompt: '',
  },
  {
    id: 'swiss',
    label: '瑞士大字报 + 荧光笔',
    tagline: '巨型锚点 · 荧光笔圈注',
    designPrompt: '瑞士海报网格 × 编辑部荧光笔批注：每页只保留 1 个超大视觉锚点（巨型数字、超大关键词或对比结论），其余信息用开放式无边框条列自然展开；用内联 SVG 手绘荧光笔下划线、圆圈标注和极简箭头引导视线，绝不堆砌圆角白卡片和假仪表盘标签；尾页用浅色便签纸风格收尾。',
  },
  {
    id: 'newyorker',
    label: '复古科技报纸 / 纽约客',
    tagline: '双线刊头 · 首字下沉 · 分栏',
    designPrompt: '像《纽约客》特稿混搭早期苹果印刷广告：报纸分栏细线、顶部刊头日期与栏号、大幅呼吸留白、重点句用大号拉出引言（Pull Quote）加粗下划线强调；数据用极简横向条形图而非仪表盘方块；整体克制冷静、图文疏朗，尾页用「专栏结语 + 行动建议」浅底双栏收束。',
  },
  {
    id: 'monocle',
    label: 'Monocle 日系杂志',
    tagline: '暖纸留白 · 竖排眉批 · 大页码',
    designPrompt: '像《Monocle》或《知日》编辑部专题：大面积暖纸留白、粗细反差强烈的衬线标题与无衬线正文、用极细 1px 分割线和超大淡色页码取代圆角方框；穿插左侧竖排小字眉批、非对称 1:2 栏宽和极简内联 SVG 比例条；尾页用浅暖纸「编者按 / 书信」式收尾，绝不用黑底。',
  },
  {
    id: 'manual',
    label: '工业工具说明书',
    tagline: '安全橙 · 工序编号 · 规格铭牌',
    designPrompt: '工业工具说明书风：巨型步骤编号、醒目标签、输入输出公式与规格参数栏',
  },
  {
    id: 'notebook',
    label: '红笔手账备课本',
    tagline: '横线稿纸 · 微倾便签 · 勾选单',
    designPrompt: '手账备课本风：笔记线条质感、圈画重点批注、微倾提醒便签与步骤清单',
  },
  {
    id: 'tech',
    label: '工程实测报告',
    tagline: '终端日志 · 比例条 · 实测账本',
    designPrompt: '工程实测报告风：对照表、指标仪表盘、代码终端窗与紧凑 Bento 矩阵',
  },
  {
    id: 'editorial',
    label: '编辑部杂志画报',
    tagline: '衬线大标题 · 留白金句',
    designPrompt: '杂志画报风：克制留白、衬线大标题、不对称双栏与大号金句页',
  },
  {
    id: 'vinyl',
    label: '黑胶唱片 × 潮流 Zine',
    tagline: '黑胶装置 · 响度能量条 · 宽幅画幅',
    designPrompt: '独立黑胶唱片封套 × 东京潮流 Zine 拼贴风格：全出血无白边深黑唱片封套打底（第 1 页至倒数第 2 页 100% 铺满深黑画布，绝不留浅色外框；仅最后一页尾页采用全出血上下黑白拼接），封面左侧超大跨行粗体标题（≥84px）与右上角贴边半露大黑胶唱片 SVG 形成对角张力、配微倾贴纸（SIDE A · TRACK 01）与声波线；数据实测页用 LOUDNESS DATA 贴纸 + 5 柱均衡器 + 红/黑/浅粉三色横向响度能量条 + 斜切结论红带 + 底部深黑三栏 TRACK 规格条；其余内页配 200px 低透明淡页码水印与斜切撞色带，凡带配图的内页一律用宽幅唱片内页图框上下堆叠通栏展示（严禁缩成窄侧栏小拍立得）；尾页上下全出血黑白拼接（半露黑胶压交界线）配细线 Tracklist 曲目单，绝不用普通圆角白卡片。',
  },
  {
    id: 'alpine',
    label: '瑞士山岳海报',
    tagline: '暖米天空 · 钴蓝雪峰 · 朱红缆车',
    designPrompt: '瑞士山岳海报，复古山岳铁路风格。暖米白海报纸天空、钴蓝锯齿雪峰、朱红缆车线与站点圆点，配深墨色粗体中文。封面大标题排在左上留白，山脊由左下向右上延伸。总览以站点串联章节，案例页突出原文截图，数据页放大关键数字；结语回到山顶，标题与清单排在天空区域。',
  },
  {
    id: 'shanshui',
    label: '青绿山水 · 数字长卷',
    tagline: '松烟宋体 · 朱日远岫 · 一叶归舟',
    designPrompt: '青绿山水 · 数字长卷。以现代东方山水串联全篇，温白纸面、松烟宋体标题、层叠青山、一轮朱日、一叶小舟。封面开卷，内页沿江行进，末页归舟。标题凝练，正文简洁，重点突出真实数据与行动建议。截图放在内页，尾页留一句自然的提问。',
  },  { id: 'archive', label: '午夜档案', tagline: '深色纸面 · 冷蓝高亮 · 调查编号', designPrompt: '午夜档案风：深夜编辑部调查报告，深色档案纸面、冷蓝高亮线、等宽编号、证据条和时间轴，橙色只标记警示与关键结论。' },
  { id: 'soft-editorial', label: '米白杂志', tagline: '暖纸留白 · 衬线标题 · 编辑标记', designPrompt: '米白杂志风：温暖纸面、衬线大标题、非对称留白、细分割线、宽幅图片与编者按式尾页，拒绝圆角卡片堆叠。' },
  { id: 'urban-poster', label: '城市画报', tagline: '大色块 · 粗网格 · 海报冲突', designPrompt: '城市画报风：展览海报与街头编辑视觉，大色块、粗网格、超大标题、不对称错位，每页一个主视觉焦点。' },
  { id: 'field-journal', label: '自然博物志', tagline: '旧纸图鉴 · 田野标签 · 植物绿', designPrompt: '自然博物志风：博物馆图鉴与田野记录，低饱和植物绿、土黄旧纸、标本卡、测量刻度和事实图注。' },

])

const shanshuiPrompt = XHS_DESIGN_STYLE_OPTIONS.find(item => item.id === 'shanshui').designPrompt

export function resolveMode(d = {}) {
  if (!d || typeof d !== 'object') return 'auto'
  if (['auto', 'kit', 'personal'].includes(d.mode)) return d.mode
  if (d.templateSnapshot || isPersonalXhsTemplateId(d.templateId)) return 'personal'
  const explicitKitId = String(d.styleId ?? d.kitId ?? '').trim().toLowerCase()
  if (explicitKitId && XHS_STYLE_KITS.some(k => k.id === explicitKitId)) return 'kit'
  return resolveXhsLayoutStyle(d.designPrompt) ? 'kit' : 'auto'
}

export function validateXhsModeSelection(input = {}) {
  const src = input && typeof input === 'object' ? input : {}
  if (src.mode != null && !['auto', 'kit', 'personal'].includes(src.mode)) {
    throw Object.assign(new Error(`不支持的小红书模式：${String(src.mode)}`), { status: 400 })
  }
  const mode = resolveMode(src)
  if (mode === 'personal') {
    const snapId = src.templateSnapshot?.id
    const tplId = src.templateId ?? snapId ?? ''
    if (!isPersonalXhsTemplateId(tplId)) {
      throw Object.assign(new Error('个人模板模式需要有效的 xpt_ 模板 ID 或已验证快照。'), { status: 400 })
    }
    return { mode: 'personal', templateId: tplId }
  }
  if (mode === 'kit') {
    const rawKitId = src.styleId ?? src.kitId ?? resolveXhsLayoutStyle(src.designPrompt)?.id ?? ''
    const kitId = String(rawKitId).trim().toLowerCase()
    if (!kitId || !XHS_STYLE_KITS.some(k => k.id === kitId)) {
      throw Object.assign(new Error(`内置模板模式需要有效的内置风格 ID（当前：${String(rawKitId || '空')}）。`), { status: 400 })
    }
    return { mode: 'kit', kitId }
  }
  if (src.templateId != null && src.templateId !== '') {
    throw Object.assign(new Error('自由发挥模式不能同时携带个人模板 ID。'), { status: 400 })
  }
  return { mode: 'auto' }
}

export function projectPersonalTemplateTweaks(spec = {}) {
  if (!spec || typeof spec !== 'object') return null
  const palette = spec.palette && typeof spec.palette === 'object' ? spec.palette : {}
  const tweaks = spec.tweaks && typeof spec.tweaks === 'object' ? spec.tweaks : {}
  return normalizeXhsTweaks({
    ...tweaks,
    surface: tweaks.surface || palette.paper || '',
    cardBg: tweaks.cardBg || palette.card || '',
    ink: tweaks.ink || palette.ink || '',
    accent: tweaks.accent || palette.primary || '',
    accent2: tweaks.accent2 || palette.accent || '',
  })
}

export function isStandardShanshui(prompt, refCount = 0, context = null) {
  if (context && resolveMode({ ...context, designPrompt: context.designPrompt ?? prompt }) !== 'kit') {
    return false
  }
  return !refCount && prompt?.trim() === shanshuiPrompt
}

export function resolveXhsDesignPromptOption(styleId = '', customDesignPrompt = '') {
  const cleanId = String(styleId || '').trim().toLowerCase()
  const cleanCustom = String(customDesignPrompt || '').trim()
  if (cleanId) {
    const matched = XHS_DESIGN_STYLE_OPTIONS.find(item => item.id === cleanId)
    if (!matched) {
      const validIds = XHS_DESIGN_STYLE_OPTIONS.map(item => item.id).join(', ')
      return { ok: false, error: `不支持的小红书设计风格：${styleId}（可选：${validIds}）` }
    }
    const combined = [matched.designPrompt, cleanCustom].filter(Boolean).join('\n')
    return { ok: true, style: matched, designPrompt: combined }
  }
  return { ok: true, style: XHS_DESIGN_STYLE_OPTIONS[0], designPrompt: cleanCustom }
}

// The picker stores the preset text followed by optional user instructions.
// AI art direction and incidental keywords are not a template selection.
export function resolveXhsLayoutStyle(prompt) {
  const text = String(prompt || '').trim().replace(/\s+/g, ' ')
  if (!text) return null
  return XHS_DESIGN_STYLE_OPTIONS.find(option => {
    if (option.id === 'auto') return false
    if (text.startsWith(option.designPrompt.replace(/\s+/g, ' '))) return true
    const names = [option.label, XHS_STYLE_KITS.find(k => k.id === option.id)?.name]
    if (option.id === 'notebook') names.push('手账备课本风')
    if (option.id === 'shanshui') names.push('青绿山水')
    return text.toLowerCase() === option.id || names.some(name => name && text.startsWith(name) &&
      (!text.slice(name.length) || /^[\s，。,:：·、]/.test(text.slice(name.length))))
  }) || null
}

export function resolveXhsStyleKit(designPrompt = '', artDirection = null, context = null) {
  if (context && typeof context === 'object') {
    const mode = resolveMode({ ...context, designPrompt: context.designPrompt ?? designPrompt })
    if (mode === 'personal' || context.mode === 'auto') return null
    if (mode === 'kit') {
      const explicitId = String(context.kitId ?? context.styleId ?? '').trim().toLowerCase()
      if (explicitId) {
        return XHS_STYLE_KITS.find(kit => kit.id === explicitId) ?? null
      }
    }
  }
  const explicitPrompt = String(designPrompt || '').trim()
  if (explicitPrompt) {
    const direct = XHS_STYLE_KITS.find(kit => kit.pattern.test(explicitPrompt))
    if (direct) return direct
  }
  const fallbackHaystack = [
    explicitPrompt,
    String(artDirection?.genre || ''),
    String(artDirection?.visualLanguage || ''),
  ].filter(Boolean).join(' ')
  if (!fallbackHaystack) return null
  return XHS_STYLE_KITS.find(kit => kit.pattern.test(fallbackHaystack)) ?? null
}

export function resolveStyleDefaultTweaks(designPrompt = '', artDirection = null, context = null) {
  if (context && typeof context === 'object' && resolveMode({ ...context, designPrompt: context.designPrompt ?? designPrompt }) === 'personal') {
    return projectPersonalTemplateTweaks(context.templateSnapshot?.spec || context.templateSpec || {})
  }
  const kit = resolveXhsStyleKit(designPrompt, artDirection, context)
  return kit?.defaultTweaks ? { ...kit.defaultTweaks } : null
}

function truncateStyleLabel(text, maxChars = 14) {
  const chars = [...String(text || '').replace(/\s+/g, ' ').trim()]
  if (!chars.length) return ''
  return chars.length > maxChars ? `${chars.slice(0, maxChars).join('')}…` : chars.join('')
}

export function resolveXhsRunStyleMeta({
  designPrompt = '',
  artDirection = null,
  mode,
  templateSnapshot = null,
  templateId = '',
  styleId = '',
} = {}) {
  const effectiveMode = resolveMode({ mode, templateSnapshot, templateId, styleId, designPrompt })
  if (effectiveMode === 'personal') {
    const id = templateSnapshot?.id
      || (isPersonalXhsTemplateId(templateId) ? templateId : '')
      || (isPersonalXhsTemplateId(styleId) ? styleId : 'personal')
    const tplName = truncateStyleLabel(templateSnapshot?.name || '', 12)
    return {
      styleId: id,
      styleLabel: tplName ? `我的模板 · ${tplName}` : '我的模板',
    }
  }
  const cleanPrompt = String(designPrompt || '').trim()
  if (cleanPrompt) {
    if (mode !== 'auto') {
      const option = resolveXhsLayoutStyle(cleanPrompt)
      if (option) return { styleId: option.id, styleLabel: option.label }
    }
    return { styleId: 'custom', styleLabel: `自定义 · ${truncateStyleLabel(cleanPrompt, 12)}` }
  }
  const genre = truncateStyleLabel(artDirection?.genre || '', 12)
  if (genre) {
    return { styleId: 'auto', styleLabel: `AI 定制 · ${genre}` }
  }
  return { styleId: 'auto', styleLabel: '自由发挥' }
}

// 内置风格推荐的整套骨相：人文 / 山水 / 杂志走 editorial，海报类走 bold，工程类走 tech
const KIT_DECK_STYLES = Object.freeze({
  shanshui: 'editorial', monocle: 'editorial', newyorker: 'editorial', editorial: 'editorial', notebook: 'editorial',
  swiss: 'bold', vinyl: 'bold', alpine: 'bold',
  tech: 'tech', manual: 'tech', archive: 'tech', 'soft-editorial': 'editorial', 'urban-poster': 'bold', 'field-journal': 'editorial',
})
export const resolveKitDeckStyle = kitId => KIT_DECK_STYLES[String(kitId || '').trim().toLowerCase()] ?? null

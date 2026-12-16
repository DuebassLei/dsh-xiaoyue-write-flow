# 风格: SaaS 产品扁平风 (saas-flat)

**适用场景**: AI 工程化实践、研发/运维流程、工具链集成、MCP/Agent 数据流、效率提升复盘。传达"产品官网 / 技术发布会 PPT 级别的干净专业感"——像 SaaS 产品的功能介绍页，清爽、有序、一眼看懂。

## 风格基因(每个提示词开头必须包含)

```
Style: Clean modern flat vector infographic in the style of a SaaS product website or a polished tech conference slide. Light, airy, calm, highly organized, strictly flat 2D vector (not hand-drawn, not 3D).

Background: solid clean white to very faint cool grey-white (#FFFFFF to #F8F9FC), no texture, no grid.

Cards and panels:
- Borderless rounded-corner rectangular cards (large corner radius, NO outline stroke, no heavy shadow)
- Extremely faint pastel fills that blend softly into white: pale blue (#F0F5FF), pale peach (#FFF6EF), pale mint (#F0FAF4), pale lavender (#F5F3FF), pale pink (#FFF2F5); alternate tints across adjacent steps

Card internal layout:
- Top-left header: small solid black circle badge with white numeral (1, 2, 3...) + bold title (#1F2329) on the same line
- Center: one small consistent flat vector icon (at most 1/3 of card area); use a small head-only blue robot icon for AI/Agent nodes and simple flat app icons (document, code </>, browser, wrench, puzzle) for objects
- Bottom: 1–2 short lines of small medium-grey caption text (#646A73), generous whitespace inside every card

Arrows and accents:
- Main forward flow: short solid filled grey-blue block arrows (#9AA3B5)
- Semantic paths: green arrow (#3DBE7A) for success/completion, rounded magenta-pink feedback line (#E0457B) for retry/revision loops, blue/violet arrows (#2F6FEB, #6E56CF) for data flow
- Typography: crisp modern sans-serif, Chinese primary with short 2–8 character labels, restrained centered top headline (≤10% canvas height) with optional violet underline swoosh on one key conclusion

Do not use: card borders, 3D rendering, realistic objects, full-body robots, dark backgrounds, neon effects, heavy gradients, hand-drawn sketch lines, company logos, or watermarks.
```

## 补充说明

- **整体气质**: SaaS 产品官网 / 飞书文档插画 / 技术分享 PPT——干净、友好、专业，扁平矢量，不是手绘
- **底色**: 纯白或近白 `#FFFFFF ~ #FAFBFD`，无纹理
- **卡片**: 大圆角矩形，**无描边**，极淡粉彩底边缘柔和融进白底（淡蓝、淡桃、淡薄荷、淡紫、淡粉）；相邻卡片换色区分步骤；异常回环的粉色大面板也无描边
- **卡片内部**: 左上角「黑圆编号 + 加粗标题」左对齐；图标居中且不超过卡片 1/3；下面 1-2 行灰色小字；大量留白
- **编号**: 黑色实心小圆 + 白色数字，放卡片左上角，后接加粗标题；不要写成纯文字"1."；数据流箭头上可用彩色小圆编号
- **箭头语义**（这是这个风格的灵魂，提示词里要写明每条线的颜色和含义）:
  - 实心粗灰箭头(块状，不是细线 >): 主流程前进
  - 绿色箭头 + "符合/通过": 成功路径
  - 洋红粉圆角折线 + "不符合/重新提交": 失败回环、重试
  - 紫/蓝成对平行箭头 + 编号: 请求/返回数据流
- **图标**:
  - AI/Agent 统一用"只有头的蓝色小机器人"（深色面罩 + 两只白色眼睛 + 圆耳 + 小天线），不要身体、不要白色款，全图所有机器人长一样
  - 人统一用扁平卡通形象（黑短发男生、深色上衣、坐在银色笔记本后），不要绘画风场景
  - 物体只用简单扁平小图标（文档、代码、浏览器、服务器、锁、放大镜、手机、拼图、房子线条图标），不要写实物体和场景
  - 产品/服务用通用圆角渐变图标 + 文字名称，**不要画真实品牌 logo**
- **标题**: 大标题加粗但克制，不超过画面高度约 10%，下接灰色副标题；不要特粗巨型字
- **数据表达**: 大号彩色数字（绿 "4个"、蓝 "10 分钟内"）；"原来 → 现在"双小卡对比；一处紫色手写下划线强调金句
- **文字**: 中文为主，英文只用于技术名词和产品名；卡片内标题 + 最多 1-2 行灰色说明
- **禁忌**:
  - 不要手绘线条、网格纸、纸张纹理（那是 notebook / whiteboard-sketch 的地盘）
  - 不要深色背景、霓虹赛博
  - 不要照片、写实物体、3D 渲染、等距 3D 底座、绘画风场景插画
  - 不要卡片描边
  - 不要全身机器人、白色机器人
  - 不要细线 > 作主流程箭头
  - 不要特粗巨型标题
  - 不要大面积渐变
  - 不要水印、公众号名、真实品牌 logo
  - 不要密集 BI 看板

## 写内容 prompt 的规则(实测有效,必须遵守)

风格前缀管不住内容 prompt 里的措辞,下面这些词一旦写进内容 prompt 就会把风格带偏:

| 不要写 | 改成 | 原因 |
|---|---|---|
| `huge extra-bold` 标题 | `large bold, restrained size` | 否则标题巨大特粗,占掉 1/5 画面 |
| `blue robot mascot` | `the head-only blue robot mascot` | 否则会出全身机器人、白色机器人,每张不一样 |
| `flat cartoon parent / developer ...` | `the flat cartoon man avatar` | 保持人物形象统一 |
| 场景描述(拍作业的家长、带花园的房子、拼图插进底座) | 小图标组合(手机图标 + 文档图标、house outline icon、small flat puzzle-piece icons) | 场景会被画成写实 / 3D / 绘画风 |
| `1 "标题"` 纯文本编号 | `Header at top-left: black circle badge "1" + bold title "..."` | 否则编号变成居中的 "1." 文字 |
| 卡片只写颜色 | `pale blue tint, borderless` | 再强调一次无描边 |

参考效果:`previews/saas-flat.png`(案例 10 的提示词生成)。

## 与相近风格的区别

| 风格 | 区别 |
|---|---|
| `infographic` | 那个是米白底 + 深褐红标题 + 蓝橙双色；`saas-flat` 是纯白底 + 多色淡彩卡片 + 黑色圆形编号 |
| `cartoon-infographic` | 那个是暖奶油底 + 手绘线条；`saas-flat` 是纯白底 + 干净矢量 |

## 版式原型

按图种选一种构图：

- **流程/闭环 (Flow)**: 4–6 pastel step cards left to right with solid grey-blue block arrows; green arrow for completion, magenta-pink feedback arrow routing underneath for retry loops.
- **概念/场景 (Concept)**: Centered headline above three equal-width pastel cards (blue / mint / lavender), each with icon tile, title, short caption, and one proof block or metric.
- **架构/数据流 (Architecture)**: Main nodes in a row or tiers with paired opposite-direction blue/violet request-response arrows; supporting inputs/outputs below with labeled elbow arrows.
- **对比 (Comparison)**: Two side-by-side pastel cards (grey vs blue) with numbered badges, icons, and 2–4 aligned check/cross rows, split by an arrow or "VS" badge.

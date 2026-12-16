# 朱雀过关时刻：分两档的克制动效

## 意图

朱雀检测是写稿里最焦虑的一段。用户把稿子改好，重新检测，结果出来时，现在只有一行文字。
要在这一刻给一点 aha：进步了被看见，满分了有面子。克制，不吵。

## 过关口径（用户已定：C 分两档）

- **小档：进步了。** 条件沿用 `qualityProgress` 的 `rising`：同一口径的人工特征比上一轮涨了至少 1 个点，或 `recovered > 0`。
- **大档：全文人工。** 这一轮 0 段标红（`zhuque.flagged === 0`），且没有对不上的段（新存 `zhuque.unmatched === 0`），且 `round >= 1`。
  - 第 1 轮就到：印文「一稿过」。
  - 第 2 轮及以后到：印文「全文人工」。
- 有对不上的段：不庆祝。结论改成「还有 N 段没对上，复测一次」。
- 文案里不写「100% 人工」，只说全部段落通过；总分照实显示（PDF 总分口径可能和逐段不一致）。

## 动效

- **小档：**
  - 人工特征数字从旧值滚到新值，约 600ms，easeOutCubic。
  - 数字到位后，「读起来更像你了」前那一笔墨线从左往右写出，约 400ms。
- **大档：**
  - 先播小档动效（有上一轮时）。
  - 再落一枚小朱印（复用 colophon 的落印语言，尺寸小，不全屏，没有礼花）。
  - 落印时只在用户已开启拟物声时轻响一声（`sound-craft.js`）。
- **只播一次：** 每篇文章记住已经庆祝过的 `lastAt`（localStorage）。重开面板时直接显示终态，不重播。
- `prefers-reduced-motion`：一律直接显示终态。

## 不做

- 礼花、弹跳、全屏遮罩，以及默认开启的新声音。
- 这一轮不做分享图。分享放到「里程碑特刊」那一轮，复用出刊小票的导出能力。
- 封面显影另起一轮。

## 改动面

- `src/report.js` `markBlocks`：`article.zhuque` 增加 `unmatched`。
- `client/quality-progress-model.js`：
  - 增加 `qualityMilestone(zhuque)`，返回 `null | { tier: 'rise' | 'full', seal: '一稿过' | '全文人工' | null }`。
  - 第 1 轮全过时也要返回大档（现在 round < 2 一律返回 null）。
- `client/app.jsx` `QualityPane`：
  - 数字滚动、墨线、印章。
  - 「只播一次」的记忆。
  - 对不上时的结论文案。
- `client/styles.css`：`.ws-qprog` 下的墨线、印章 keyframes，以及 reduced-motion。

## 留给实现者

印章的具体尺寸、颜色沿用 colophon 现有 token；滚动用 rAF 还是 CSS counter 自定。

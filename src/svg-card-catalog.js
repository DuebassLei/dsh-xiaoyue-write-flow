// Browser and server share fence names, labels and the extra Studio-only grammars.
export const SVG_CARD_NAMES = {
  'svg-concept': '概念关系', 'svg-steps': '步骤流程', 'svg-breakdown': '句子拆解', 'svg-compare': '前后对比',
  'svg-table': '信息表格', 'svg-bars': '数值柱状图', 'svg-timeline': '时间线', 'svg-phone': '手机演示',
  'svg-orbit': '环形关系', 'svg-funnel': '筛选漏斗', 'svg-quote': '金句海报', 'svg-faq': '问答手记',
}
export const SVG_CARD_KINDS = Object.keys(SVG_CARD_NAMES)
export const STUDIO_FORMATS = {
  'svg-orbit': '标题为中心主题，3–5 行并列要素，每行「要素 | 说明」，要素不超过 12 字。',
  'svg-funnel': '3–5 行从宽到窄的筛选或收敛过程，每行「阶段 | 说明」，阶段不超过 12 字。宽度不表示数值。',
  'svg-quote': '只写一行从所选素材中的同一段逐字摘录的原话，不含 |，不添加署名或底部金句。标题概括主题。',
  'svg-faq': '1–3 行问答，每行「问题 | 回答」，回答仅依据原文。',
}

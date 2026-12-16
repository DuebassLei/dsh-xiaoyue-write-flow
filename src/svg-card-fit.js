import { blockKind, plainOf } from './article.js'

// Only rule out source material that cannot satisfy the draft contract.
// An uncertain match is still a valid editorial choice.
export function svgCardFit(raw = '') {
  const type = blockKind(raw)
  const text = plainOf(raw.slice(0, 5000))
  const choices = []
  const add = (kind, reason) => choices.push({ kind, reason })
  const empty = !text || ['media', 'rule', 'placeholder', 'comment'].includes(type)
  const needsText = empty ? '这里没有可提炼的正文，请换一个文字段落。' : ''
  const needsData = !/\d/.test(text) ? '这段没有阿拉伯数字，柱状图需要原文中的数值。' : ''
  const blocked = kind => needsText || (kind === 'svg-bars' ? needsData : '')
  if (empty) return { choices, blocked, note: needsText, needsText }

  const count = re => text.match(re)?.length || 0
  const times = count(/(?:周|星期)[一二三四五六日天]|\d{4}年|\d{1,2}月(?:\d{1,2}日)?|\d{1,2}[:：]\d{2}|第[一二三四五六七八九十\d]+天|早上|中午|晚上/g)
  const numbered = raw.match(/^\s*\d+[.)、]\s*/gm)?.length || 0
  const bullets = raw.match(/^\s*[-*+]\s+/gm)?.length || 0
  const actions = numbered >= 3 || count(/第[一二三四五六七八九十\d]+步|首先|然后|接着|最后|再把|第一[，、]|第二[，、]/g) >= 2 || /先.+再.+(?:最后|然后|再)/s.test(text)
  const parallel = bullets >= 3 || /[三四五345](?:个|种|大|项|类)(?:要素|方面|因素|维度|原因|特点|条件|部分|模块|能力|原则|方法)/.test(text)
  const contrast = /(?:以前|原来|过去|之前|曾经).{1,120}(?:现在|如今|后来|之后)|相比|对比|区别|差异|从.+变成|\bvs\b/is.test(text)
  // Match repeated units rather than treating version numbers, dates or list indices as measurements.
  const units = [...text.matchAll(/\d[\d,]*(?:\.\d+)?\s*(%|分钟|小时|秒|万元|元|毫秒|人|次|篇|张|天|个|件|倍|字|GB|MB)/gi)].map(m => m[1].toLowerCase())
  const comparable = units.some((u, i) => units.indexOf(u) !== i)
  const opinion = /最值钱|最重要|关键在|本质|真正|我觉得|我认为|我的判断|值得记住|与其.+不如|不是.+而是/.test(text)
  const question = /[？?]\s*\S|问[：:].+答[：:]/s.test(text)

  if (type === 'table') add('svg-table', '原文已有表头和行列，可以直接保留对照关系。')
  if (type === 'quote') add('svg-quote', '这段是引用，适合保留原话。')
  if (/提醒|通知|聊天|发消息|打卡|私信/.test(text) && (times >= 2 || actions || count(/[：:]/g) >= 3))
    add('svg-phone', '这段有连续的消息或提醒，适合用气泡逐条展示。')
  if (/筛选|漏斗|层层|逐步缩小|收窄|淘汰|入围|初筛/.test(text) && (actions || parallel || count(/筛选|初筛|复筛|入围|锁定|淘汰|选定|确定|聚焦|留下/g) >= 2))
    add('svg-funnel', '这段写了逐步筛选的过程，适合展示范围如何收窄。')
  if (question) add('svg-faq', '问题后面跟着解释，可以整理成一问一答。')
  if (times >= 2) add('svg-timeline', '这段有多个时间节点，适合按发生顺序展开。')
  if (comparable) add('svg-bars', '这段有同单位的数值，适合用柱长比较。')
  if (contrast) add('svg-compare', '这段有对照关系，左右并排更容易看清变化。')
  if (/提示词|角色[：:]|任务[：:]|约束[：:]|限制[：:]|拆解|拆开/.test(text))
    add('svg-breakdown', '这段可以拆成标签和内容，逐项说明。')
  if (actions) add('svg-steps', '这段有先后顺序，适合拆成可逐项完成的步骤。')
  if (parallel) add('svg-orbit', '这段列出多个并列要点，可以围绕同一主题展开。')
  if (/什么是|是指|定义|可以理解为|新旧|传统.+模式/.test(text))
    add('svg-concept', '这段在解释概念，适合对照不同的理解方式。')
  if (opinion && type !== 'quote') add('svg-quote', '这段有明确的观点，适合摘出一句原话。')

  const tentative = !choices.length
  let note = ''
  if (!choices.length) {
    if (type === 'heading' || text.length < 10) note = '这段文字较短，换成包含细节的正文会更好提炼。'
    else if (type === 'code') note = '这段是代码，可以选它前后的说明文字。'
    else add('svg-quote', '没有明显的流程或对照，可以先试试摘一句原话。')
  }
  return { choices: choices.slice(0, 2), blocked, note, tentative, needsText }
}

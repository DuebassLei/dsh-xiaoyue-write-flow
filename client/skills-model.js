export const SKILL_INFO = {
  writer: { name: '写作', use: '写正文、对话改稿' },
  headline: { name: '标题', use: '出标题候选和摘要' },
  humanizer: { name: '去 AI 味', use: '改写朱雀标红的段落' },
  zhuque: { name: '朱雀流程', use: '按报告逐段改，什么时候停手' },
  banner: { name: '开头横幅', use: '按文章写横幅规格' },
  cover: { name: '封面生成', use: '按文章和所选风格写封面提示词' },
  'inline-diagram': { name: '正文插图', use: '识别插图位置，按风格生成插图' },
  'wechat-svg-cards': { name: '公众号动画卡片', use: '按段落生成概念、步骤、对比、数据与演示卡' },
  'repurpose-thread': { name: '一稿多发 · 串推', use: '从母稿压出即刻动态串或 X 串推' },
  'repurpose-xhs': { name: '一稿多发 · 小红书', use: '把母稿拆成 5～8 页小红书卡片和文案' },
}

export function customCount(list) {
  const styles = list && Array.isArray(list.styles) ? list.styles : []
  return styles.filter(s => s && s.source === 'custom').length
}

export function skillsOverview({ style, coverStyles, inlineStyles }) {
  const on = !!(style && style.active)
  const c = customCount(coverStyles)
  const i = customCount(inlineStyles)
  const parts = []
  if (c) parts.push(`封面有 ${c} 套`)
  if (i) parts.push(`插图有 ${i} 套`)
  const tail = parts.length ? `，${parts.join('、')}你的风格` : ''
  const lead = (on ? '写稿用的是你的口吻' : '写稿还在用默认口吻') + tail + '。'
  let rest
  if (!on) rest = '导入几篇你写过的文章，初稿、改稿和标题就会按你的口吻来。'
  else if (c && i) rest = '内置技能放在最下面，一般不用动。'
  else if (c) rest = '插图还只用内置风格。'
  else if (i) rest = '封面还只用内置风格。'
  else rest = '封面和插图还只用内置风格。'
  return { lead, rest }
}

export function builtinSummary(skills) {
  const list = Array.isArray(skills) ? skills.filter(Boolean) : []
  const user = list.filter(s => s.source === 'user').length
  const missing = list.filter(s => s.source === 'missing').length
  return {
    total: list.length,
    text: user ? `${user} 项用的是你的版本` : missing ? '' : '都在用内置版本',
    missing,
  }
}

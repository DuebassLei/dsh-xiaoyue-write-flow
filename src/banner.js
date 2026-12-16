// 开头横幅：按文章写一份横幅规格（banner.json），交给 vendor/layout/banner.js 去画。
// 规则来自 skills/banner.md（wechat-opening-banner skill）。只把选中风格那一节喂给模型，整份太长。

export const BANNER_STYLES = {
  poster: { name: '大字海报', desc: '高可读圆角大字，适合干货与观点文章', from: '## 风格三', to: '## 风格五' },
  card: { name: '标题卡', desc: '左标题右图解步骤，适合方法论与教程', from: '## 风格二', to: '## 风格三' },
  scene: { name: '动画场景', desc: '动态场景插画，适合故事与产品实测', from: '## 十种场景模板', to: '## 风格二' },
  gallery: { name: '策展画框', desc: '美术馆双栏画框，6 种主题图版按内容切换', from: '## 风格五', to: '## 风格六' },
  swiss: { name: '瑞士网格', desc: '包豪斯黑白骨架与巨型编号，现代感强', from: '## 风格六', to: '## 风格七' },
  scroll: { name: '宋版书笺', desc: '宣纸鱼尾乌丝栏与朱文印，典雅书卷气', from: '## 风格七', to: '## 风格八' },
  noir: { name: '黑金画报', desc: '暗黑杂志封面与光学光圈，沉稳高级', from: '## 风格八', to: '## 风格九' },
  editorial: { name: '刊物图解', desc: '暖纸报刊与动态翻牌/步骤/数据跃迁', from: '## 风格九', to: '## 风格十' },
  studio: { name: '终端台', desc: '深色工作台与实时终端/对话/光点管线', from: '## 风格十', to: '## 风格十一' },
  cinema: { name: '胶片分镜', desc: '胶片齿孔与分镜扫描/精选挑卡/场记打勾', from: '## 风格十一', to: '## 风格十二' },
  bento: { name: '灵动方格', desc: '苹果风方格矩阵与数据/分叉/范式开关', from: '## 风格十二', to: '## 设计规则' },
}
export const BANNER_CHOICES = [...Object.keys(BANNER_STYLES), 'none']
export const DEFAULT_BANNER = 'poster'

function section(skill, from, to) {
  const start = skill.indexOf(from)
  if (start === -1) return ''
  const end = skill.indexOf(to, start + from.length)
  return skill.slice(start, end === -1 ? undefined : end).trim()
}

/**
 * 拼出给模型的横幅规则：选中风格那一节 + 设计规则。
 * @param {string} skill - skills/banner.md 的内容。
 * @param {string} style - poster / card / scene / gallery / swiss / scroll / noir。
 */
export function bannerGuide(skill, style) {
  const meta = BANNER_STYLES[style]
  if (!meta) throw new Error(`未知的横幅风格：${style}`)
  const body = section(skill, meta.from, meta.to)
  if (!body) throw new Error('横幅 skill 里找不到这种风格的说明')
  return `${body}\n\n${section(skill, '## 设计规则', '## 公众号限制')}`
}

const SHAPE = {
  poster: '{"slug":"英文短名","title":"开头横幅 · 大字海报 · 主题","style":"poster","poster":{...}}',
  card: '{"slug":"英文短名","title":"开头横幅 · 标题卡 · 主题","style":"card","card":{...}}',
  scene: '{"slug":"英文短名","title":"开头横幅 · 主题","caption":"产品名 实测","scene":{"layout":"模板名", ...}}',
  gallery: '{"slug":"英文短名","title":"开头横幅 · 策展画框 · 主题","style":"gallery","gallery":{...}}',
  swiss: '{"slug":"英文短名","title":"开头横幅 · 瑞士网格 · 主题","style":"swiss","swiss":{...}}',
  scroll: '{"slug":"英文短名","title":"开头横幅 · 宋版书笺 · 主题","style":"scroll","scroll":{...}}',
  noir: '{"slug":"英文短名","title":"开头横幅 · 黑金画报 · 主题","style":"noir","noir":{...}}',
  editorial: '{"slug":"英文短名","title":"开头横幅 · 刊物图解 · 主题","style":"editorial","editorial":{...}}',
  studio: '{"slug":"英文短名","title":"开头横幅 · 终端台 · 主题","style":"studio","studio":{...}}',
  cinema: '{"slug":"英文短名","title":"开头横幅 · 胶片分镜 · 主题","style":"cinema","cinema":{...}}',
  bento: '{"slug":"英文短名","title":"开头横幅 · 灵动方格 · 主题","style":"bento","bento":{...}}',
}

const MONTHS_EN = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const STEMS = '甲乙丙丁戊己庚辛壬癸'
const BRANCHES = '子丑寅卯辰巳午未申酉戌亥'

function formatBannerDate(now = new Date()) {
  const y = now.getFullYear(), m = now.getMonth() + 1
  const gz = STEMS[((y - 4) % 10 + 10) % 10] + BRANCHES[((y - 4) % 12 + 12) % 12]
  const season = m >= 3 && m <= 5 ? '春' : m >= 6 && m <= 8 ? '夏' : m >= 9 && m <= 11 ? '秋' : '冬'
  return `${y}年${m}月（${MONTHS_EN[m - 1]} · ${y}，${gz}年${season}）`
}

export function bannerRules(style, now = new Date()) {
  return `# 你现在的工作
读下面这篇公众号文章，按上面的规则为它写一份开头横幅的规格。

- 内容全部取自原文：起点（作者交代了什么）、谁在干活、产出了什么。不编数字、不编功能、不编产品名。
- 当前真实日期：${formatBannerDate(now)}。横幅里若包含年份、月份、季节、刊号或落款（如 issue / eyebrow / colophon），必须严格使用当前真实日期，严禁编造过去年份或虚构不存在的期号。
- 严格遵守上面写的字数上限，宁可短，不要超。
- 只输出一个 JSON 对象，不要解释。形状是：
${SHAPE[style]}`
}

/**
 * 模型给的规格不可信：只认对应风格的结构，风格字段由我们来定，不认模型写的。
 * @param {unknown} raw - 模型输出解析出来的 JSON。
 * @param {string} style - poster / card / scene。
 * @returns {object|null} 规范后的规格；结构不对时为 null。
 */
export function normalizeSpec(raw, style) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const key = style === 'scene' ? 'scene' : style
  const body = raw[key]
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  if (style === 'scene' && typeof body.layout !== 'string') return null
  const spec = {
    slug: typeof raw.slug === 'string' && /^[\w-]{1,40}$/.test(raw.slug) ? raw.slug : 'banner',
    title: typeof raw.title === 'string' ? raw.title.slice(0, 60) : '开头横幅',
    [key]: structuredClone(body),
  }
  if (style !== 'scene') {
    spec.style = style
    // 配色交给排版页：不写 theme，横幅才会跟着正文的配色一起换
    delete spec[key].theme
  } else if (typeof raw.caption === 'string') {
    spec.caption = raw.caption.slice(0, 30)
  }
  return spec
}

// 备稿 · 热点选题：聚合热榜数据来自 https://yiktt.github.io/hotboard/（今日热榜）。
// 所有上游 URL 都来自本文件内的固定白名单，不接受调用方传入 URL，避免成为任意请求代理（SSRF）。
// 上游响应只做纯文本解析，输出统一清洗为 { title, url, hot, score }，所有链接仅允许 http/https。

const HOTBOARD_HOME = 'https://yiktt.github.io/hotboard/'
const HOT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const HOT_MAX_BYTES = 2 * 1024 * 1024
const HOT_TIMEOUT_MS = 12000
const HOT_MAX_ITEMS = 30
const HOT_MAX_TITLE = 160
const HOT_MAX_URL = 2048
const HOT_CACHE_TTL_MS = 5 * 60 * 1000
const HOT_CACHE_MAX = 100

const APP_REGIONS = [
  ['cn', '中国大陆'], ['hk', '中国香港'], ['tw', '中国台湾'], ['us', '美国'], ['jp', '日本'],
  ['kr', '韩国'], ['gb', '英国'], ['ca', '加拿大'], ['au', '澳大利亚'], ['sg', '新加坡'],
  ['my', '马来西亚'], ['th', '泰国'], ['vn', '越南'], ['ph', '菲律宾'], ['id', '印度尼西亚'],
  ['in', '印度'], ['de', '德国'], ['fr', '法国'], ['it', '意大利'], ['es', '西班牙'],
  ['nl', '荷兰'], ['se', '瑞典'], ['no', '挪威'], ['dk', '丹麦'], ['fi', '芬兰'],
  ['pl', '波兰'], ['tr', '土耳其'], ['ru', '俄罗斯'], ['br', '巴西'], ['mx', '墨西哥'],
  ['ar', '阿根廷'], ['za', '南非'], ['ae', '阿联酋'], ['sa', '沙特阿拉伯'],
].map(([id, name]) => ({ id, name }))

const X_REGIONS = [
  ['worldwide', '全球'], ['united-states', '美国'], ['japan', '日本'], ['korea', '韩国'],
  ['united-kingdom', '英国'], ['france', '法国'], ['germany', '德国'], ['canada', '加拿大'],
  ['australia', '澳大利亚'], ['india', '印度'], ['singapore', '新加坡'], ['malaysia', '马来西亚'],
  ['thailand', '泰国'], ['vietnam', '越南'], ['philippines', '菲律宾'], ['indonesia', '印度尼西亚'],
  ['brazil', '巴西'], ['mexico', '墨西哥'], ['spain', '西班牙'], ['italy', '意大利'],
  ['netherlands', '荷兰'], ['turkey', '土耳其'], ['russia', '俄罗斯'], ['saudi-arabia', '沙特阿拉伯'],
  ['united-arab-emirates', '阿联酋'], ['south-africa', '南非'], ['nigeria', '尼日利亚'], ['pakistan', '巴基斯坦'],
  ['argentina', '阿根廷'], ['algeria', '阿尔及利亚'], ['austria', '奥地利'], ['bahrain', '巴林'],
  ['belarus', '白俄罗斯'], ['belgium', '比利时'], ['chile', '智利'], ['colombia', '哥伦比亚'],
  ['denmark', '丹麦'], ['dominican-republic', '多米尼加'], ['ecuador', '厄瓜多尔'], ['egypt', '埃及'],
  ['ghana', '加纳'], ['greece', '希腊'], ['guatemala', '危地马拉'], ['ireland', '爱尔兰'],
  ['israel', '以色列'], ['jordan', '约旦'], ['kenya', '肯尼亚'], ['kuwait', '科威特'],
  ['latvia', '拉脱维亚'], ['lebanon', '黎巴嫩'], ['new-zealand', '新西兰'], ['norway', '挪威'],
  ['oman', '阿曼'], ['panama', '巴拿马'], ['peru', '秘鲁'], ['poland', '波兰'],
  ['portugal', '葡萄牙'], ['puerto-rico', '波多黎各'], ['qatar', '卡塔尔'], ['sweden', '瑞典'],
  ['switzerland', '瑞士'], ['ukraine', '乌克兰'], ['venezuela', '委内瑞拉'],
].map(([id, name]) => ({ id, name }))

export const HOT_CATEGORIES = [
  { id: 'hot', name: '综合热搜', en: 'TRENDING' },
  { id: 'tech', name: '科技开发', en: 'TECH & DEV' },
  { id: 'global', name: '海外视野', en: 'GLOBAL' },
  { id: 'news', name: '新闻资讯', en: 'NEWS' },
  { id: 'fun', name: '影音娱乐', en: 'ENTERTAINMENT' },
]

// 46 个平台来源：id / 分类 / 展示信息 / 上游加载方式（cid 走 codelife 聚合接口，api 走各自的公开接口或 RSS）。
export const HOT_SOURCES = [
  { id: 'weibo', cat: 'hot', name: '微博热搜', char: '微', color: '#e6162d', sub: '随时随地发现新鲜事', cid: 'KqndgxeLl9', home: 'https://s.weibo.com/top/summary' },
  { id: 'zhihu', cat: 'hot', name: '知乎热榜', char: '知', color: '#0084ff', sub: '有问题 就会有答案', cid: 'mproPpoq6O', home: 'https://www.zhihu.com/hot' },
  { id: 'baidu', cat: 'hot', name: '百度热点', char: '百', color: '#2932e1', sub: '实时热点榜', cid: 'Jb0vmloB1G', home: 'https://top.baidu.com/board?tab=realtime' },
  { id: 'toutiao', cat: 'hot', name: '头条热榜', char: '头', color: '#f85959', sub: '信息创造价值', cid: 'toutiao', home: 'https://www.toutiao.com/' },
  { id: 'wechat', cat: 'hot', name: '微信热文', char: '信', color: '#07c160', sub: '24h 热门公众号文章', cid: 'WnBe01o371', home: 'https://weixin.qq.com/' },
  { id: 'smzdm', cat: 'hot', name: '什么值得买', char: '值', color: '#e02727', sub: '好文 · 好价榜', cid: 'K7GdagpoQy', home: 'https://www.smzdm.com/' },
  { id: 'tieba', cat: 'hot', name: '百度贴吧', char: '贴', color: '#3085d6', sub: '热议话题榜', cid: 'Om4ejxvxEN', home: 'https://tieba.baidu.com/' },
  { id: 'sinahot', cat: 'hot', name: '新浪热榜', char: '新', color: '#f6842e', sub: '实时热点榜', api: 'sina-hot', home: 'https://news.sina.com.cn/' },
  { id: 'netease', cat: 'hot', name: '网易新闻', char: '网', color: '#d0021b', sub: '热点新闻榜', api: 'netease', home: 'https://news.163.com/' },
  { id: 'github', cat: 'tech', name: 'GitHub 趋势', char: 'G', color: '#8250df', sub: 'Trending Today', cid: 'rYqoXQ8vOD', home: 'https://github.com/trending' },
  { id: 'juejin', cat: 'tech', name: '掘金', char: '掘', color: '#1e80ff', sub: '本周最热技术文章', cid: 'QaqeEaVe9R', home: 'https://juejin.cn/hot' },
  { id: 'sspai', cat: 'tech', name: '少数派', char: '少', color: '#e64552', sub: '高质量数字消费指南', cid: 'Y2KeDGQdNP', home: 'https://sspai.com/' },
  { id: 'ithome', cat: 'tech', name: 'IT之家', char: 'IT', color: '#d22222', sub: '科技资讯日榜', cid: '74Kvx59dkx', home: 'https://www.ithome.com/' },
  { id: 'kr36', cat: 'tech', name: '36氪', char: '36', color: '#0068ff', sub: '24 小时热榜', cid: 'Q1Vd5Ko85R', home: 'https://36kr.com/hot-list/catalog' },
  { id: 'csdn', cat: 'tech', name: 'CSDN', char: 'C', color: '#fc5531', sub: '综合热榜', cid: 'DgeyrgMoZq', home: 'https://blog.csdn.net/rank/list' },
  { id: 'zcool', cat: 'tech', name: '站酷', char: '酷', color: '#e07b00', sub: '热门设计作品榜', cid: 'VaobJ88oAj', home: 'https://www.zcool.com.cn/' },
  { id: 'huxiu', cat: 'tech', name: '虎嗅', char: '虎', color: '#d0021b', sub: '24小时热文', cid: '5VaobgvAj1', home: 'https://www.huxiu.com/' },
  { id: 'oschina', cat: 'tech', name: '开源中国', char: '开', color: '#00a062', sub: '热门资讯', cid: 'rYqoXZzdOD', home: 'https://www.oschina.net/' },
  { id: 'renren', cat: 'tech', name: '人人都是产品经理', char: '人', color: '#1e88e5', sub: '热门文章榜', cid: '20MdKx4ew1', home: 'https://www.woshipm.com/' },
  { id: 'phunt', cat: 'global', name: 'Product Hunt', char: 'P', color: '#da552f', sub: '今日新品榜', cid: 'LBwdG0jePx', home: 'https://www.producthunt.com/' },
  { id: 'appstore', cat: 'global', name: 'App Store', char: 'A', color: '#0d96f6', sub: '热门免费应用榜', api: 'appstore', region: 'us', regions: APP_REGIONS, home: 'https://apps.apple.com/us/charts/iphone' },
  { id: 'hackernews', cat: 'global', name: 'Hacker News', char: 'HN', color: '#ff6600', sub: 'Front Page 首页', api: 'hn', home: 'https://news.ycombinator.com/' },
  { id: 'devto', cat: 'global', name: 'dev.to', char: 'D', color: '#3b49df', sub: '本周热门文章', api: 'devto', home: 'https://dev.to/' },
  { id: 'x', cat: 'global', name: 'X 趋势', char: 'X', color: '#0f1419', sub: '全球实时趋势', api: 'x', region: 'united-states', regions: X_REGIONS, home: 'https://x.com/explore' },
  { id: 'bbc', cat: 'global', name: 'BBC 新闻', char: 'BBC', color: '#bb1919', sub: 'World News 国际新闻', api: 'rss', feed: 'https://feeds.bbci.co.uk/news/world/rss.xml', home: 'https://www.bbc.com/news/world' },
  { id: 'nyt', cat: 'global', name: '纽约时报', char: 'NYT', color: '#000000', sub: 'World 国际新闻', api: 'rss', feed: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml', home: 'https://www.nytimes.com/section/world' },
  { id: 'guardian', cat: 'global', name: '卫报', char: '卫', color: '#052962', sub: 'World 国际新闻', api: 'rss', feed: 'https://www.theguardian.com/world/rss', home: 'https://www.theguardian.com/world' },
  { id: 'aljazeera', cat: 'global', name: '半岛电视台', char: '半', color: '#f7a800', sub: '国际新闻头条', api: 'rss', feed: 'https://www.aljazeera.com/xml/rss/all.xml', home: 'https://www.aljazeera.com/' },
  { id: 'npr', cat: 'global', name: 'NPR', char: 'NPR', color: '#d71920', sub: 'Top Stories 头条新闻', api: 'rss', feed: 'https://feeds.npr.org/1001/rss.xml', home: 'https://www.npr.org/sections/news/' },
  { id: 'dw', cat: 'global', name: '德国之声', char: 'DW', color: '#0091d5', sub: 'World 国际新闻', api: 'rss', feed: 'https://rss.dw.com/rdf/rss-en-world', home: 'https://www.dw.com/en/world/s-1429' },
  { id: 'txnews', cat: 'news', name: '腾讯新闻·热问', char: '腾', color: '#12b7f5', sub: '全网热议话题', cid: '12owgX0oNV', home: 'https://news.qq.com/' },
  { id: 'sina', cat: 'news', name: '新浪财经', char: '新', color: '#f6842e', sub: '点击量排行', cid: 'rx9ozj7oXb', home: 'https://finance.sina.com.cn/' },
  { id: 'cbn', cat: 'news', name: '第一财经', char: '第', color: '#c0392b', sub: '新闻排行周榜', cid: '0MdKam4ow1', home: 'https://www.yicai.com/' },
  { id: 'xueqiu', cat: 'news', name: '雪球', char: '雪', color: '#0089e0', sub: '今日投资话题', cid: 'X12owXzvNV', home: 'https://xueqiu.com/' },
  { id: 'thepaper', cat: 'news', name: '澎湃新闻', char: '澎', color: '#e66a2c', sub: '热点新闻榜', api: 'thepaper', home: 'https://www.thepaper.cn/' },
  { id: 'chinanews', cat: 'news', name: '中国新闻网', char: '中', color: '#c8102e', sub: '即时新闻', api: 'rss', feed: 'https://www.chinanews.com.cn/rss/scroll-news.xml', home: 'https://www.chinanews.com.cn/' },
  { id: 'wallstreetcn', cat: 'news', name: '华尔街见闻', char: '华', color: '#d0021b', sub: '热门资讯', cid: 'G2me3ndwjq', home: 'https://wallstreetcn.com/' },
  { id: 'bili', cat: 'fun', name: '哔哩哔哩', char: 'B', color: '#fb7299', sub: '全站日榜', cid: '74KvxwokxM', home: 'https://www.bilibili.com/v/popular/rank/all' },
  { id: 'douyin', cat: 'fun', name: '抖音热点', char: '抖', color: '#fe2c55', sub: '热门视频榜', cid: 'DpQvNABoNE', home: 'https://www.douyin.com/hot' },
  { id: 'douban', cat: 'fun', name: '豆瓣电影', char: '豆', color: '#42bd56', sub: '新片榜', api: 'douban', home: 'https://movie.douban.com/chart' },
  { id: 'hupu', cat: 'fun', name: '虎扑步行街', char: '虎', color: '#c7232c', sub: '步行街热帖', cid: 'G47o8weMmN', home: 'https://bbs.hupu.com/all-gambia' },
  { id: 'weread', cat: 'fun', name: '微信读书', char: '读', color: '#00a99d', sub: '总榜', cid: '4KvxEX0dkx', home: 'https://weread.qq.com/' },
  { id: 'dongqiudi', cat: 'fun', name: '懂球帝', char: '球', color: '#16a34a', sub: '足球热点榜', cid: 'n3moBE1eN5', home: 'https://www.dongqiudi.com/' },
  { id: 'kuaishou', cat: 'fun', name: '快手', char: '快', color: '#ff5000', sub: '快手热榜', cid: 'MZd7PrPerO', home: 'https://www.kuaishou.com/' },
  { id: 'maoyan', cat: 'fun', name: '猫眼电影', char: '猫', color: '#ef4238', sub: '电影热度榜', cid: '9JndkpJe3V', home: 'https://www.maoyan.com/' },
  { id: 'imdb', cat: 'fun', name: 'IMDb', char: 'IMDb', color: '#f5c518', sub: 'Most Popular 影视榜', cid: 'VaobbkqoAj', home: 'https://www.imdb.com/chart/moviemeter/' },
]

function hotFail(message, status = 502, code = 'hot_upstream') {
  const err = new Error(message)
  err.status = status
  err.code = code
  err.hot = true
  return err
}

export function hotCatalog() {
  return {
    categories: HOT_CATEGORIES.map(c => ({ ...c })),
    sources: HOT_SOURCES.map(publicSource),
    attribution: { name: '今日热榜', url: HOTBOARD_HOME },
    ttlMs: HOT_CACHE_TTL_MS,
  }
}

function publicSource(source) {
  const out = { id: source.id, cat: source.cat, name: source.name, char: source.char, color: source.color, sub: source.sub, home: source.home }
  if (source.region) out.region = source.region
  if (source.regions) out.regions = source.regions.map(r => ({ ...r }))
  return out
}

function shanghaiDateStamp(now = Date.now()) {
  const date = new Date(now)
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
    const pick = type => parts.find(p => p.type === type)?.value ?? ''
    const stamp = `${pick('year')}${pick('month')}${pick('day')}`
    if (/^\d{8}$/.test(stamp)) return stamp
  } catch {
    // 环境没有完整时区数据时退回固定 UTC+8
  }
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000)
  return `${shifted.getUTCFullYear()}${String(shifted.getUTCMonth() + 1).padStart(2, '0')}${String(shifted.getUTCDate()).padStart(2, '0')}`
}

function xSearchUrl(title) {
  return `https://x.com/search?q=${encodeURIComponent(title)}&src=trend_click&f=top`
}

function buildSourceUrl(source, region, now) {
  if (source.cid) {
    return `https://api.codelife.cc/api/top/list?lang=cn&id=${encodeURIComponent(source.cid)}&_=${now}`
  }
  switch (source.api) {
    case 'sina-hot':
      return `https://top.news.sina.com.cn/ws/GetTopDataList.php?top_type=day&top_cat=www_www_all_suda_suda&top_time=${shanghaiDateStamp(now)}&top_show_num=50&top_order=DESC&js_var=all_1_data`
    case 'netease':
      return 'https://m.163.com/fe/api/hot/news/flow'
    case 'thepaper':
      return 'https://cache.thepaper.cn/contentapi/wwwIndex/rightSidebar'
    case 'douban':
      return 'https://movie.douban.com/j/search_subjects?type=movie&tag=%E7%83%AD%E9%97%A8&page_limit=20&page_start=0'
    case 'appstore':
      return `https://itunes.apple.com/${encodeURIComponent(region)}/rss/topfreeapplications/limit=10/json`
    case 'x':
      return `https://getdaytrends.com/${region === 'worldwide' ? '' : `${encodeURIComponent(region)}/`}`
    case 'rss':
      return source.feed
    case 'hn':
      return 'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=20'
    case 'devto':
      return 'https://dev.to/api/articles?top=7&per_page=20'
    default:
      return ''
  }
}

function loaderFor(source) {
  if (source.cid) return { accept: 'application/json, text/plain, */*', parse: parseCodelife }
  switch (source.api) {
    case 'sina-hot': return { accept: 'application/javascript, text/javascript, */*', parse: parseSinaHot }
    case 'netease': return { accept: 'application/json, */*', parse: parseNetease }
    case 'thepaper': return { accept: 'application/json, */*', parse: parseThepaper }
    case 'douban': return { accept: 'application/json, */*', parse: parseDouban }
    case 'appstore': return { accept: 'application/json, */*', parse: parseAppStore }
    case 'x': return { accept: 'text/html, */*', parse: parseTrends }
    case 'rss': return { accept: 'application/rss+xml, application/xml, text/xml, */*', parse: parseRss }
    case 'hn': return { accept: 'application/json, */*', parse: parseHackerNews }
    case 'devto': return { accept: 'application/json, */*', parse: parseDevto }
    default: return null
  }
}

/**
 * 根据来源 id 与地区规划一次上游请求：校验白名单、补全默认地区、拼出固定上游 URL。
 * @param {string} sourceId - 来源 id。
 * @param {{ region?: string, now?: number }} [options] - 地区与时间戳（用于拼 URL）。
 */
export function planHotRequest(sourceId, { region, now = Date.now() } = {}) {
  const id = String(sourceId ?? '').trim()
  const source = HOT_SOURCES.find(s => s.id === id)
  if (!source) throw hotFail('不支持的平台来源。', 400, 'hot_bad_source')
  const asked = region == null ? '' : String(region).trim()
  let resolvedRegion = null
  if (source.regions) {
    resolvedRegion = asked || source.region || source.regions[0].id
    if (!source.regions.some(r => r.id === resolvedRegion)) {
      throw hotFail('不支持的地区。', 400, 'hot_bad_region')
    }
  } else if (asked) {
    throw hotFail('这个来源不支持切换地区。', 400, 'hot_bad_region')
  }
  const loader = loaderFor(source)
  const url = loader ? buildSourceUrl(source, resolvedRegion, now) : ''
  if (!loader || !url) throw hotFail('不支持的平台来源。', 400, 'hot_bad_source')
  return { source, region: resolvedRegion, url, loader }
}

// ---------- 解析器（纯函数，坏格式返回空数组） ----------

function parseJsonSafe(text) {
  try {
    return JSON.parse(String(text ?? ''))
  } catch {
    return null
  }
}

const HOT_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  middot: '·', copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»',
}

function fromCodePointSafe(code) {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return ''
  if (code >= 0xd800 && code <= 0xdfff) return ''
  try {
    return String.fromCodePoint(code)
  } catch {
    return ''
  }
}

export function decodeEntities(text) {
  return String(text ?? '').replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, name) => {
    const lower = name.toLowerCase()
    if (lower.startsWith('#x')) return fromCodePointSafe(Number.parseInt(lower.slice(2), 16)) || match
    if (lower.startsWith('#')) return fromCodePointSafe(Number.parseInt(lower.slice(1), 10)) || match
    return Object.hasOwn(HOT_ENTITIES, lower) ? HOT_ENTITIES[lower] : match
  })
}

function stripTags(html) {
  return String(html ?? '').replace(/<[^>]*>/g, ' ')
}

function cleanInline(html) {
  return decodeEntities(stripTags(html)).replace(/\s+/g, ' ').trim()
}

function cleanXmlText(raw) {
  let s = String(raw ?? '').trim()
  s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  s = stripTags(s)
  return decodeEntities(s).replace(/\s+/g, ' ').trim()
}

export function parseCodelife(text) {
  const data = parseJsonSafe(text)?.data
  if (!Array.isArray(data)) return []
  return data.map(item => ({ title: item?.title ?? item?.name, url: item?.link ?? item?.url, hot: item?.hotValue ?? item?.hot }))
}

export function parseSinaHot(text) {
  const raw = String(text ?? '')
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return []
  const list = parseJsonSafe(raw.slice(start, end + 1))?.data
  if (!Array.isArray(list)) return []
  return list.map(item => ({ title: item?.title, url: item?.url, hot: item?.top_num }))
}

export function parseNetease(text) {
  const list = parseJsonSafe(text)?.data?.list
  if (!Array.isArray(list)) return []
  return list.map(item => ({ title: item?.title, url: item?.url ?? item?.link, hot: item?.hotValue ?? item?.hotScore ?? item?.priority }))
}

export function parseThepaper(text) {
  const list = parseJsonSafe(text)?.data?.hotNews
  if (!Array.isArray(list)) return []
  return list.map(item => {
    const contId = item?.contId
    const url = item?.link || (contId ? `https://www.thepaper.cn/newsDetail_forward_${encodeURIComponent(String(contId))}` : '')
    return { title: item?.name ?? item?.title, url, hot: item?.praiseTimes ?? item?.hotNum }
  })
}

export function parseDouban(text) {
  const list = parseJsonSafe(text)?.subjects
  if (!Array.isArray(list)) return []
  return list.map(item => ({ title: item?.title, url: item?.url, score: item?.rate }))
}

export function parseAppStore(text) {
  const raw = parseJsonSafe(text)?.feed?.entry
  const list = Array.isArray(raw) ? raw : raw ? [raw] : []
  return list.map(entry => {
    const links = Array.isArray(entry?.link) ? entry.link : entry?.link ? [entry.link] : []
    const alt = links.find(l => !l?.attributes?.rel || l.attributes.rel === 'alternate')
    const href = alt?.attributes?.href || (typeof entry?.id?.label === 'string' ? entry.id.label : '')
    return { title: entry?.['im:name']?.label ?? entry?.title?.label, url: href }
  })
}

export function parseHackerNews(text) {
  const hits = parseJsonSafe(text)?.hits
  if (!Array.isArray(hits)) return []
  return hits.map(hit => ({
    title: hit?.title,
    url: hit?.url || (hit?.objectID ? `https://news.ycombinator.com/item?id=${encodeURIComponent(hit.objectID)}` : ''),
    hot: hit?.points != null ? `${hit.points} 分` : '',
  }))
}

export function parseDevto(text) {
  const json = parseJsonSafe(text)
  if (!Array.isArray(json)) return []
  return json.map(item => {
    const path = typeof item?.path === 'string' ? item.path : ''
    const url = item?.url || (path ? `https://dev.to${path.startsWith('/') ? '' : '/'}${path}` : '')
    return {
      title: item?.title,
      url,
      hot: item?.positive_reactions_count != null ? `${item.positive_reactions_count} 赞` : '',
    }
  })
}

export function parseTrends(html) {
  const rows = String(html ?? '').match(/<tr\b[\s\S]*?<\/tr>/gi) ?? []
  const items = []
  for (const row of rows) {
    if (!/class\s*=\s*["'][^"']*\b(?:pos|main)\b[^"']*["']/i.test(row)) continue
    const cell = row.match(/<td\b[^>]*class\s*=\s*["'][^"']*\bmain\b[^"']*["'][^>]*>([\s\S]*?)<\/td>/i)
    const scope = cell ? cell[1] : row
    const anchor = scope.match(/<a\b[^>]*>([\s\S]*?)<\/a>/i)
    if (!anchor) continue
    const title = cleanInline(anchor[1])
    if (!title) continue
    const tweets = cleanInline(scope).match(/([\d.,]+\s*[KMB]?)\s*tweets?\b/i)
    items.push({ title, url: xSearchUrl(title), hot: tweets ? `${tweets[1].replace(/\s+/g, '')} 条推文` : '' })
  }
  return items
}

export function parseRss(text) {
  const xml = String(text ?? '')
  const itemBlocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? []
  const blocks = itemBlocks.length ? itemBlocks : (xml.match(/<entry\b[\s\S]*?<\/entry>/gi) ?? [])
  const items = []
  for (const block of blocks) {
    const titleMatch = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)
    const title = titleMatch ? cleanXmlText(titleMatch[1]) : ''
    let url = ''
    const linkTags = block.match(/<link\b[^>]*>/gi) ?? []
    for (const tag of linkTags) {
      const rel = tag.match(/\brel\s*=\s*["']([^"']*)["']/i)
      if (rel && rel[1].toLowerCase() !== 'alternate') continue
      const href = tag.match(/\bhref\s*=\s*["']([^"']*)["']/i)
      if (href && href[1]) {
        url = decodeEntities(href[1]).trim()
        break
      }
    }
    if (!url) {
      const textLink = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)
      if (textLink) url = cleanXmlText(textLink[1]).trim()
    }
    if (!url) {
      const guid = block.match(/<guid\b[^>]*>([\s\S]*?)<\/guid>/i)
      if (guid) {
        const candidate = cleanXmlText(guid[1]).trim()
        if (/^https?:\/\//i.test(candidate)) url = candidate
      }
    }
    items.push({ title, url })
  }
  return items
}

// ---------- 清洗与归一 ----------

function cleanTitle(value) {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!text) return ''
  const chars = Array.from(text)
  return chars.length > HOT_MAX_TITLE ? `${chars.slice(0, HOT_MAX_TITLE - 1).join('')}…` : text
}

function cleanMeta(value, max) {
  if (value == null) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? String(value).slice(0, max) : ''
  if (typeof value !== 'string') return ''
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return Array.from(text).slice(0, max).join('')
}

function cleanUrl(value) {
  const raw = String(value ?? '').trim()
  if (!raw || raw.length > HOT_MAX_URL) return ''
  if (!/^https?:\/\//i.test(raw)) return ''
  if (/[\u0000-\u001f\u007f]/.test(raw)) return ''
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    if (!parsed.hostname) return ''
    return parsed.href
  } catch {
    return ''
  }
}

export function normalizeHotItems(list) {
  const out = []
  const seen = new Set()
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || typeof raw !== 'object') continue
    const title = cleanTitle(raw.title)
    if (!title) continue
    const url = cleanUrl(raw.url)
    if (!url) continue
    const dedupe = `${title}\u0001${url}`
    if (seen.has(dedupe)) continue
    seen.add(dedupe)
    out.push({ title, url, hot: cleanMeta(raw.hot, 40), score: cleanMeta(raw.score, 20) })
    if (out.length >= HOT_MAX_ITEMS) break
  }
  return out
}

// ---------- 拉取、缓存与并发去重 ----------

const hotCache = new Map()
const hotInFlight = new Map()

export function clearHotCache() {
  hotCache.clear()
  hotInFlight.clear()
}

async function readTextLimited(res, maxBytes) {
  const cap = Math.max(1024, Number(maxBytes) || HOT_MAX_BYTES)
  const tooLarge = () => hotFail('热点来源返回内容过大，已跳过。', 502, 'hot_upstream')
  const reader = res.body && typeof res.body.getReader === 'function' ? res.body.getReader() : null
  if (reader) {
    const decoder = new TextDecoder('utf-8')
    const chunks = []
    let total = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        total += value.byteLength ?? value.length ?? 0
        if (total > cap) {
          try { await reader.cancel() } catch { /* 已中断 */ }
          throw tooLarge()
        }
        chunks.push(decoder.decode(value, { stream: true }))
      }
      chunks.push(decoder.decode())
      return chunks.join('')
    } catch (err) {
      if (err?.hot) throw err
      throw hotFail('热点数据暂时读取失败，请稍后重试。', 502, 'hot_upstream')
    }
  }
  let text
  try {
    text = typeof res.text === 'function' ? await res.text() : ''
  } catch {
    throw hotFail('热点数据暂时读取失败，请稍后重试。', 502, 'hot_upstream')
  }
  text = String(text ?? '')
  if (Buffer.byteLength(text, 'utf8') > cap) throw tooLarge()
  return text
}

async function fetchUpstream(url, { fetchImpl = fetch, accept = '*/*', timeoutMs = HOT_TIMEOUT_MS, maxBytes = HOT_MAX_BYTES } = {}) {
  let target
  try {
    target = new URL(String(url))
  } catch {
    throw hotFail('热点数据暂时读取失败，请稍后重试。', 502, 'hot_upstream')
  }
  if (target.protocol !== 'https:') throw hotFail('热点数据暂时读取失败，请稍后重试。', 502, 'hot_upstream')
  if (typeof fetchImpl !== 'function') throw hotFail('热点数据暂时读取失败，请稍后重试。', 502, 'hot_upstream')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.max(50, Number(timeoutMs) || HOT_TIMEOUT_MS))
  timer.unref?.()
  try {
    let res
    try {
      res = await fetchImpl(target.href, {
        method: 'GET',
        signal: controller.signal,
        redirect: 'follow',
        headers: { Accept: accept, 'User-Agent': HOT_USER_AGENT },
      })
    } catch (err) {
      const timedOut = controller.signal.aborted || err?.name === 'AbortError'
      throw hotFail(timedOut ? '热点来源响应超时，请稍后再试。' : '热点数据暂时读取失败，请稍后重试。', 502, 'hot_upstream')
    }
    if (!res || typeof res !== 'object') throw hotFail('热点数据暂时读取失败，请稍后重试。', 502, 'hot_upstream')
    if (!res.ok) {
      try { await res.body?.cancel?.() } catch { /* 忽略 */ }
      throw hotFail('热点来源暂时不可用，请稍后再试。', 502, 'hot_upstream')
    }
    return await readTextLimited(res, maxBytes)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 读取某个来源的热点条目，带 5 分钟内存缓存与并发去重。
 * @param {string} sourceId - 来源 id（白名单内）。
 * @param {{ fetchImpl?: Function, region?: string, refresh?: boolean, now?: Function, timeoutMs?: number, maxBytes?: number, ttlMs?: number }} [options] - 依赖与覆盖项。
 */
export async function readHotSource(sourceId, {
  fetchImpl = fetch,
  region,
  refresh = false,
  now = Date.now,
  timeoutMs = HOT_TIMEOUT_MS,
  maxBytes = HOT_MAX_BYTES,
  ttlMs = HOT_CACHE_TTL_MS,
} = {}) {
  const stamp = typeof now === 'function' ? now() : Date.now()
  const plan = planHotRequest(sourceId, { region, now: stamp })
  const key = `${plan.source.id}:${plan.region ?? ''}`
  if (!refresh) {
    const hit = hotCache.get(key)
    if (hit && stamp - hit.at < ttlMs) {
      return { source: publicSource(plan.source), region: plan.region, items: hit.items, fetchedAt: new Date(hit.at).toISOString(), cached: true }
    }
  }
  let pending = hotInFlight.get(key)
  if (!pending) {
    pending = (async () => {
      const text = await fetchUpstream(plan.url, { fetchImpl, accept: plan.loader.accept, timeoutMs, maxBytes })
      let items = []
      try {
        items = normalizeHotItems(plan.loader.parse(text))
      } catch {
        items = []
      }
      if (!items.length) throw hotFail('这个来源暂时没有可显示的热点条目。', 502, 'hot_upstream')
      const at = stamp
      hotCache.set(key, { at, items })
      while (hotCache.size > HOT_CACHE_MAX) {
        const oldest = hotCache.keys().next().value
        hotCache.delete(oldest)
      }
      return { items, at }
    })()
    hotInFlight.set(key, pending)
    pending.then(() => {}, () => {}).finally(() => {
      if (hotInFlight.get(key) === pending) hotInFlight.delete(key)
    })
  }
  const { items, at } = await pending
  return { source: publicSource(plan.source), region: plan.region, items, fetchedAt: new Date(at).toISOString(), cached: false }
}

/**
 * 处理 GET prep/hot：不带 source 返回目录，带 source 返回该来源热点。
 * @param {URL|string} url - 请求 URL 或查询串。
 * @param {{ fetchImpl?: Function }} [options] - 依赖。
 */
export async function resolveHotRequest(url, options = {}) {
  const params = url instanceof URL ? url.searchParams : new URL(String(url), 'http://local').searchParams
  const sourceId = (params.get('source') ?? '').trim()
  if (!sourceId) return hotCatalog()
  const region = (params.get('region') ?? '').trim() || undefined
  const refresh = params.get('refresh') === '1'
  return readHotSource(sourceId, { ...options, region, refresh })
}

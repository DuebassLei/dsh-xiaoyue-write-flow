// 选题雷达：把热榜条目和历史稿件做词面相似度匹配，回答「这个热点我之前写过类似的吗，那篇数据怎么样」。
// 不依赖外部分词库：中文取相邻二字组（bigram），英文取单词，Jaccard 相似度。数据不足时只列相似稿，不给结论。

const STOPWORDS = new Set([
  'the', 'and', 'for', 'you', 'your', 'that', 'this', 'with', 'from', 'are', 'was', 'not', 'but', 'have', 'has', 'had',
  '我们', '你们', '他们', '一个', '这个', '那个', '还是', '就是', '不是', '可以', '因为', '所以', '但是', '如果',
  '怎么', '什么', '为什么', '没有', '知道', '现在', '已经', '一些', '大家', '感觉', '真的',
])

const COMMON_CJK_BIGRAMS = new Set(['热搜', '热点', '微博', '知乎', '百度', '头条', '新闻', '网友'])

// 文本 → 词面集合。中文滑窗二字组，英文/数字取整词，停用词和高频模板词剔除。
export function tokenize(text) {
  const value = String(text ?? '').toLowerCase()
  const tokens = new Set()
  for (const match of value.matchAll(/[a-z0-9][a-z0-9+-]{1,}/g)) {
    if (match[0].length > 1 && !STOPWORDS.has(match[0])) tokens.add(match[0])
  }
  const cjkRuns = value.match(/[\u4e00-\u9fff]+/g) ?? []
  for (const run of cjkRuns) {
    if (run.length === 1 && !STOPWORDS.has(run)) tokens.add(run)
    for (let i = 0; i + 1 < run.length; i += 1) {
      const gram = run.slice(i, i + 2)
      if (!COMMON_CJK_BIGRAMS.has(gram) && !STOPWORDS.has(gram)) tokens.add(gram)
    }
  }
  return tokens
}

const jaccard = (a, b) => {
  if (!a.size || !b.size) return 0
  let shared = 0
  for (const token of a) if (b.has(token)) shared += 1
  return shared / (a.size + b.size - shared)
}

const formatReads = reads => {
  if (reads == null || !Number.isFinite(reads)) return '阅读未导入'
  return reads >= 10000 ? `${(reads / 10000).toFixed(1)} 万阅读` : `${reads} 阅读`
}

/**
 * 对一个热榜标题找历史相似稿。
 * articles：本地稿件（含 title/summary/publishedAt），published 集合来自 insights 报告的 {title, publishedAt, reads}。
 * 返回按相似度降序的相似稿列表；similarity 低于阈值或历史稿太少时 verdict 为空，前端只列参考不给结论。
 */
export function matchTopic({ title, articles, reportArticles = [], threshold = 0.08, minArticles = 5, limit = 3 }) {
  const queryTokens = tokenize(title)
  const candidates = (articles ?? [])
    .filter(article => !article.archivedAt)
    .map(article => {
      const tokens = tokenize([article.title, article.summary ?? ''].join('\n'))
      const similarity = jaccard(queryTokens, tokens)
      return {
        articleId: article.id,
        title: article.title,
        publishedAt: article.publishedAt ?? '',
        similarity: Number(similarity.toFixed(3)),
      }
    })
    .filter(row => row.similarity >= threshold)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit)

  const hasEnoughHistory = (articles ?? []).filter(article => !article.archivedAt).length >= minArticles

  const matches = candidates.map(row => {
    const report = (reportArticles ?? []).find(item => item.title === row.title)
    return { ...row, reads: report?.reads ?? null, readsLabel: formatReads(report?.reads ?? null) }
  })

  const best = matches[0]
  let verdict = ''
  if (best && hasEnoughHistory) {
    if (best.reads != null) {
      verdict = best.reads >= 500 ? `你写过相近的「${best.title}」，那篇 ${best.readsLabel}，这个角度可以接着写。` : `你写过相近的「${best.title}」，但只有 ${best.readsLabel}，写的话建议换个切入角度。`
    } else {
      verdict = `你写过相近的「${best.title}」，导入公众号数据报告后可以对比阅读表现。`
    }
  }

  return { matches, verdict, hasEnoughHistory }
}

/**
 * 给一整面热榜条目批量匹配。条目太多时逐条跑即可（词面相似度计算量很小），只保留有结果的条目。
 */
export function buildRadar({ items = [], articles, reportArticles, options = {} }) {
  const radar = {}
  for (const item of items) {
    const result = matchTopic({ title: item?.title ?? '', articles, reportArticles, ...options })
    if (result.matches.length) radar[item.url ?? item.title] = result
  }
  return radar
}
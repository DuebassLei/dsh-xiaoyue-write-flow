// 二级标题（##）内容驱动英文副标题：解析、清洗、提取各小节上下文、回填与生成规则。
// 排版引擎 vendor/layout/layout.js 原生支持 `## 中文标题 | ENGLISH · KEYWORDS`，
// 且 src/layout.js 的 detectionText 会自动剥离 `| [A-Za-z0-9 &·'.-]+`，不影响朱雀检测。
import { plainOf } from './article.js'

const H2_RE = /^##[ \t]+(.+?)[ \t]*#*$/
const MAX_SECTION_EXCERPT = 500
const MAX_SUBTITLE_LENGTH = 44
const GENERIC_PLACEHOLDER_RE = /^(?:PART|SECTION|CHAPTER|STEP|ITEM|TOPIC)\s*(?:\d+|[IVXLCDM]+)?$/i

export const SECTION_SUBTITLE_RULES = `# 本次输出要求：为文章每个二级标题（##）生成内容驱动的英文副标题

你会收到文章标题，以及按顺序列出的每个二级标题（##）及其对应的正文节选。
请根据**每一节实际讲的内容**，为每个二级标题提炼一条简短的英文关键词副标题，用来替代排版里千篇一律的 \`PART 01\` / \`PART 02\`。

严格规则：
1. 只输出一个 JSON 对象，不要任何解释、前言或多余文字：
   {"items":[{"index":1,"subtitle":"LAUNCH · DISTRIBUTION"},{"index":2,"subtitle":"COST · CREATIVE ITERATION"}]}
2. \`items\` 必须覆盖输入里给出的全部 \`index\`，按原序号返回。
3. 每条 \`subtitle\` 必须是**全大写英文**，由 **1 到 2 个简短核心词组**组成；若为 2 个词组，用 \` · \`（空格 + 中圆点 + 空格）连接，例如：
   - \`LAUNCH · DISTRIBUTION\`
   - \`COST · CREATIVE ITERATION\`
   - \`PLATFORM · CREATOR ECOSYSTEM\`
   - \`COMPILE · KNOWLEDGE GRAPH\`
   - \`WORKFLOW · AUTOMATION\`
4. 总长度控制在 10～32 个字符（最多不超过 40 字符），避免在手机公众号标题里折行。
5. 只使用 ASCII 英文字母、数字、空格、\`&\`、\`-\`、\`'\` 和 \` · \`；**禁止**出现中文、书名号、冒号、斜杠、竖线、emoji。
6. 必须紧扣该节核心内容与具体概念，**禁止**输出 \`PART 01\`、\`SECTION 1\`、\`CHAPTER 1\` 这类固定编号，尽量避免 \`OVERVIEW\`、\`SUMMARY\`、\`INTRODUCTION\`、\`CONCLUSION\`、\`KEY TAKEAWAY\` 等泛泛套话。
7. 同一篇文章内，不同小节的英文关键词尽量不要重复，体现章节递进感。`

/**
 * 解析单行二级标题块。非单行或非 `## ` 开头返回 null。
 * @param {string} text
 * @returns {{ title: string, subtitle: string } | null}
 */
export function parseH2Block(text) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n').trim()
  if (!source || source.includes('\n')) return null
  const match = H2_RE.exec(source)
  if (!match) return null
  const raw = match[1].trim()
  if (!raw) return null
  const pipe = raw.indexOf('|')
  if (pipe === -1) return { title: raw, subtitle: '' }
  const title = raw.slice(0, pipe).trim()
  const subtitle = raw.slice(pipe + 1).trim()
  if (!title) return null
  return { title, subtitle }
}

/**
 * 清洗模型返回的英文副标题，保证全大写、分隔符统一且满足排版与朱雀清洗字符集 `[A-Za-z0-9 &·'.-]`。
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeSectionSubtitle(raw) {
  if (typeof raw !== 'string') return ''
  let text = raw
    .replace(/\r?\n/g, ' ')
    .replace(/^[\s"'`“”‘’「」【】\[\]()|]+|[\s"'`“”‘’「」【】\[\]()|]+$/g, '')
    .trim()
  if (!text) return ''

  // 统一多种分隔符为中圆点，再过滤到允许字符集
  text = text
    .replace(/\s*[|/•·∙・—–,;、]+\s*/g, ' · ')
    .replace(/[^A-Za-z0-9 &·'.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const parts = text
    .split(/\s*·\s*/)
    .map(part => part.replace(/^[-.'&\s]+|[-.'&\s]+$/g, '').replace(/\s+/g, ' ').trim())
    .filter(part => part && /[A-Za-z0-9]/.test(part) && !GENERIC_PLACEHOLDER_RE.test(part))

  if (!parts.length) return ''

  const picked = []
  for (const part of parts.slice(0, 2)) {
    const upper = part.toUpperCase()
    const candidate = picked.length ? `${picked.join(' · ')} · ${upper}` : upper
    if (candidate.length <= MAX_SUBTITLE_LENGTH) {
      picked.push(upper)
    } else if (!picked.length) {
      picked.push(trimWords(upper, MAX_SUBTITLE_LENGTH))
    }
  }

  const joined = picked.filter(Boolean).join(' · ')
  if (!joined || GENERIC_PLACEHOLDER_RE.test(joined)) return ''
  return joined
}

function trimWords(text, limit) {
  if (text.length <= limit) return text
  const cut = text.slice(0, limit)
  const lastSpace = cut.lastIndexOf(' ')
  const trimmed = (lastSpace >= 8 ? cut.slice(0, lastSpace) : cut).replace(/[-.'&\s]+$/, '')
  return trimmed
}

/**
 * 保留二级标题原有中文主标题，替换为新的英文副标题。
 * @param {string} blockText
 * @param {string} rawSubtitle
 * @returns {string | null}
 */
export function formatH2WithSubtitle(blockText, rawSubtitle) {
  const parsed = parseH2Block(blockText)
  if (!parsed) return null
  const subtitle = normalizeSectionSubtitle(rawSubtitle)
  if (!subtitle) return null
  return `## ${parsed.title} | ${subtitle}`
}

/**
 * 统计文章里二级标题及其副标题覆盖情况。
 * @param {Array<{text: string}>} blocks
 * @returns {{ total: number, withSubtitle: number, missing: number }}
 */
export function summarizeH2Subtitles(blocks = []) {
  let total = 0
  let withSubtitle = 0
  for (const block of blocks) {
    const parsed = parseH2Block(block?.text)
    if (!parsed) continue
    total += 1
    if (parsed.subtitle) withSubtitle += 1
  }
  return { total, withSubtitle, missing: total - withSubtitle }
}

/**
 * 提取文章全部二级标题及每个小节对应的正文摘录，供模型结合上下文提炼英文副标题。
 * @param {{ title?: string, blocks?: Array<{ id?: string, text: string }> }} article
 */
export function extractH2Sections(article) {
  const blocks = Array.isArray(article?.blocks) ? article.blocks : []
  const sections = []
  for (let i = 0; i < blocks.length; i += 1) {
    const parsed = parseH2Block(blocks[i]?.text)
    if (!parsed) continue
    sections.push({
      index: sections.length + 1,
      blockIndex: i,
      blockId: blocks[i].id ?? null,
      title: parsed.title,
      subtitle: parsed.subtitle,
      excerpt: '',
    })
  }
  for (let s = 0; s < sections.length; s += 1) {
    const start = sections[s].blockIndex + 1
    const end = s + 1 < sections.length ? sections[s + 1].blockIndex : blocks.length
    const chunks = []
    let length = 0
    for (let i = start; i < end && length < MAX_SECTION_EXCERPT; i += 1) {
      const snippet = plainOf(blocks[i]?.text ?? '').replace(/\s+/g, ' ').trim()
      if (!snippet) continue
      const remaining = MAX_SECTION_EXCERPT - length
      const piece = snippet.length > remaining ? `${snippet.slice(0, Math.max(0, remaining - 1))}…` : snippet
      chunks.push(piece)
      length += piece.length + 1
    }
    sections[s].excerpt = chunks.join('\n')
  }
  return sections
}

/**
 * 构造发给模型的用户提示词。
 * @param {{ title?: string, topic?: string }} article
 * @param {ReturnType<typeof extractH2Sections>} sections
 */
export function buildSectionSubtitlePrompt(article, sections) {
  const header = [
    `# 文章标题`,
    article?.title || article?.topic || '（未命名文章）',
    '',
    `# 待生成英文副标题的二级标题（共 ${sections.length} 节）`,
  ]
  const body = sections.map(section => {
    const lines = [`## [${section.index}] ${section.title}`]
    if (section.subtitle) lines.push(`当前副标题：${section.subtitle}`)
    if (section.excerpt) lines.push(`本节正文摘录：\n${section.excerpt}`)
    return lines.join('\n')
  })
  return `${header.join('\n')}\n\n${body.join('\n\n')}`
}

/**
 * 解析模型返回的 JSON，按序号（或标题）提取合法副标题映射。
 * @param {any} parsed
 * @param {ReturnType<typeof extractH2Sections>} sections
 * @returns {Map<number, string>} key 为 1-based section index
 */
export function extractSubtitleMap(parsed, sections) {
  const rows = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.items)
      ? parsed.items
      : Array.isArray(parsed?.subtitles)
        ? parsed.subtitles
        : []
  const validIndexes = new Set(sections.map(s => s.index))
  const byTitle = new Map(sections.map(s => [s.title.trim(), s.index]))
  const result = new Map()

  rows.forEach((row, pos) => {
    if (typeof row === 'string') {
      const idx = pos + 1
      const sub = normalizeSectionSubtitle(row)
      if (validIndexes.has(idx) && sub && !result.has(idx)) result.set(idx, sub)
      return
    }
    if (!row || typeof row !== 'object') return
    const sub = normalizeSectionSubtitle(row.subtitle ?? row.sub ?? row.english ?? row.label ?? '')
    if (!sub) return
    let idx = Number.isInteger(row.index) ? row.index : Number.parseInt(String(row.index ?? ''), 10)
    if (!validIndexes.has(idx) && typeof row.title === 'string') {
      idx = byTitle.get(row.title.trim()) ?? -1
    }
    if (!validIndexes.has(idx) && rows.length === sections.length) {
      idx = pos + 1
    }
    if (validIndexes.has(idx) && !result.has(idx)) {
      result.set(idx, sub)
    }
  })

  return result
}

/**
 * 把副标题映射应用到文章的二级标题块上（就地修改），不改动中文主标题和其他段落。
 * 传入抓取提示词时的 sourceSections 时优先按 blockId 对齐，避免并发改动错位。
 * @param {{ blocks: Array<{ id?: string, text: string, prev?: string, check?: any }> }} article
 * @param {Map<number, string>} subtitleMap
 * @param {ReturnType<typeof extractH2Sections>} [sourceSections]
 * @returns {{ total: number, matched: number, updated: number }}
 */
export function applyH2Subtitles(article, subtitleMap, sourceSections = null) {
  const currentSections = extractH2Sections(article)
  const byBlockId = new Map()
  if (Array.isArray(sourceSections)) {
    for (const section of sourceSections) {
      const sub = subtitleMap.get(section.index)
      if (section.blockId && sub) byBlockId.set(section.blockId, sub)
    }
  }
  let matched = 0
  let updated = 0
  for (const section of currentSections) {
    const nextSub = (section.blockId && byBlockId.get(section.blockId)) ?? subtitleMap.get(section.index)
    if (!nextSub) continue
    matched += 1
    const block = article.blocks[section.blockIndex]
    const formatted = formatH2WithSubtitle(block.text, nextSub)
    if (!formatted || formatted === block.text) continue
    block.prev = block.text
    block.text = formatted
    block.check = null
    updated += 1
  }
  return { total: currentSections.length, matched, updated }
}

// 正文真人句法指纹统计：对照标杆人工样本量化逗句比、冒号/直角引号密度与段落呼吸节奏。
export const SYNTAX_THRESHOLDS = {
  commaToPeriodRatioMin: 2.0,
  colonsPer1kMax: 1.5,
  cornerQuotesPer1kMax: 0.8,
  singleClauseParaPctMax: 15,
  multiCommaParaPctMin: 32,
}

const round1 = value => Math.round(value * 10) / 10
const round2 = value => Math.round(value * 100) / 100

/**
 * 对清洗后的纯正文做句法指纹体检。
 * @param {string} plainText - 清洗后的纯文本。
 * @returns {{paras: number, chars: number, avgParaLen: number, commaToPeriodRatio: number, colonsPer1k: number, cornerQuotesPer1k: number, singleClauseParaPct: number, multiCommaParaPct: number, warnings: string[]}}
 */
export function analyzeSyntaxMetrics(plainText) {
  const rawLines = String(plainText ?? '')
    .replace(/\r\n?/g, '\n')
    .split(/\n+/)
    .map(line => line.trim())
    .filter(Boolean)

  // 跳过没有标点的纯短标题行（如文章主标题、小节标题），避免把标题误算成无逗号单句段
  const lines = rawLines.filter((line, idx) => {
    if (idx === 0 && !/[。！？，；：]/.test(line) && line.length <= 45) return false
    if (!/[。！？，；：,.!?;:]/.test(line) && line.length <= 24) return false
    return true
  })

  if (!lines.length) {
    return {
      paras: 0,
      chars: 0,
      avgParaLen: 0,
      commaToPeriodRatio: 0,
      colonsPer1k: 0,
      cornerQuotesPer1k: 0,
      singleClauseParaPct: 0,
      multiCommaParaPct: 0,
      warnings: [],
    }
  }

  let chars = 0
  let commas = 0
  let periods = 0
  let colons = 0
  let cornerQuotes = 0
  let singleClauseParas = 0
  let multiCommaParas = 0

  for (const line of lines) {
    chars += line.length
    const c = (line.match(/，/g) || []).length
    const p = (line.match(/。/g) || []).length
    commas += c
    periods += p
    colons += (line.match(/：/g) || []).length
    cornerQuotes += (line.match(/「/g) || []).length
    if (c === 0 && p <= 1) singleClauseParas += 1
    if (c >= 3) multiCommaParas += 1
  }

  const paras = lines.length
  const safeChars = Math.max(1, chars)
  const commaToPeriodRatio = round2(commas / Math.max(1, periods))
  const colonsPer1k = round1((colons / safeChars) * 1000)
  const cornerQuotesPer1k = round1((cornerQuotes / safeChars) * 1000)
  const singleClauseParaPct = round1((singleClauseParas / paras) * 100)
  const multiCommaParaPct = round1((multiCommaParas / paras) * 100)
  const avgParaLen = round1(chars / paras)

  const warnings = []
  if (commaToPeriodRatio < SYNTAX_THRESHOLDS.commaToPeriodRatioMin) {
    warnings.push(`逗句比偏低（${commaToPeriodRatio}，建议 ≥ ${SYNTAX_THRESHOLDS.commaToPeriodRatioMin}）：句子切得太碎，像精修文案短句，把因果和动作改用逗号顺着呼吸接起来`)
  }
  if (colonsPer1k > SYNTAX_THRESHOLDS.colonsPer1kMax) {
    warnings.push(`冒号密度偏高（${colonsPer1k}/千字，建议 ≤ ${SYNTAX_THRESHOLDS.colonsPer1kMax}）：把正文里的叙述冒号改成「，就是」「也就是」「比如」`)
  }
  if (cornerQuotesPer1k > SYNTAX_THRESHOLDS.cornerQuotesPer1kMax) {
    warnings.push(`直角引号「」偏多（${cornerQuotesPer1k}/千字，建议 ≤ ${SYNTAX_THRESHOLDS.cornerQuotesPer1kMax}）：日常按钮、菜单和普通概念直接裸写，别全框起来`)
  }
  if (singleClauseParaPct > SYNTAX_THRESHOLDS.singleClauseParaPctMax) {
    warnings.push(`无逗号急停单句段过多（${singleClauseParaPct}%，建议 ≤ ${SYNTAX_THRESHOLDS.singleClauseParaPctMax}%）：减少剧本式独句急停，合并进相邻叙事段`)
  }
  if (multiCommaParaPct < SYNTAX_THRESHOLDS.multiCommaParaPctMin) {
    warnings.push(`长呼吸段（≥3 逗号）占比偏低（${multiCommaParaPct}%，建议 ≥ ${SYNTAX_THRESHOLDS.multiCommaParaPctMin}%）：多写像朋友聊天那样一口气说清来龙去脉的连贯段落`)
  }

  return {
    paras,
    chars,
    avgParaLen,
    commaToPeriodRatio,
    colonsPer1k,
    cornerQuotesPer1k,
    singleClauseParaPct,
    multiCommaParaPct,
    warnings,
  }
}

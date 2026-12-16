// 质检轮次对照：上一轮到这一轮变好了多少。只比同一口径（PDF 或 API）的人工占比。

const RISE_MIN = 1
const LINE_ALL_PASS = '这一篇，读起来是你自己了。'
const LINE_RISING = '这一轮，读起来更像你了。'

const humanOf = overall => (Number.isFinite(overall?.human) ? overall.human : null)

/**
 * 还剩几段取检测那一刻的 zhuque.flagged：事后点保留或一键处理不算重测，不能因此说「全部通过」。
 * @param {object | undefined} zhuque - article.zhuque
 * @returns {null | { fromRound: number, toRound: number, human: { from: number, to: number } | null, rising: boolean, recovered: number, remaining: number, unmatched: number, line: string }}
 */
export function qualityProgress(zhuque) {
  const previous = zhuque?.previous
  if (!(zhuque?.round >= 2) || !previous) return null
  const from = humanOf(previous.overall)
  const to = humanOf(zhuque.overall)
  const human = previous.source === zhuque.source && from !== null && to !== null ? { from, to } : null
  const recovered = zhuque.recovered ?? 0
  const remaining = zhuque.flagged ?? 0
  if (!human && !recovered) return null
  const rising = Boolean(human) && human.to - human.from >= RISE_MIN
  // 对不上的段没下结论，不能说全部通过。
  const unmatched = zhuque.unmatched ?? 0
  const allPass = remaining === 0 && unmatched === 0
  const line = allPass && (rising || recovered > 0) ? LINE_ALL_PASS : rising ? LINE_RISING : ''
  return { fromRound: previous.round, toRound: zhuque.round, human, rising, recovered, remaining, unmatched, line }
}

const SEAL_FIRST = '一稿过'
const SEAL_FULL = '全文人工'
const CELEBRATED_KEY = 'dsh-xiaoyue-write-flow:qprog-celebrated:v1'

/**
 * 过关分两档。大档：0 段标红且段段都对上（旧稿没记 unmatched 时宁可不夸）；上一轮已经全过的只静态显示印章。
 * 小档：人工特征涨了，或有段从标红修好。
 * @returns {null | { tier: 'rise' | 'full', seal: string | null, celebrate: boolean, line: string }}
 */
export function qualityMilestone(zhuque) {
  if (!(zhuque?.round >= 1)) return null
  if (zhuque.flagged === 0 && zhuque.unmatched === 0) {
    const previous = zhuque.previous
    return {
      tier: 'full',
      seal: zhuque.round === 1 ? SEAL_FIRST : SEAL_FULL,
      celebrate: !(previous && previous.flagged === 0 && previous.unmatched === 0),
      line: LINE_ALL_PASS,
    }
  }
  const progress = qualityProgress(zhuque)
  if (!progress?.rising && !progress?.recovered) return null
  // 有对不上的段不庆祝；没有文案可写（只修好段、占比没涨）也不庆祝，免得什么都没播却记成庆祝过。
  const celebrate = !(zhuque.unmatched > 0) && Boolean(progress.line)
  return { tier: 'rise', seal: null, celebrate, line: progress.line }
}

/** 质检面板顶上那句结论。对不上的段没下结论，不能说都通过了。 */
export function qualityVerdict({ flagCount, retestCount, zhuque }) {
  if (flagCount) return `${flagCount} 段待处理`
  if (retestCount) return `${retestCount} 段待复测`
  if (!zhuque?.round) return '还没检测'
  if (zhuque.unmatched > 0) return `还有 ${zhuque.unmatched} 段没对上，复测一次`
  return '这一轮都通过了'
}

const storeOf = storage => storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)

function readCelebrated(storage) {
  try {
    const parsed = JSON.parse(storeOf(storage)?.getItem(CELEBRATED_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** 这次检测结果（按 lastAt 认）是否已经庆祝过。 */
export function hasCelebrated(articleId, lastAt, storage) {
  return Boolean(articleId && lastAt) && readCelebrated(storage)[articleId] === lastAt
}

/** 记下这次检测已经庆祝过；每篇只留最新一次。存储不可用时静默跳过。 */
export function markCelebrated(articleId, lastAt, storage) {
  if (!articleId || !lastAt) return
  const map = readCelebrated(storage)
  map[articleId] = lastAt
  try {
    storeOf(storage)?.setItem(CELEBRATED_KEY, JSON.stringify(map))
  } catch {
    // 隐私模式或存储受限：最多下次重播一次
  }
}

/**
 * 开播前的阶段：能播就先 pending，等真正看得见再播；不在这里记成庆祝过（看见了才算）。
 * 没有 IntersectionObserver、减少动态、不该庆祝或已经庆祝过：直接终态。
 * @returns {'pending' | 'done'}
 */
export function initialPhase({ articleId, lastAt, milestone, reducedMotion, canObserve, storage }) {
  const play = Boolean(milestone?.celebrate) && canObserve && !reducedMotion && !hasCelebrated(articleId, lastAt, storage)
  return play ? 'pending' : 'done'
}

/** 数字只在人工占比上升时滚；靠修好段数进的小档，占比可能是降的，不能庆祝着往下滚。 */
export function shouldCount(progress) {
  return Boolean(progress?.rising)
}

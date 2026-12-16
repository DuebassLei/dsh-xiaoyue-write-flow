// 朱雀过关时刻：进步了数字滚动、墨线写出；全文人工再落一枚小朱印。每次检测只庆祝一次。
import React from 'react'
import { AnimatedNumber, prefersReducedMotion } from './motion.jsx'
import { initialPhase, markCelebrated, qualityMilestone, qualityProgress, shouldCount } from './quality-progress-model.js'
import { isCraftSoundOptedIn, playStampThud } from './sound-craft.js'

const COUNT_MS = 600
const INK_MS = 400

export function QualityMoment({ articleId, zhuque }) {
  const progress = qualityProgress(zhuque)
  const milestone = qualityMilestone(zhuque)
  // 质检面板切走只是隐藏（display:none），再显示时 CSS 动画会重播；所以等真正看得见才开播，播完摘掉 class。
  const [phase, setPhase] = React.useState(() => initialPhase({
    articleId,
    lastAt: zhuque.lastAt,
    milestone,
    reducedMotion: prefersReducedMotion(),
    canObserve: typeof IntersectionObserver !== 'undefined',
  }))
  const human = progress?.human
  const counting = phase !== 'done' && shouldCount(progress)
  const [shown, setShown] = React.useState(counting ? human.from : human?.to)
  const sealAt = (counting ? COUNT_MS : 0) + INK_MS
  const rootRef = React.useRef(null)

  React.useEffect(() => {
    if (phase !== 'pending' || !rootRef.current) return undefined
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setPhase('active')
    })
    observer.observe(rootRef.current)
    return () => observer.disconnect()
  }, [phase])

  React.useEffect(() => {
    if (phase !== 'active') return undefined
    markCelebrated(articleId, zhuque.lastAt)
    if (counting) setShown(human.to)
    const timers = [setTimeout(() => setPhase('done'), sealAt + 400)]
    if (milestone?.tier === 'full' && isCraftSoundOptedIn()) timers.push(setTimeout(playStampThud, sealAt + 120))
    return () => timers.forEach(clearTimeout)
  }, [phase])

  if (!progress && !milestone) return null
  const line = milestone?.line || progress?.line
  return (
    <div ref={rootRef} className={`ws-qprog${phase === 'done' ? '' : phase === 'active' ? ' is-celebrating' : ' is-pending'}`} style={{ '--qprog-ink-delay': `${counting ? COUNT_MS : 0}ms`, '--qprog-seal-delay': `${sealAt}ms` }}>
      {progress ? (
        <p className="ws-qprog-row">
          <span>第 {progress.fromRound} → {progress.toRound} 轮</span>
          {human ? (
            <span className={progress.rising ? 'is-rising' : ''}>人工特征 <s>{human.from}%</s> → <b><AnimatedNumber value={shown} duration={COUNT_MS} />%</b></span>
          ) : null}
          <span>
            {progress.recovered ? `修好 ${progress.recovered} 段 · ` : ''}
            {progress.remaining ? `还剩 ${progress.remaining} 段` : progress.unmatched ? `${progress.unmatched} 段没对上` : '全部通过'}
          </span>
        </p>
      ) : null}
      {line || milestone?.seal ? (
        <p className="ws-qprog-line">
          <span>{line}</span>
          {milestone?.seal ? <span className="ws-qseal" aria-label={`印：${milestone.seal}`}>{milestone.seal}</span> : null}
        </p>
      ) : null}
    </div>
  )
}

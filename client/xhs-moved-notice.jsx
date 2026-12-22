// client/xhs-moved-notice.jsx
// 一稿多发 · 小红书：这篇的卡片已是一件贴图作品。整块居中，给封面扇面、标题、页数和打开入口。
import React from 'react'
import { NewspicMiniArtboard, formatRelativeDate, parseRunPayload } from './newspic-gallery.jsx'
import { fetchNewspicRunPreview, fetchNewspicWorkBrief, openNewspicWork, setState, toast } from './state.js'

const SHEET_WIDTH = 188

export function XhsMovedNoticeView({ work = null, payload = null, brand = null, loading = false, missing = false, onOpen }) {
  const cards = Array.isArray(payload?.cards) ? payload.cards.slice(0, 3) : []
  const pageCount = Array.isArray(payload?.cards) ? payload.cards.length : 0
  const updated = formatRelativeDate(work?.updatedAt)
  const meta = [pageCount ? `${pageCount} 页` : '', updated ? `更新于 ${updated}` : ''].filter(Boolean).join(' · ')
  const sheets = cards.length ? cards : [null, null, null]
  return (
    <section className="ws-xhs-moved" aria-label="小红书卡片已移到贴图">
      <div className="ws-xhs-moved-inner">
        {missing ? null : (
          <div className={`ws-xhs-moved-fan${loading ? ' is-loading' : ''}`} aria-hidden="true">
            {sheets.map((card, i) => (
              <div key={card?.id ?? i} className={`ws-xhs-moved-sheet is-${i}`}>
                {card ? (
                  <NewspicMiniArtboard payload={payload} cardIndex={i} author={brand?.author || ''} palette={brand?.palette || null} scale={SHEET_WIDTH / 1080} />
                ) : null}
              </div>
            ))}
          </div>
        )}
        <span className="ws-xhs-moved-eyebrow">小红书卡片 · 已移到贴图</span>
        <h2 className="ws-xhs-moved-title">{missing ? '对应的贴图作品找不到了' : (work?.title || (loading ? '正在找到这件作品…' : '贴图作品'))}</h2>
        {meta && !missing ? <span className="ws-xhs-moved-meta">{meta}</span> : null}
        <p className="ws-xhs-moved-desc">
          {missing
            ? '它可能已被删除。去贴图作品库看看，或从那里重新为这篇做一套。'
            : '这篇的小红书卡片现在是一件贴图作品：改文案、换风格、管理版本和推送，都在「贴图」里完成。'}
        </p>
        <button type="button" className="ws-btn is-primary ws-xhs-moved-open" onClick={onOpen}>
          {missing ? '去贴图作品库' : '在贴图中打开'}
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M3.5 8h9M9 4.5 12.5 8 9 11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
    </section>
  )
}

export function XhsMovedNotice({ workId, brand }) {
  const [state, setLocal] = React.useState({ loading: true, missing: false, work: null, payload: null })
  React.useEffect(() => {
    let cancelled = false
    setLocal({ loading: true, missing: false, work: null, payload: null })
    fetchNewspicWorkBrief(workId)
      .then(async work => {
        if (cancelled) return
        if (!work) { setLocal({ loading: false, missing: true, work: null, payload: null }); return }
        setLocal(prev => ({ ...prev, work }))
        const run = await fetchNewspicRunPreview(work.id, work.activeRunId, work.updatedAt)
        if (!cancelled) setLocal({ loading: false, missing: false, work, payload: parseRunPayload(run) })
      })
      .catch(err => {
        if (!cancelled) setLocal({ loading: false, missing: err?.status === 404, work: null, payload: null })
      })
    return () => { cancelled = true }
  }, [workId])
  const open = async () => {
    setState({ module: 'newspic' })
    if (state.missing) return
    await openNewspicWork(workId).catch(err => toast(err?.message || '打开作品失败', true))
  }
  return <XhsMovedNoticeView {...state} brand={brand} onOpen={() => void open()} />
}

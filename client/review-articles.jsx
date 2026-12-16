// 复盘页「本期文章」：整行列表，点行就地展开诊断（三环节 + 下一篇试试 + 标签）。
import React from 'react'
import { ArticleReview, LessonShelf, useLessons } from './article-review.jsx'
import { DraftPickerDialog } from './draft-picker.jsx'
import { diagnoseArticle } from './article-score.js'
import { HOOKS, HOOK_IDS } from '../src/article.js'
import { mutateGrowth, setInsightHook, useStudio } from './state.js'
import { SlidingTabs } from './motion.jsx'
import { STAGE_ACTIONS, scoreFeedback, verdictLabel } from './review-model.js'

const fmt = n => Number(n ?? 0).toLocaleString('zh-CN')
const formatShare = value => new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 }).format(value)
const shortDate = d => (d ? d.slice(5).replace('-', '/') : '')

export function HookSelect({ row }) {
  return (
    <label className="ws-review-hook" title={row.hookSource === 'draft' ? '钩子来自稿件，改这里会覆盖' : '手动标注钩子'}>
      <select value={row.hook ?? ''} onChange={e => setInsightHook(row.key, e.target.value || null)} aria-label={`给《${row.title}》标钩子`}>
        <option value="">未记录</option>
        {HOOK_IDS.map(id => <option key={id} value={id}>{id} · {HOOKS[id]}</option>)}
      </select>
    </label>
  )
}

// 「下一篇试试」：卡在哪一环用那一环的改法；同题材可比时再接成绩单的一句。没有卡点就不给。
function nextTry(v) {
  const action = v.stuck ? STAGE_ACTIONS[v.stuck] : null
  if (!action) return null
  const share = v.stages.find(s => s.id === 'share')
  return v.sameTopic && share?.delta != null ? `${action}${scoreFeedback(Math.sign(v.delta), Math.sign(share.delta))}` : action
}

function compareLine(v) {
  if (!['low', 'near', 'high'].includes(v.kind)) return null
  const pct = Math.round(v.delta * 100)
  const base = `比${v.sameTopic ? '同题材' : ''}中位`
  return pct === 0 ? `${base}持平` : `${base}${pct < 0 ? '低' : '高'} ${Math.abs(pct)}%`
}

function StageCells({ v }) {
  const d = v.detail
  const data = diagnoseArticle({ ...d, metrics: d.metrics ?? [], conversion: d.conversion ?? [] })
  const byId = Object.fromEntries(v.stages.map(s => [s.id, s]))
  const mid = s => s?.median == null ? null : `中位 ${formatShare(s.median)}`
  const cells = [
    { id: 'open', title: '1 · 打开', main: byId.open?.value == null ? null : formatShare(byId.open.value),
      notes: [mid(byId.open), data.delivered == null ? null : `送达 ${fmt(data.delivered)} 人`] },
    { id: 'read', title: '2 · 读下去', main: byId.read?.value == null ? null : formatShare(byId.read.value),
      notes: [mid(byId.read), data.duration == null ? null : `平均停留 ${fmt(data.duration)} 秒`] },
    { id: 'share', title: '3 · 分享与关注', main: data.shares == null && data.follows == null ? null : `${data.shares == null ? '—' : fmt(data.shares)} / ${data.follows == null ? '—' : fmt(data.follows)}`,
      notes: ['分享 / 新增关注', byId.share?.value == null ? null : `分享比例 ${formatShare(byId.share.value)}`, mid(byId.share)] },
  ]
  return <div className="ws-review-stages">
    {cells.map(c => <div key={c.id} className={`ws-review-stage${v.stuck === c.id ? ' is-stuck' : ''}`}>
      <span className="ws-review-stage-title">{c.title}</span>
      {c.main == null ? <p className="ws-review-stage-none">这份明细缺少该环节的数据</p> : <>
        <b>{c.main}</b>
        {c.notes.filter(Boolean).map(n => <small key={n}>{n}</small>)}
      </>}
    </div>)}
  </div>
}

function Diagnosis({ lessons, row, v, drafts, onOpenDetail, onImport, renderExperiment, onBringLesson }) {
  const [recording, setRecording] = React.useState(false)
  const suggestion = v.kind === 'none' || v.kind === 'partial' ? null : nextTry(v)
  const line = compareLine(v)
  return <div className="ws-review-diag">
    {v.kind === 'none' ? <div className="ws-review-diag-note">
      <p>导入这篇的单篇明细后，可以看到卡在哪一步。</p>
      <div className="ws-review-diag-actions"><button type="button" className="ws-review-btn" onClick={onImport}>导入</button></div>
    </div> : v.kind === 'partial' ? <div className="ws-review-diag-note">
      <p>这篇的单篇明细还不满发表后 7 天，满了再导入一次就能比较。</p>
      <div className="ws-review-diag-actions"><button type="button" className="ws-review-btn" onClick={() => onOpenDetail(v.detail.key)}>全部数据</button></div>
    </div> : <>
      <StageCells v={v} />
      {v.reads7 != null ? <p className="ws-review-diag-line">发表后 7 天阅读 {fmt(v.reads7)}{line ? `，${line}（中位数 ${fmt(v.median)}）` : '，暂无足够样本比较'}</p> : null}
      <div className="ws-review-diag-actions">
        <button type="button" className="ws-review-btn" onClick={() => onOpenDetail(v.detail.key)}>全部数据</button>
      </div>
    </>}
    <ArticleReview key={row.articleId ?? 'unmatched'} row={row} drafts={drafts} lessons={lessons}
      recording={recording} setRecording={setRecording} verdict={v} suggestion={suggestion}
      renderExperiment={renderExperiment} onBringLesson={onBringLesson} />
    <div className="ws-review-tags">
      <span>标题套路</span><HookSelect row={row} />
      <span className={row.banner ? '' : 'is-none'}>{row.bannerName ?? '横幅未记录'}</span>
      <span className={row.skin ? '' : 'is-none'}>{row.skinName ?? '皮肤未记录'}</span>
    </div>
  </div>
}

const NO_VERDICT = { kind: 'none', detail: null, delta: null, sameTopic: false, stages: [], stuck: null }

export function ArticleList({ status, onStatus, rows, verdicts, drafts, sort, onSort, filterGroup, onClearFilter, openKey, onToggle, onOpenDetail, onImport, renderExperiment }) {
  const lessons = useLessons()
  const draftReferences = useStudio(s => s.insights?.draftReferences ?? {})
  const pending = useStudio(s => s.pending)
  const [bringState, setBringState] = React.useState(null)
  const onBringLesson = (lesson, sourceArticleId = null) => {
    const matchedRow = sourceArticleId ? null : rows.find(r => r.key === lesson.key)
    setBringState({ lesson, sourceId: sourceArticleId ?? matchedRow?.articleId ?? null })
  }
  const pinnedDraftIds = React.useMemo(() => {
    if (!bringState?.lesson) return new Set()
    const out = new Set()
    for (const ref of Object.values(draftReferences)) {
      if (ref?.lessonId === bringState.lesson.id && ref.state === 'pinned') out.add(ref.draftId)
    }
    return out
  }, [bringState, draftReferences])
  const kindOf = row => verdicts.get(row.key)?.kind ?? 'none'
  const visible = status === 'all' ? rows : rows.filter(row => kindOf(row) === status)
  const groups = [['all', '全部', rows.length], ['low', '偏低', rows.filter(row => kindOf(row) === 'low').length],
    ['none', '缺明细', rows.filter(row => kindOf(row) === 'none').length]]
  const max = Math.max(1, ...rows.map(r => r.reads ?? 0))
  // 刚收起的那一行多留一帧内容，收起也走高度过渡。
  const lastOpen = React.useRef(openKey)
  const closing = lastOpen.current !== openKey ? lastOpen.current : null
  React.useEffect(() => { lastOpen.current = openKey })
  return <section className="ws-review-articles" aria-labelledby="ws-review-articles-title">
    <div className="ws-review-index-head">
      <h2 id="ws-review-articles-title">本期文章</h2>
      <div className="ws-review-scopes" role="group" aria-label="筛选文章">
        {groups.map(([id, name, count]) => <button key={id} type="button" aria-pressed={status === id}
          disabled={!count && status !== id && id !== 'all'} onClick={() => onStatus(id)}>{name}<b>{count}</b></button>)}
      </div>
      {filterGroup ? <button type="button" className="ws-review-chip" onClick={onClearFilter} aria-label={`取消筛选：${filterGroup.name}`}>{filterGroup.name} ✕</button> : null}
      <SlidingTabs activeKey={sort} className="ws-tabs ws-review-tabs" role="group" aria-label="排序">
        <button type="button" className={sort === 'reads' ? 'is-on' : ''} aria-pressed={sort === 'reads'} onClick={() => onSort('reads')}>按阅读</button>
        <button type="button" className={sort === 'date' ? 'is-on' : ''} aria-pressed={sort === 'date'} onClick={() => onSort('date')}>按日期</button>
      </SlidingTabs>
    </div>
    <LessonShelf lessons={lessons} onBringLesson={onBringLesson} />
    <div className="ws-review-columns" aria-hidden="true">
      <span>发表</span><span>文章标题</span><span>统计期阅读</span><span>首 7 天表现</span>
    </div>
    {visible.length ? <ul className="ws-review-rows">
      {visible.map((row, index) => {
        const v = verdicts.get(row.key) ?? NO_VERDICT
        const label = verdictLabel(v)
        const open = openKey === row.key
        const panelId = `ws-review-panel-${index}`
        return <li key={row.key} className={`ws-review-row${open ? ' is-open' : ''}`}>
          <button type="button" className="ws-review-row-btn ws-calm-row" aria-expanded={open} aria-controls={panelId} onClick={() => onToggle(open ? null : row.key)}>
            <span className="ws-review-row-date" title={row.publishedAt}>{shortDate(row.publishedAt)}</span>
            <span className="ws-review-row-title" title={row.title}>{row.title}</span>
            <span className="ws-review-row-reads" aria-label={`统计期阅读 ${fmt(row.reads)}`}>
              {fmt(row.reads)}<i aria-hidden="true"><b style={{ width: `${(row.reads ?? 0) / max * 100}%` }} /></i>
            </span>
            <span className="ws-review-row-verdict" data-kind={v.kind} title={compareLine(v) ?? undefined}>
              {label.bad ? <strong>{Math.round(v.delta * 100)}%</strong> : null}
              {label.text || '样本不足'}
            </span>
            <svg className="ws-review-chevron" aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m4 6 4 4 4-4" /></svg>
          </button>
          <div className="ws-review-expand" id={panelId}>
            <div>{open || closing === row.key ? <Diagnosis lessons={lessons} row={row} v={v} drafts={drafts} onOpenDetail={onOpenDetail} onImport={onImport} renderExperiment={renderExperiment} onBringLesson={onBringLesson} /> : null}</div>
          </div>
        </li>
      })}
    </ul> : <p className="ws-review-empty">{filterGroup || status !== 'all' ? '没有符合筛选的文章。' : '这个范围里没有文章。'}</p>}
    {bringState ? (
      <DraftPickerDialog
        purpose="target"
        lesson={bringState.lesson}
        sourceId={bringState.sourceId}
        pinnedDraftIds={pinnedDraftIds}
        drafts={drafts}
        busy={pending === 'insights/growth'}
        onSelect={draftId => mutateGrowth('reference.set', { draftId, lessonId: bringState.lesson.id, state: 'pinned' })}
        onClose={() => setBringState(null)}
      />
    ) : null}
  </section>
}

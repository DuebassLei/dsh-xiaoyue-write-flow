// 复盘页右侧「补资料」栏：把缺的资料按类型列成一条条，每条一个动作。窄屏收成一条按钮，点开展开。
import React from 'react'
import { DraftPickerDialog } from './draft-picker.jsx'
import { matchInsight, setInsightDetailTopic } from './state.js'
import { AnimatedNumber } from './motion.jsx'
import { HookSelect } from './review-articles.jsx'

const FOLD = 3
const COPY = {
  'detail-missing': ['缺单篇明细', '导入'],
  'detail-unlinked': ['没对上趋势里的文章', '关联'],
  unmatched: ['没对上稿面里的稿件', '选稿件'],
}

function TopicRow({ detail }) {
  const [topic, setTopic] = React.useState(detail.topic ?? '')
  return (
    <form className="ws-review-gaps-sub" onSubmit={event => { event.preventDefault(); if (topic.trim()) void setInsightDetailTopic(detail.key, topic.trim()) }}>
      <span title={detail.title}>{detail.title}</span>
      <input value={topic} maxLength={40} placeholder="题材" aria-label={`给《${detail.title}》填题材`} onChange={event => setTopic(event.target.value)} />
      <button type="submit" className="ws-review-gaps-act" disabled={!topic.trim()}>保存</button>
    </form>
  )
}

function Gap({ gap, drafts, onImport, onOpenDetail, onPickDraft }) {
  const [open, setOpen] = React.useState(false)
  const toggle = () => setOpen(value => !value)
  const copy = COPY[gap.type]
  let title, note, action, onAct, panel
  if (gap.type === 'topic') {
    title = `${gap.items.length} 份明细没填题材`; action = '去填'; onAct = toggle
    panel = gap.items.map(detail => <TopicRow key={detail.key} detail={detail} />)
  } else if (gap.type === 'hook') {
    title = `${gap.items.length} 篇没标标题套路`; action = '去标'; onAct = toggle
    panel = gap.items.map(row => <div className="ws-review-gaps-sub" key={row.key}><span title={row.title}>{row.title}</span><HookSelect row={row} /></div>)
  } else {
    const subject = gap.type === 'detail-unlinked' ? gap.detail : gap.row
    title = subject.title; note = copy[0]; action = copy[1]
    if (gap.type === 'detail-missing') onAct = onImport
    else if (gap.type === 'detail-unlinked') onAct = () => onOpenDetail(gap.detail.key, 'link')
    else onAct = () => onPickDraft(gap.row)
  }
  const expandable = Boolean(panel)
  return (
    <li className="ws-review-gaps-item">
      <div className="ws-review-gaps-line">
        <span className="ws-review-gaps-copy"><b title={title}>{title}</b>{note ? <small>{note}</small> : null}</span>
        <button type="button" className="ws-review-gaps-act" aria-expanded={expandable ? open : undefined} onClick={onAct}>{action}</button>
      </div>
      {expandable ? <div className="ws-review-gaps-fold" data-open={open}><div>{open ? panel : null}</div></div> : null}
    </li>
  )
}

export function GapsPanel({ gaps, drafts, pending, onImport, onOpenDetail }) {
  const [showAll, setShowAll] = React.useState(false)
  const [expanded, setExpanded] = React.useState(false)
  const [pickingRow, setPickingRow] = React.useState(null)
  const shown = showAll ? gaps : gaps.slice(0, FOLD)
  return (
    <aside id="ws-review-gaps" className={`ws-review-side ws-review-gaps${expanded ? ' is-expanded' : ''}`} aria-label="补资料" aria-busy={pending ? true : undefined}>
      {gaps.length ? <div className="ws-review-gaps-head">
        <h2>补资料 <span><AnimatedNumber value={gaps.length} /></span></h2>
        <small>补齐才能诊断</small>
      </div> : null}
      {gaps.length ? <button type="button" className="ws-review-gaps-toggle ws-calm-row" aria-expanded={expanded} aria-controls="ws-review-gaps-content" onClick={() => setExpanded(value => !value)}>
        补资料 {gaps.length}<span aria-hidden="true">›</span>
      </button> : null}
      {gaps.length ? null : <p className="ws-review-gaps-done">资料齐了</p>}
      {gaps.length ? <div className="ws-review-gaps-collapse">
        <div className="ws-review-gaps-content" id="ws-review-gaps-content">
          <ul className="ws-review-gaps-list">
            {shown.map(gap => <Gap key={`${gap.type}:${gap.row?.key ?? gap.detail?.key ?? ''}`} gap={gap} drafts={drafts} onImport={onImport} onOpenDetail={onOpenDetail} onPickDraft={setPickingRow} />)}
          </ul>
          {gaps.length > FOLD ? <button type="button" className="ws-review-gaps-more" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? '收起' : `再看 ${gaps.length - FOLD} 条`}</button> : null}
          <p className="ws-review-gaps-hint">单篇明细在公众号后台「内容分析 › 单篇」导出。阅读数是导出窗口内的合计，不是历史总阅读。</p>
        </div>
      </div> : null}
      {pickingRow ? (
        <DraftPickerDialog
          row={pickingRow}
          drafts={drafts}
          busy={pending === 'insights/match'}
          onSelect={articleId => matchInsight(pickingRow.key, articleId)}
          onAutoMatch={() => matchInsight(pickingRow.key, 'auto')}
          onClose={() => setPickingRow(null)}
        />
      ) : null}
    </aside>
  )
}

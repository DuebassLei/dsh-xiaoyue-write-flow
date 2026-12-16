// 复盘页下半部分：写作尝试列表、整体规律（规则 / 写法对比 / 哪天发更好）。
import React from 'react'
import { MIN_POOL, experimentProgress, patternProgress } from './review-model.js'
import { ReviewMethods } from './review-methods.jsx'

const fmt = n => Number(n ?? 0).toLocaleString('zh-CN')
const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const weekdayIndex = date => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7
const COMPARE = [['hook', '标题套路'], ['banner', '开头横幅'], ['skin', '正文皮肤']]

export function Experiments({ experiments, details, drafts, onOpen, renderPending, focusedExperimentId = null }) {
  if (!experiments.length) return null
  const observing = experiments.filter(item => item.result === 'observe')
  const mainList = experiments.filter(item => item.result !== 'observe')
  const renderRow = item => {
    const source = details.find(detail => detail.key === item.sourceKey)
      ?? (item.sourceArticleKey ? details.find(detail => detail.articleKey === item.sourceArticleKey) : null)
    const draft = drafts.find(row => row.id === item.draftId)
    const { status } = experimentProgress({ experiment: item, source, details, drafts })
    const body = <>
      <span className="ws-review-line-copy"><b title={item.action}>{item.action}</b><small>{draft ? `用在《${draft.title}》` : item.draftId ? '原关联稿已删除' : '还没关联稿件'}</small></span>
      <span className="ws-review-line-end">{status}</span>
    </>
    return <li key={item.id} id={`ws-review-exp-${item.id}`}>
      {source ? <button type="button" className="ws-review-line ws-calm-row" onClick={() => onOpen(source.key, 'score', null, item.id)}>{body}</button>
         : (item.sourceArticleKey || item.lessonId) && renderPending ? <details className="ws-review-diag" open={focusedExperimentId === item.id || undefined}>
          <summary className="ws-review-line">{body}</summary>
          <small>{item.sourceTitle ? `来自《${item.sourceTitle}》` : '来自收藏原句'} · 待补原稿明细</small>
          {renderPending(item)}
        </details> : <div className="ws-review-line">{body}</div>}
    </li>
  }
  const hasFocusedObserve = Boolean(focusedExperimentId && observing.some(item => item.id === focusedExperimentId))
  return (
    <section className="ws-review-section" aria-labelledby="ws-review-exps-title">
      <div className="ws-review-head">
        <h2 id="ws-review-exps-title">写作尝试 <span>{experiments.length}</span></h2>
        <span className="ws-review-head-hint">诊断里记下的改法，下一篇发出后回来看结果</span>
      </div>
      {mainList.length ? <ul className="ws-review-lines">{mainList.map(renderRow)}</ul> : null}
      {observing.length ? (
        <details className="ws-review-fold" open={hasFocusedObserve || undefined}>
          <summary>继续观察 <small>{observing.length} 项（不重复提醒）</small> <span aria-hidden="true">›</span></summary>
          <ul className="ws-review-lines">{observing.map(renderRow)}</ul>
        </details>
      ) : null}
    </section>
  )
}

function Fold({ open, children }) {
  return <div className="ws-review-fold-body" data-open={open}><div>{open ? children : null}</div></div>
}

function Rule({ rule, onPreview, pending }) {
  const [open, setOpen] = React.useState(false)
  const evidence = group => group.articles.map(a => `《${a.title}》${fmt(a.reads)}`).join('；')
  return (
    <li className="ws-review-rule">
      <span className="ws-review-rule-dim">{rule.dimensionLabel}</span>
      <p className="ws-review-rule-text">{rule.text}</p>
      {rule.target ? (
        <button type="button" className="ws-review-btn" disabled={pending === 'insights/rule-preview'} onClick={() => onPreview(rule.id)}>写进写作 skill</button>
      ) : <small className="ws-review-rule-ref">皮肤对比只作参考，不写进 skill。</small>}
      <button type="button" className="ws-review-evidence-toggle" aria-expanded={open} onClick={() => setOpen(v => !v)}>
        高的那组 {rule.top.articles.length} 篇 · 低的那组 {rule.bottom.articles.length} 篇 <span aria-hidden="true">›</span>
      </button>
      <Fold open={open}>
        <p><b>高的那组</b>{evidence(rule.top)}</p>
        <p><b>低的那组</b>{evidence(rule.bottom)}</p>
      </Fold>
    </li>
  )
}

function Compare({ title, groups, dimension, filter, onPick }) {
  return (
    <div className="ws-review-compare-col">
      <h4>{title}</h4>
      {groups.length ? <ul>{groups.map(g => {
        const active = Boolean(filter && filter.dimension === dimension && filter.id === g.id)
        const thin = g.recorded && g.count < MIN_POOL
        return <li key={g.id ?? 'none'}>
          <button type="button" className={`ws-review-compare-row${active ? ' is-on' : ''}`} disabled={!g.recorded || thin}
            aria-pressed={active} onClick={() => onPick(dimension, g.id)}>
            <span>{g.name}</span><small>{g.count} 篇{thin ? ' · 样本不足' : ''}</small><b>{g.recorded && !thin ? fmt(g.avgReads) : '—'}</b>
          </button>
        </li>
      })}</ul> : <p className="ws-review-empty">还没有数据。</p>}
    </div>
  )
}

function Weekdays({ rows }) {
  const cells = WEEKDAYS.map((label, i) => {
    const list = rows.filter(r => weekdayIndex(r.publishedAt) === i)
    const avg = list.length ? Math.round(list.reduce((s, r) => s + r.reads, 0) / list.length) : 0
    return { label, count: list.length, avg, titles: list.map(r => r.title) }
  })
  const max = Math.max(1, ...cells.map(c => c.avg))
  return (
    <ol className="ws-review-week">
      {cells.map(c => (
        <li key={c.label} data-level={c.count ? Math.min(3, Math.floor(c.avg / max * 4)) : undefined}
          title={c.count ? `${c.label} · ${c.count} 篇 · 平均 ${fmt(c.avg)}\n${c.titles.join('、')}` : `${c.label} · 没有发文`}>
          <span>{c.label}</span>
          <b>{c.count ? fmt(c.avg) : '—'}</b>
          <small>{c.count ? `${c.count} 篇` : '无发文'}</small>
        </li>
      ))}
    </ol>
  )
}

export function Patterns({ insights, filter, onPick, onPreviewRule, onOpenArticle = null, pending }) {
  return (
    <section className="ws-review-section" aria-labelledby="ws-review-patterns-title">
      <div className="ws-review-head">
        <h2 id="ws-review-patterns-title">整体规律</h2>
        <span className="ws-review-head-hint">每种写法攒够 {insights.minSample} 篇才下结论</span>
      </div>
      <ReviewMethods insights={insights} pending={pending} onOpenArticle={onOpenArticle} />
      {insights.rulesInsufficient ? <>
        <p className="ws-review-note">还看不出哪种写法更好。标完下面任意一项，够样本就会出结论。</p>
        <ul className="ws-review-progress">
          {patternProgress(insights.articles).map(p => <li key={p.id}>
            <span>{p.label}</span>
            <i aria-hidden="true"><b style={{ width: `${p.total ? p.done / p.total * 100 : 0}%` }} /></i>
            <small>{p.unit} {p.done} / {p.total} 篇</small>
          </li>)}
        </ul>
      </> : <ul className="ws-review-rules">
        {insights.rules.map(rule => <Rule key={rule.id} rule={rule} onPreview={onPreviewRule} pending={pending} />)}
      </ul>}
      <h3 className="ws-review-sub">写法对比</h3>
      <div className="ws-review-compare">
        {COMPARE.map(([id, title]) => <Compare key={id} title={title} groups={insights.compare[id]} dimension={id} filter={filter} onPick={onPick} />)}
      </div>
      <h3 className="ws-review-sub">哪天发更好</h3>
      <Weekdays rows={insights.articles} />
    </section>
  )
}

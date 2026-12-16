import React from 'react'
import { DraftPickerDialog, DraftPickerTrigger } from './draft-picker.jsx'
import { parseDraftTitle } from './draft-picker-model.js'
import { copyText, matchInsight, postJson, requestArticleReview } from './state.js'

export function useLessons() {
  const [items, setItems] = React.useState([])
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(true)
  async function update(body) {
    setBusy(true)
    setError('')
    try {
      const next = await postJson('insights/review-lessons', body)
      setItems(next)
      return next
    } catch (err) {
      setError(err.message || '写作经验读取失败')
      return null
    } finally {
      setBusy(false)
    }
  }
  React.useEffect(() => { update({}) }, [])
  return { items, error, busy, update }
}

export function LessonShelf({ lessons, onBringLesson }) {
  return <>
    {lessons.error && <p role="alert">{lessons.error}</p>}
    {lessons.items.length > 0 && <details className="ws-lesson-shelf">
      <summary>收藏的写作经验 · {lessons.items.length}</summary>
      {lessons.items.map(item => <div key={item.id}>
        <div><p>{item.text}</p>{item.quote && <blockquote>{item.quote}</blockquote>}<small>{item.part && item.part + ' · '}《{item.title}》</small></div>
        {onBringLesson ? <button className="ws-ed-ulink" type="button" disabled={lessons.busy} onClick={() => onBringLesson(item)}>带到新稿</button> : null}
        <button className="ws-ed-ulink" type="button" onClick={() => copyText([item.part, item.text, item.quote].filter(Boolean).join('\n'), '已复制写作经验')}>复制</button>
        <button className="ws-ed-ulink" type="button" disabled={lessons.busy} onClick={() => lessons.update({ remove: item.id })}>取消收藏</button>
      </div>)}
    </details>}
  </>
}

function SaveLesson({ row, lessons, text, part = '', quote = '', onBringLesson }) {
  const hit = lessons.items.find(item => item.key === row.key && item.text === text.trim() && (item.part ?? '') === part && (item.quote ?? '') === quote.trim())
  return <span className="ws-critique-save-wrap">
    {hit && onBringLesson ? (
      <button type="button" className="ws-ed-ulink ws-critique-bring" disabled={lessons.busy}
        onClick={() => onBringLesson(hit, row.articleId)}>带到新稿</button>
    ) : null}
    <button type="button" className="ws-critique-save" aria-label={hit ? '取消收藏经验' : '收藏写作经验'}
      title={hit ? '已收藏 · 点击取消' : '收藏写作经验'} aria-pressed={Boolean(hit)} disabled={lessons.busy}
      onClick={() => lessons.update(hit ? { remove: hit.id } : { key: row.key, title: row.title, text, part, quote })}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill={hit ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
        <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1Z" />
      </svg>
    </button>
  </span>
}

function ReviewNote({ note, row, lessons, onBringLesson }) {
  return <details className="ws-critique-note" open={note.decision !== '保留'}>
    <summary><b>{note.part}</b><span data-decision={note.decision}>{note.decision}</span><span>{note.summary}</span></summary>
    <div className="ws-critique-body">
      <p>{note.comment}</p>
      <div className="ws-critique-pair">
        <div><small>{note.paragraph ? `原文 · 第 ${note.paragraph} 个文字段` : '发表标题'}</small>
          <p>{note.quote}</p>
          {note.decision === '保留' && <SaveLesson row={row} lessons={lessons} text={note.comment} part={note.part} quote={note.quote} onBringLesson={onBringLesson} />}
        </div>
        {note.rewrite && <div><small>改写示范</small>
          <p>{note.rewrite}</p>
          <button type="button" className="ws-ed-ulink" onClick={() => copyText(note.rewrite, '已复制改写示范')}>复制改写</button>
        </div>}
      </div>
    </div>
  </details>
}

function Report({ result: { review, facts }, row, lessons, onBringLesson }) {
  const { metrics, markers } = review
  const comparison = facts.comparable && metrics.some(metric => metric.id === 'reads7')
    ? `${facts.sameTopic ? '同题材' : '历史'}首周阅读中位数 ${facts.median7.toLocaleString('zh-CN')}`
    : '本篇数据'
  return <div className="ws-critique-report">
    <small>主编短评 · {new Date(review.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</small>
    {review.stale && <p className="ws-critique-stale" role="status">历史复盘 · 统计数据已更新，以下指标和建议沿用生成时的数据。</p>}
    <h4>{review.headline}</h4>
    <div className="ws-critique-insight">
      <b>数据观察</b>
      <small>{comparison}</small>
      <div>{metrics.map(metric => <span key={metric.id} title={metric.id === 'reads7' ? '发表日起 7 天' : metric.id === 'windowReads' ? '账号统计导出期间' : '来自单篇明细'}>{metric.label} <b>{metric.value}</b></span>)}</div>
      <p><strong>待验证</strong> {review.insight}</p>
    </div>
    {review.notes.length > 0 && <>
      <dl className="ws-critique-lead">
        {review.strength && <><dt>值得保留</dt><dd><span>{review.strength}</span><SaveLesson lessons={lessons} row={row} text={review.strength} onBringLesson={onBringLesson} /></dd></>}
        <dt className="is-focus">优先调整</dt><dd>{review.focus}</dd>
      </dl>
      {markers.length > 0 && <details className="ws-critique-markers">
        <summary>有 {markers.length} 处只标记了位置，判断内容是否完整请核对发表版</summary>
        <p>{markers.map(m => `${m.after ? `第 ${m.after} 个文字段后` : '首段前'} · ${m.kind}`).join('，')}</p>
      </details>}
      <div className="ws-critique-caption"><b>逐项批注</b><small>展开查看原文和理由</small></div>
      {review.notes.map(note => <ReviewNote key={note.part} note={note} lessons={lessons} row={row} onBringLesson={onBringLesson} />)}
    </>}
  </div>
}
function NextTry({ row, detail, review, suggestion, renderExperiment, busy, recording, setRecording }) {
  const [saved, setSaved] = React.useState(false)
  const measures = review?.metrics.slice(0, 2) ?? []
  const allowedMetrics = new Set(['reads7', 'shareRate', 'completion', 'openRate', 'duration'])
  const primaryMetric = review?.metrics?.find(m => allowedMetrics.has(m.id))?.id ?? null
  const plan = measures.length ? [suggestion, ...measures.map((m, i) =>
    `${i ? '辅助' : '主要'}观察 ${m.label}（本篇 ${m.value}）`)].join('\n') : suggestion
  return <div className="ws-critique-next">
    {suggestion ? <><h4>下一篇试试</h4><p>{suggestion}</p></> : null}
    {measures.length > 0 && <div className="ws-critique-measures">
      {measures.map((m, i) => <span key={m.id}>{i ? '辅助观察' : '主要观察'} <b>{m.label}</b> · 本篇 {m.value}</span>)}
      <small>选同题材文章，在相同统计时长下对照。</small>
    </div>}
    <div className="ws-review-diag-actions"><button type="button" className="ws-review-btn" disabled={busy && !recording} aria-expanded={recording}
      onClick={() => { setRecording(!recording); setSaved(false) }}>{recording ? '收起记录' : '记成写作尝试'}</button>
      {!detail && plan && <button type="button" className="ws-review-btn" onClick={() => copyText(plan, '已复制写作建议')}>复制建议</button>}
    </div>
    {recording ? renderExperiment({
      detail: detail ?? { sourceArticleKey: row.key, draftId: row.articleId },
      initialAction: suggestion ?? '',
      initialMetric: primaryMetric,
      onDone: () => { setRecording(false); setSaved(true) },
    }) : null}
    {saved ? <small role="status">已记成写作尝试。</small> : null}
  </div>
}

function PasteSource({ onUse, onCancel, confirmed }) {
  const [text, setText] = React.useState('')
  const [link, setLink] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [replace, setReplace] = React.useState(false)
  async function readLink() {
    if (text.trim() && !replace) { setReplace(true); return }
    setReplace(false)
    setBusy(true)
    setError('')
    try { setText((await postJson('insights/review-link', { link: link.trim() })).text) }
    catch (err) { setError(err.message || '无法读取链接，请直接粘贴正文。') }
    finally { setBusy(false) }
  }
  return <div className="ws-critique-input">
    <div>
      <input type="url" aria-label="公众号文章链接" placeholder="公众号公开文章链接（可选）" value={link} disabled={busy} onChange={e => { setReplace(false); setLink(e.target.value) }} />
      <button type="button" className="ws-review-btn" onClick={readLink} disabled={busy || !link.trim()}>{busy ? '读取中…' : replace ? '确认替换正文' : '读取链接'}</button>
    </div>
    {replace && <p>读取成功后会替换下方文字。<button type="button" className="ws-ed-ulink" onClick={() => setReplace(false)}>保留原文</button></p>}
    {error && <p role="alert">{error}</p>}
    <textarea rows={7} aria-label="复盘正文" value={text} onChange={e => { setReplace(false); setText(e.target.value) }} disabled={busy} placeholder="直接粘贴正文，或读取链接后核对文字。不会修改稿面。" />
    <div><button type="button" className="ws-review-btn" disabled={!text.trim() || busy} onClick={() => onUse(text)}>确认使用这份正文</button>
      {confirmed && <button type="button" className="ws-review-btn" disabled={busy} onClick={() => {
        setText(confirmed); setReplace(false); setError(''); onCancel()
      }}>取消修改，返回报告</button>}
    </div>
  </div>
}

export function ArticleReview({ row, drafts, lessons, verdict, suggestion, renderExperiment, recording, setRecording, onBringLesson }) {
  const [mode, setMode] = React.useState(row.matched ? 'draft' : 'data')
  const [text, setText] = React.useState('')
  const [history, setHistory] = React.useState(false)
  const [editing, setEditing] = React.useState(false)
  const [pickingDraft, setPickingDraft] = React.useState(false)
  const [result, setResult] = React.useState(null)
  const [busy, setBusy] = React.useState(true)
  const [error, setError] = React.useState('')
  const sequence = React.useRef(0)
  const [pasted, setPasted] = React.useState(null)
  const active = result?.mode === mode && (mode !== 'paste' || result?.text === text) ? result : null
  const review = history ? pasted : active?.review ?? active?.previous
  // 保存尝试会重建整份 insights。按影响报告的输入刷新，保留未变化的展开项。
  const inputs = JSON.stringify([row.reads, row.title, row.draftTitle, verdict.detail?.importedAt, verdict.reads7, verdict.median, verdict.stages, verdict.sameTopic])
  const ready = mode !== 'paste' || (text && !editing)
  async function load(generate) {
    const id = ++sequence.current
    setBusy(true)
    setError('')
    try {
      const historyOnly = mode === 'paste' && !text
      const data = await requestArticleReview({
        key: row.key, articleId: mode === 'draft' ? row.articleId : undefined, generate, mode: historyOnly ? 'data' : mode,
        text: mode === 'paste' ? text : undefined,
        version: generate ? active?.version : undefined, refresh: generate && Boolean(review),
      })
      if (id === sequence.current) {
        if (!generate && (mode !== 'paste' || historyOnly || data.pasted)) {
          setPasted(data.pasted ? { facts: data.facts, ...data.pasted } : null)
          if (!data.pasted) setHistory(false)
        }
        if (historyOnly) return
        if (mode === 'paste' && (data.review || data.previous)) setPasted(data.review ? { ...data.review, facts: data.facts } : data.previous)
        setResult({ ...data, mode, text: mode === 'paste' ? text : undefined })
      }
    } catch (err) {
      if (id === sequence.current) {
        setHistory(false)
        if (err.status === 409) setResult(null)
        setError(err.message || '读取复盘失败，请重试。')
      }
    } finally {
      if (id === sequence.current) setBusy(false)
    }
  }
  React.useEffect(() => {
    setError('')
    load(false)
    return () => { sequence.current++ }
  }, [row.key, row.articleId, inputs, mode, text])

  function selectMode(next) {
    setHistory(false)
    setMode(next)
  }

  return <section className="ws-critique" aria-label="AI 深度复盘">
    <div className="ws-critique-head">
      <div>
        <h3>AI 深度复盘</h3>
        <div className="ws-critique-modes" role="group" aria-label="复盘来源">
          {row.matched && <button type="button" disabled={recording} aria-pressed={!history && mode === 'draft'} onClick={() => selectMode('draft')}>关联稿件</button>}
          <button type="button" disabled={recording} aria-pressed={!history && mode === 'data'} onClick={() => selectMode('data')}>仅看数据</button>
          <button type="button" disabled={recording} aria-pressed={!history && mode === 'paste'} onClick={() => selectMode('paste')}>粘贴正文或链接</button>
          {pasted && (history || editing || review?.createdAt !== pasted.createdAt) && <button type="button" disabled={recording || busy} aria-pressed={history} onClick={() => { setError(''); setHistory(true) }}>上次粘贴稿复盘</button>}
          {drafts.length > 0 && (
            <DraftPickerTrigger
              matched={row.matched}
              draftTitle={row.draftTitle}
              disabled={recording}
              onClick={() => setPickingDraft(true)}
            />
          )}
        </div>
      </div>
      {ready && !history && <button type="button" className={`ws-review-btn${review ? '' : ' is-primary'}`} disabled={busy || recording}
        onClick={() => load(Boolean(active))}>
        {busy ? (active ? '正在复盘…' : '读取中…') : review ? '重新生成' : !active ? '重新读取' : mode === 'data' ? '生成数据分析' : '生成深度复盘'}
      </button>}
    </div>
    <div hidden={history || mode !== 'paste' || (!editing && Boolean(text))}>
      <PasteSource confirmed={text} onCancel={() => setEditing(false)} onUse={value => { setText(value); setEditing(false) }} />
    </div>
    {!history && mode === 'paste' && ready && <button type="button" className="ws-ed-ulink" disabled={recording || busy} onClick={() => setEditing(true)}>核对正文 · {text.length} 字符</button>}
    {!row.matched && mode === 'data' && !review && <p className="ws-critique-meta">尚未关联原稿。补充正文后可查看五项批注和改写示范。</p>}
    {!history && <details className="ws-critique-info" open={!review}>
      <summary>发送给写作模型的内容</summary>
      <p>点击生成后发送发表标题、统计指标{mode === 'data' ? '，不发送正文' : mode === 'draft' ? `和关联稿《${parseDraftTitle(row.draftTitle).display}》的当前文字，可能与发表版不同` : '和已确认的正文'}。结果缓存在本机。</p>
    </details>}
    {error && <p role="alert" className="ws-critique-error">{error}</p>}
    <div hidden={!history && !ready}>
      {review && <Report key={'report-' + review.createdAt} result={{ facts: review.facts ?? active?.facts ?? {}, review }} row={row} lessons={lessons} onBringLesson={onBringLesson} />}
      <NextTry row={row} review={review} busy={busy} recording={recording} setRecording={setRecording} key={'attempt-' + (review?.createdAt ?? row.key)} detail={verdict.detail} suggestion={review?.action ?? suggestion} renderExperiment={renderExperiment} />
    </div>
    {pickingDraft ? (
      <DraftPickerDialog
        row={row}
        drafts={drafts}
        onSelect={articleId => matchInsight(row.key, articleId)}
        onUnlink={() => matchInsight(row.key, null)}
        onAutoMatch={() => matchInsight(row.key, 'auto')}
        onClose={() => setPickingDraft(false)}
      />
    ) : null}
  </section>
}

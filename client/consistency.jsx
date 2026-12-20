import React from 'react'
import { confirmAction, postJson } from './state.js'

const labels = { pass: '通过', issues: '发现问题', uncertain: '不可判定', failed: '检查失败' }
const ready = page => page?.status === 'succeeded' && page.file

export function ConsistencyCheck({ job, item, onSelect }) {
  if (!job || !item) return null
  return <CheckSession key={`${job.id}:${job.updatedAt}:${item.id}`} job={job} item={item} onSelect={onSelect} />
}

function CheckSession({ job, item, onSelect }) {
  const pages = job.items.filter(ready)
  const run = React.useRef(0)
  const dialog = React.useRef(null)
  const [report, setReport] = React.useState(null)
  React.useLayoutEffect(() => () => { run.current++ }, [])

  function close() {
    run.current++
    dialog.current.close()
    setReport(null)
  }

  async function check(queue) {
    const token = ++run.current
    const confirmed = await confirmAction(`将向视觉模型发送 ${queue.length} 页当前版本及相关参考图，逐页检查角色和场景，可能产生费用。未成功的页面会跳过。`, {
      title: '视觉一致性质检', confirmText: '开始质检', cancelText: '取消',
    })
    if (!confirmed || token !== run.current) return
    setReport({ queue, rows: [] })
    dialog.current.showModal()
    for (const page of queue) {
      let result
      try {
        result = await postJson('studio/consistency', { id: job.id, itemId: page.id })
        if (result.id !== job.id || result.itemId !== page.id) throw new Error('页面已变化，请重新检查。')
      } catch (err) {
        result = { status: 'failed', error: err.message || '模型请求失败，请重试。' }
      }
      if (token !== run.current) return
      setReport(prev => ({ queue, rows: [...prev.rows, { page, result }] }))
    }
  }

  const next = report?.queue[report.rows.length]
  return <>
    <button type="button" className="ws-btn ws-btn-line" disabled={!ready(item)} onClick={() => check([item])}>本页质检</button>
    {job.items.length > 1 && <button type="button" className="ws-btn ws-btn-line" disabled={!pages.length} onClick={() => check(pages)}>整套质检</button>}
    <dialog ref={dialog} aria-label="视觉一致性质检" onCancel={event => { event.preventDefault(); close() }}
      style={{ padding: 0, border: 0, background: 'transparent', color: 'inherit', width: 'min(600px, 94vw)' }}>
      <div className="ws-studio-modal" style={{ width: '100%', boxSizing: 'border-box', fontSize: 13, lineHeight: 1.65 }}>
        <header className="ws-studio-modal-head">
          <h3>视觉一致性质检</h3>
          <button type="button" className="ws-btn ws-btn-line" style={{ marginLeft: 'auto' }} onClick={close}>{next ? '取消并关闭' : '关闭'}</button>
        </header>
        {report && <>
          <div role="status">{next ? `正在检查第 ${next.index + 1} 页` : '检查结束'} · 已处理 {report.rows.length}/{report.queue.length} 页</div>
          <progress style={{ width: '100%' }} max={report.queue.length} value={report.rows.length} />
          <div style={{ overflowY: 'auto', overflowWrap: 'anywhere' }}>
            {report.rows.map(({ page, result }) => <section key={page.id} style={{ borderTop: '1px solid var(--line)', padding: '12px 0' }}>
              <header style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>第 {page.index + 1} 页 · {labels[result.status]}</strong>
                <button type="button" className="ws-btn ws-btn-line" onClick={() => { close(); onSelect(page.id) }}>{next ? '停止并跳转' : '跳到本页'}</button>
              </header>
              {result.error && <div>{result.error}</div>}
              {result.issues?.map(({ problem, suggestion }, i) => <div key={i} style={{ marginTop: 8 }}>
                <b>问题：</b>{problem}<br /><b>修正建议：</b>{suggestion}
              </div>)}
              {result.uncertain?.map((reason, i) => <div className="ws-muted" key={i}>不可判定：{reason}</div>)}
            </section>)}
          </div>
          {next && <small className="ws-muted">取消将停止后续页面，已发送的请求仍可能计费。</small>}
        </>}
      </div>
    </dialog>
  </>
}

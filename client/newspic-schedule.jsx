// 作品画布上的「排期」：给当前版本排到日历（按公众号账号），或补记已发布；之后在排期页统一改期、标记、取消。
import React from 'react'
import { atOn } from '../src/schedule-time.js'
import { inputTime } from './schedule-shared.jsx'
import { loadSettings, openNewspicWork, setState, toast, useStudio, workScheduleAct } from './state.js'

const toIso = value => {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(value || '')
  if (!m) return null
  try { return atOn(m[1], Number(m[2]), Number(m[3])) } catch { return null }
}
const label = iso => {
  const d = new Date(iso)
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function defaultSlot() {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(20, 0, 0, 0)
  return inputTime(d)
}

export function WorkScheduleButton({ work }) {
  const settingsLoaded = useStudio(s => Boolean(s.settings))
  const appId = useStudio(s => s.settings?.mp?.appId) || ''
  // 快照只带 mpReady，排期按账号记，需要完整设置里的 AppID
  React.useEffect(() => { if (!settingsLoaded) void loadSettings() }, [settingsLoaded])
  const pending = useStudio(s => s.pending)
  const [open, setOpen] = React.useState(false)
  const [value, setValue] = React.useState(defaultSlot)
  const ref = React.useRef(null)
  const runId = work?.activeRunId || ''
  const entry = { entryType: 'newspic', workId: work?.id, rev: work?.rev, runId, appId }
  const current = runId && appId ? work?.schedules?.[`work:${work.id}:${runId}:${appId}`] ?? null : null

  React.useEffect(() => {
    if (!open) return undefined
    const close = event => { if (!ref.current?.contains(event.target)) setOpen(false) }
    const esc = event => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc) }
  }, [open])

  const run = async (kind, at) => {
    if (!await workScheduleAct(kind, entry, at ? { at } : {})) return
    await openNewspicWork(work.id).catch(() => {})
    setOpen(false)
    toast(kind === 'publish' ? '已记录发表时间，复盘会按作品归因' : kind === 'unschedule' ? '已取消排期' : `已排到 ${label(at)}`)
  }
  const schedule = () => {
    const at = toIso(value)
    if (!at) return toast('请填写有效的本地时间', true)
    void run('reschedule', at)
  }
  const markPublished = () => {
    const at = toIso(value)
    if (!at) return toast('请填写有效的本地时间', true)
    if (Date.parse(at) > Date.now()) return toast('发表时间不能晚于现在；未来时间请用「排上日历」', true)
    void run('publish', at)
  }

  const blocked = !runId ? '先生成一套卡片再排期' : !appId ? '先在「设置 → 公众号凭证」填写 AppID' : ''
  return (
    <div className="ws-newspic-sched" ref={ref}>
      <button type="button" className={`ws-btn is-ghost${current ? ' is-on' : ''}`} aria-expanded={open} onClick={() => setOpen(v => !v)}>
        {current?.publishedAt ? '已发布' : current ? `排期 · ${label(current.scheduledFor)}` : '排期'}
      </button>
      {open ? (
        <div className="ws-newspic-sched-pop" role="dialog" aria-label="作品排期">
          <p className="ws-newspic-sched-head">排期<span>按当前版本 · 当前公众号</span></p>
          {blocked ? <p className="ws-newspic-sched-hint">{blocked}</p> : <>
            <input type="datetime-local" value={value} onChange={e => setValue(e.target.value)} aria-label="时间" />
            <div className="ws-newspic-sched-acts">
              <button type="button" className="ws-btn is-primary" disabled={Boolean(pending)} onClick={schedule}>{current ? '改到这个时间' : '排上日历'}</button>
              <button type="button" className="ws-btn" disabled={Boolean(pending)} onClick={markPublished}>已发布，记一笔</button>
            </div>
            <div className="ws-newspic-sched-foot">
              {current && !current.publishedAt ? <button type="button" className="ws-link" disabled={Boolean(pending)} onClick={() => void run('unschedule')}>取消排期</button> : <span />}
              <button type="button" className="ws-link" onClick={() => setState({ module: 'schedule' })}>去排期页 →</button>
            </div>
          </>}
        </div>
      ) : null}
    </div>
  )
}

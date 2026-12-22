// client/newspic-title.jsx
// 贴图作品改名：行内输入框（回车 / 失焦保存，Esc 取消）与画布顶部可点改的标题。
import React from 'react'
import { normalizeWorkTitle } from './newspic-home-model.js'
import { renameNewspicWorkAction, toast } from './state.js'

export function WorkTitleInput({ initial = '', className = '', label = '作品标题', onCommit, onCancel }) {
  const ref = React.useRef(null)
  const doneRef = React.useRef(false)
  React.useLayoutEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const finish = commit => {
    if (doneRef.current) return
    doneRef.current = true
    const next = normalizeWorkTitle(ref.current?.value)
    if (commit && next && next !== normalizeWorkTitle(initial)) onCommit(next)
    else onCancel()
  }
  return (
    <input
      ref={ref}
      className={`ws-newspic-title-input ${className}`.trim()}
      defaultValue={initial}
      aria-label={label}
      maxLength={80}
      onClick={event => event.stopPropagation()}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === 'Enter') { event.preventDefault(); finish(true) }
        else if (event.key === 'Escape') { event.preventDefault(); finish(false) }
      }}
      onBlur={() => finish(true)}
    />
  )
}

export async function renameWork(work, title) {
  try {
    return await renameNewspicWorkAction({ workId: work.id, expectedRev: work.rev, title })
  } catch (err) {
    toast(err?.message || '改名失败，请重试', true)
    return null
  }
}

// 画布顶部：点标题直接改
export function EditableWorkTitle({ work, fallback = '未命名贴图' }) {
  const [editing, setEditing] = React.useState(false)
  const title = work?.title || fallback
  if (!work?.id) return <span className="ws-newspic-canvas-title">{title}</span>
  if (editing) {
    return (
      <WorkTitleInput
        initial={work.title || ''}
        className="is-canvas"
        onCommit={next => { setEditing(false); void renameWork(work, next) }}
        onCancel={() => setEditing(false)}
      />
    )
  }
  return (
    <button type="button" className="ws-newspic-canvas-title is-editable" title="点击改名" onClick={() => setEditing(true)}>
      <span>{title}</span>
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M10.6 2.9l2.5 2.5L5.6 12.9 2.5 13.5l.6-3.1 7.5-7.5z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
      </svg>
    </button>
  )
}

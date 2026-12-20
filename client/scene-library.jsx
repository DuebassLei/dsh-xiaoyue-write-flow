import React from 'react'
import { confirmAction, postJson } from './state.js'

const row = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }
const muted = { color: 'var(--ink2)', fontSize: 12 }

export function SceneLibrary({ scenes = [], onChange, onClose }) {
  const [query, setQuery] = React.useState('')
  const [draft, setDraft] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState('')
  const input = React.useRef(null)
  const keyword = query.trim().toLowerCase()
  const matches = scenes.filter(scene => `${scene.name} ${scene.description}`.toLowerCase().includes(keyword))
  const title = draft ? (draft.id ? '编辑场景' : '新建场景') : '场景库'
  const image = draft?.refDataUrl ?? draft?.original

  function back() {
    setError('')
    if (draft) setDraft(null)
    else onClose()
  }

  async function run(label, action) {
    if (busy) return
    setBusy(label)
    setError('')
    try { await action() }
    catch (err) { setError(err?.message || '操作失败，请重试') }
    finally { setBusy('') }
  }

  function edit(id) {
    run('正在读取场景…', async () => {
      const { scene } = await postJson('studio/scene/detail', { id })
      setDraft({ id, name: scene.name, description: scene.description, original: scene.refDataUrl })
    })
  }

  function remove({ id, name }) {
    run('正在删除…', async () => {
      if (!await confirmAction(`删除场景「${name}」和它的参考图？已创建的任务不受影响。`, { title: '删除场景', confirmText: '删除' })) return
      const result = await postJson('studio/scene/delete', { id })
      onChange(result.scenes)
    })
  }

  function save(event) {
    event.preventDefault()
    const { id, name, description, refDataUrl } = draft
    if (!name.trim() || !description.trim()) return setError('请填写场景名称和固定特征')
    run('正在保存…', async () => {
      const result = await postJson('studio/scene/save', { id, name, description, refDataUrl })
      onChange(result.scenes)
      setDraft(null)
      setQuery('')
    })
  }

  function upload(event) {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 24 * 1024 * 1024) return setError('请上传 24MB 以内的 PNG、JPEG 或 WebP 图片')
    run('正在读取图片…', async () => {
      const refDataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result)
        reader.onerror = () => reject(new Error('无法读取参考图'))
        reader.readAsDataURL(file)
      })
      setDraft({ ...draft, refDataUrl })
    })
  }

  return <div className="ws-studio-modal-mask" style={{ zIndex: 90 }} onClick={event => { if (!busy && event.target === event.currentTarget) back() }}>
    <div className="ws-studio-modal" role="dialog" aria-modal="true" aria-label={title} style={{ width: 'min(660px, 100%)', borderRadius: 14, boxShadow: 'var(--shadow-dialog)' }} onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); if (!busy) back() }
    }}>
      <header className="ws-studio-modal-head">
        <h3>{title}</h3>
        {!draft && <span style={muted}>{scenes.length} 个场景</span>}
        <button type="button" className="ws-btn ws-btn-line" style={{ marginLeft: 'auto' }} disabled={!!busy} onClick={back}>{draft ? '返回场景库' : '关闭'}</button>
      </header>
      {draft ? <form onSubmit={save} style={{ overflow: 'auto', padding: 4 }}>
        <fieldset disabled={!!busy} className="ws-studio-character-edit-fields" style={{ minWidth: 0, border: 0, padding: 0, margin: 0 }}>
          <label>场景名称<input autoFocus required className="ws-studio-input" maxLength={60} placeholder="例如：街角书店" value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
          <label>固定特征 · 空间布局、标志物、色调<textarea required className="ws-studio-input" rows={5} maxLength={1000} value={draft.description} placeholder="左侧是落地窗，正对入口有一排木书架。窗边挂着铜铃，整体以暖棕和墨绿为主。" onChange={event => setDraft({ ...draft, description: event.target.value })} /></label>
          <div style={row}>
            <button type="button" className="ws-btn ws-btn-line" onClick={() => input.current.click()}>{image ? '替换参考图' : '上传参考图'}</button>
            <input hidden type="file" ref={input} accept="image/png,image/jpeg,image/webp" onChange={upload} />
            {image && <button type="button" className="ws-btn ws-btn-line" onClick={() => { setError(''); setDraft({ ...draft, refDataUrl: '' }) }}>清除参考图</button>}
            <span style={muted}>可选 · PNG、JPEG 或 WebP，最大 24MB</span>
          </div>
          {image && <img alt="场景参考图" src={image} style={{ width: '100%', maxHeight: '28vh', objectFit: 'contain', background: 'var(--hover)', borderRadius: 8 }} />}
          <footer className="ws-studio-modal-foot" style={{ justifyContent: 'flex-end', marginTop: 0 }}>
            <button type="button" className="ws-btn ws-btn-line" onClick={back}>取消</button>
            <button type="submit" className="ws-btn ws-btn-dark">保存场景</button>
          </footer>
        </fieldset>
      </form> : <>
        <div style={row}>
          <input autoFocus type="search" className="ws-studio-input" style={{ flex: '1 1 180px', minWidth: 0 }} aria-label="搜索场景" placeholder="搜索名称、布局、标志物或色调" value={query} onChange={event => setQuery(event.target.value)} />
          <button type="button" className="ws-btn ws-btn-dark" disabled={!!busy} onClick={() => { setError(''); setDraft({ name: '', description: '' }) }}>新建场景</button>
        </div>
        <div style={{ overflow: 'auto' }}>
          {!matches.length && <p style={{ ...muted, textAlign: 'center', padding: '24px 0' }}>{keyword ? '没有匹配的场景，换个关键词试试。' : '保存常用场景，让不同画页里的布局、标志物和色调保持一致。'}</p>}
          {matches.map(scene => <div key={scene.id} style={{ ...row, padding: '12px 2px', borderTop: '1px solid var(--line)' }}>
            <div className="ws-studio-character-library-copy" style={{ flex: '1 1 240px', minWidth: 0 }}>
              <strong>{scene.name}</strong>{scene.hasImage && <span style={{ ...muted, marginLeft: 8 }}>有参考图</span>}
              <p style={{ ...muted, margin: '4px 0 0', lineHeight: 1.6 }}>{scene.description}</p>
            </div>
            <button type="button" disabled={!!busy} className="ws-btn ws-btn-line" onClick={() => edit(scene.id)}>编辑</button>
            <button type="button" disabled={!!busy} className="ws-btn ws-btn-line" style={{ color: 'var(--danger, #a33)' }} onClick={() => remove(scene)}>删除</button>
          </div>)}
        </div>
      </>}
      {busy && <span role="status" style={muted}>{busy}</span>}
      {error && <span role="alert" style={{ color: 'var(--danger, #a33)' }}>{error}</span>}
    </div>
  </div>
}

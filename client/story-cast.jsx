import React from 'react'
import { postJson } from './state.js'
import { COMIC_CHARACTER_LIMIT } from './studio-model.js'

const details = { identity: '身份', outfit: '服装', palette: '配色', personality: '性格', notes: '备注', tags: '标签' }
const nameOf = item => (item.name || '').trim().toLowerCase()

export function StoryCast({ source, library = [], members = [], onClose, onApply }) {
  const [cards, setCards] = React.useState([])
  const [checked, setChecked] = React.useState([])
  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState('')
  const capacity = Math.max(0, COMIC_CHARACTER_LIMIT - members.length)
  const saving = busy === 'save'
  const existing = card => nameOf(card) && members.some(member => nameOf(member) === nameOf(card))
  const match = card => nameOf(card) && library.find(item => item.id && nameOf(item) === nameOf(card))
  const selected = cards.filter(card => checked.includes(card.key) && !existing(card))
  const duplicate = new Set(selected.map(nameOf)).size !== selected.length
  const issue = !capacity ? '本篇已有 3 人，请先移出角色。'
    : !source?.trim() ? '请先填写故事内容。'
    : selected.length > capacity ? `还可加入 ${capacity} 人，请减少勾选。`
    : selected.some(card => !nameOf(card)) ? '请填写已选角色的姓名。'
    : duplicate ? '已选角色重名，请改名或取消勾选。'
    : selected.some(card => !match(card) && !card.description?.trim()) ? '请补全新角色的外貌。' : ''

  async function extract() {
    setBusy('extract')
    setError('')
    try {
      const { characters } = await postJson('studio/character/extract', { source })
      if (!Array.isArray(characters) || !characters.length) throw new Error('未提取到角色，请补充故事细节后重试。')
      const candidates = characters.slice(0, COMIC_CHARACTER_LIMIT)
      const names = new Set(members.map(nameOf))
      const keys = []
      for (const card of candidates) {
        if (!names.has(nameOf(card))) keys.push(card.key)
        names.add(nameOf(card))
      }
      setCards(candidates)
      setChecked(keys.slice(0, capacity))
    } catch (err) { setError(err?.message || '提取失败，请重试。') }
    finally { setBusy('') }
  }

  function patch(card, changes) {
    setCards(cards.map(item => item.key === card.key ? { ...item, ...changes } : item))
    setError('')
  }

  async function apply() {
    if (busy || issue || !selected.length) return
    setBusy('save')
    setError('')
    try {
      await onApply(selected.map(card => {
        const saved = match(card)
        const relations = (card.relations || []).filter(rel => rel.label.trim() && selected.some(other => other.key === rel.targetId && other !== card))
        return { ...card, name: card.name.trim(), relations, ...(saved ? { libraryId: saved.id } : {}) }
      }))
    } catch (err) { setError(err?.message || '加入失败，请重试。') }
    finally { setBusy('') }
  }

  return <div className="ws-studio-modal-mask ws-story-cast-mask" onClick={event => { if (!saving && event.target === event.currentTarget) onClose() }}>
    <section className="ws-studio-modal ws-story-cast" role="dialog" aria-modal="true" aria-label="从故事提取角色" onKeyDown={event => { if (!saving && event.key === 'Escape') onClose() }}>
      <header className="ws-studio-modal-head">
        <h3>从故事提取角色</h3>
        <span>本篇已有 {members.length} 人 · 还可加入 {capacity} 人</span>
      </header>
      <div className={`ws-character-scroll${busy ? ' is-busy' : ''}`} aria-busy={!!busy}>
        {!cards.length ? <div className="ws-cast-intro">
          <strong>识别主要人物、外貌与人物关系</strong>
          <div>确认后会将故事内容发送给文本模型，可能产生费用。最多提取 3 人，核对后再加入本篇。</div>
          {source?.trim() && <blockquote>{source}</blockquote>}
        </div> : cards.map((card, index) => {
          const skip = existing(card)
          const saved = match(card)
          const active = selected.includes(card)
          const preview = saved || card
          const relations = card.relations || []
          return <section key={card.key} className={`ws-cast-card${active ? ' is-selected' : ''}`}>
            <div className="ws-cast-row">
              <label><input type="checkbox" checked={active} disabled={skip || (!active && selected.length >= capacity)} onChange={event => {
                setChecked(event.target.checked ? [...checked.filter(key => key !== card.key), card.key] : checked.filter(key => key !== card.key))
                setError('')
              }} />0{index + 1} · {card.name || '未命名'}</label>
              <span>{skip ? '本篇已有 · 跳过' : saved ? '复用角色库 · 不修改原档，改名可新建' : '新建角色'}</span>
            </div>
            <div className="ws-cast-fields">
              <label>姓名<input className="ws-studio-input" maxLength={60} value={card.name} onChange={event => patch(card, { name: event.target.value })} /></label>
              <label>定位<select className="ws-studio-input" disabled={!!saved || skip} value={preview.role} onChange={event => patch(card, { role: event.target.value })}>
                <option value="protagonist">主角</option><option value="supporting">配角</option><option value="background">背景角色</option>
              </select></label>
            </div>
            <label>外貌<textarea className="ws-studio-input" rows={2} maxLength={400} readOnly={!!saved || skip} value={preview.description || ''} onChange={event => patch(card, { description: event.target.value })} /></label>
            {!skip && relations.map((rel, i) => {
              const target = cards.find(other => other.key === rel.targetId && other !== card)
              if (!target) return null
              return <label key={rel.targetId}>与{target.name || '未命名'}的关系{!selected.includes(target) ? '（对方未选，不保存）' : saved ? '（仅用于本篇）' : ''}
                <input className="ws-studio-input" maxLength={80} placeholder="留空不保存" value={rel.label} onChange={event => patch(card, { relations: relations.map((item, j) => i === j ? { ...item, label: event.target.value } : item) })} />
              </label>
            })}
            <details><summary>{saved ? '原档设定' : '详细设定'}</summary>
              <dl>{Object.entries(details).map(([key, label]) => <React.Fragment key={key}><dt>{label}</dt><dd>{(Array.isArray(preview[key]) ? preview[key].join('、') : preview[key]) || '—'}</dd></React.Fragment>)}</dl>
            </details>
          </section>
        })}
      </div>
      <footer className="ws-studio-modal-foot">
        <span role={error || issue ? 'alert' : 'status'}>{error || issue || (busy === 'extract' ? '正在提取人物与关系…' : cards.length ? `已选 ${selected.length} 人 · 新角色将存入角色库` : '提取不会直接入库')}</span>
        <div>
          <button autoFocus type="button" className="ws-btn ws-btn-line" disabled={saving} onClick={onClose}>取消</button>
          <button type="button" className={`ws-btn ${cards.length ? 'ws-btn-line' : 'is-primary'}`} disabled={!!busy || !capacity || !source?.trim()} onClick={extract}>{busy === 'extract' ? '提取中…' : cards.length ? '重新提取' : error ? '重试' : '确认提取'}</button>
          {!!cards.length && <button type="button" className="ws-btn is-primary" disabled={!!busy || !!issue || !selected.length} onClick={apply}>{saving ? '加入中…' : '确认加入本篇'}</button>}
        </div>
      </footer>
    </section>
  </div>
}

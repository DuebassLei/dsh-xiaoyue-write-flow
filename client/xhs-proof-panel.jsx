import { compareDeckStyles, displayStyle } from './xhs-deck-style.js'
import React from 'react'

const two = n => String(n).padStart(2, '0')

function Glyph({ name, size = 16 }) {
  const paths = {
    proof: 'M15 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 3v6h6M8 14l3 3 5-5',
    view: 'M3 9V4h5m8 0h5v5m0 6v5h-5M8 20H3v-5M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
    edit: 'm15 5 4 4M4 20l5-1L21 7a1.5 1.5 0 0 0 0-2l-2-2a1.5 1.5 0 0 0-2 0L5 15z',
    close: 'M6 6l12 12M18 6 6 18',
    check: 'm5 12 5 5 9-10',
  }
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
}

function LocalPages({ report, cards, inspect, edit }) {
  if (!report.pages.length) return (
    <div className="ws-proof-empty" role="status">
      <Glyph name={report.pending ? 'proof' : 'check'} size={24} />
      {report.pending ? '正在检查文字和图片…' : '未发现明显的排版问题'}
    </div>
  )
  return report.pages.map(({ index, issues }) => {
    const title = cards[index]?.heading || `第 ${index + 1} 页`
    return (
      <section className="ws-proof-row" key={index} aria-label={`第 ${index + 1} 页`}>
        <button className="ws-proof-folio" type="button" onClick={() => inspect(index)} aria-label={`放大第 ${index + 1} 页`}>{two(index + 1)}</button>
        <div className="ws-proof-copy">
          <div className="ws-proof-line">
            <strong title={title}>{title}</strong>
            <button type="button" onClick={() => inspect(index)}><Glyph name="view" size={14} />看大图</button>
            <button type="button" className="ws-proof-edit" onClick={() => edit(index)}><Glyph name="edit" size={13} />调整</button>
          </div>
          {issues.map(({ label, advice, critical }) => (
            <p className={critical ? 'is-critical' : ''} key={label}>
              <b>{label}</b>{advice}
            </p>
          ))}
        </div>
      </section>
    )
  })
}

function GenerationNotes({ groups, edit }) {
  return groups.map(({ label, advice, links }) => (
    <section className="ws-proof-note" key={label + advice}>
      <strong>{label}</strong>
      <p>{advice}</p>
      {links.length > 0 && <div className="ws-proof-links">
        {links.map(({ index, colors }) => (
          <button type="button" key={index} onClick={() => edit(index)}
            title={[`调整第 ${index + 1} 页`, ...colors].join(' · ')}>
            第 {index + 1} 页
            {colors.length > 0 && <span>{colors.map(color => <i key={color} style={{ backgroundColor: color }} />)}</span>}
          </button>
        ))}
      </div>}
    </section>
  ))
}

function LayoutReview({ report, smartLayout, toggleLayout, disabled, inspect }) {
  const improved = report.improved || []
  return (
    <section className="ws-proof-layout">
      <div>
        <strong>智能排版</strong>
        <span role="status">{!smartLayout ? '保留原排版' : report.pending ? '正在试排…'
          : improved.length ? `已优化 ${improved.length} 页` : '沿用原排版'}</span>
        <button type="button" role="switch" aria-checked={smartLayout} aria-label="整套智能排版"
          disabled={disabled} onClick={toggleLayout}><i /></button>
      </div>
      {smartLayout && improved.length > 0 && (
        <div className="ws-proof-links">
          {improved.map(({ index, changes }) => (
            <button type="button" key={index} onClick={() => inspect(index)}>
              第 {index + 1} 页 · {changes}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

function DeckReview({ report, cards, deck, select, inspect, edit, align, disabled }) {
  const { standard, pages, reference:active } = deck
  const rows = pages
  const applied = cards.flatMap((card,index) => card.visualMatch ? [{ index }] : [])
  const changed = pages.filter(p => p.changes.length)
  const ready = changed.filter(p => p.match && !['blocked','protected'].includes(p.visual.status))
  const sample = (role) => ['Font','Size','Weight'].map(prop => role + prop)
    .filter(key => standard[key] != null).map(key => displayStyle(key,standard[key])).join(' · ')
  return (
    <div className="ws-deck-review">
      <section>
        <div className="ws-proof-line">
          <strong>内页基准</strong>
          <select aria-label="选择风格参考页" value={active ?? ''} disabled={report.pending || rows.length < 2}
            onChange={e => select(e.target.value === '' ? null : Number(e.target.value))}>
            <option value="">自动 · 多数内页</option>
            {rows.map(({ index }) => <option key={index} value={index}>第 {index+1} 页 · {cards[index].heading?.slice(0,12) || '内页'}</option>)}
          </select>
        </div>
        {report.pending ? <p role="status">正在测量整套版面…</p> : <>
          <div className="ws-deck-strip">
            {pages.map(({ index, visual, changes }) => (
              <button type="button" key={index} onClick={() => inspect(index)}
                className={changes.length ? 'is-different' : ''} title={cards[index].heading}
                aria-label={`查看第 ${index+1} 页${changes.length ? '，风格有差异' : ''}`}>
                <i style={{ background:visual.paper, color:visual.titleColor || visual.bodyColor,
                  fontFamily:visual.titleFont || visual.bodyFont, fontWeight:visual.titleWeight }}>{Array.from(cards[index].heading?.trim() || '文')[0]}</i>
                {two(index+1)}
              </button>
            ))}
          </div>
          {['title','body'].map(role => sample(role) && <p key={role}>
            <b>{role === 'title' ? '标题' : '正文'}</b>{sample(role)}
          </p>)}
          {standard.illustration && standard.illustration !== '无大幅插画' && <p><b>插画</b>{standard.illustration}</p>}
          <p>{rows.length < 2 ? '至少需要两张可比较的内页。' :
            active == null && rows.length < 3 ? '请指定一张参考页。自动判断至少需要三张内页。' :
            !sample('title') && !sample('body') ? '字体层级未形成多数，可手选参考页。' :
            changed.length ? `${changed.length} 页有差异。仅对齐字体、字号与字重，保留手动设置。` :
            '可比较的项目未见明显差异。'}</p>
        </>}
        <div className="ws-proof-links">
          {ready.length > 1 && <button type="button" className="ws-deck-apply" disabled={disabled}
            onClick={() => align(ready)}>对齐 {ready.length} 页文字样式</button>}
          {applied.length > 0 && <button type="button" disabled={disabled} onClick={() => align(applied,true)}>撤销全部对齐</button>}
        </div>
      </section>
      {!report.pending && cards.map((card,index) => {
        const row = pages.find(p => p.index === index)
        const status = row?.visual.status
        const changes = row?.changes || []
        if (!changes.length && !card.visualMatch) return null
        return <section key={index} className="ws-proof-row">
          <button className="ws-proof-folio" type="button" onClick={() => inspect(index)}>{two(index+1)}</button>
          <div className="ws-proof-copy">
            <div className="ws-proof-line"><strong>{card.heading || '第 ' + (index+1) + ' 页'}</strong>
              <button type="button" onClick={() => edit(index)}>调整</button>
            </div>
            {changes.map(c => <p key={c.key}><b>{c.label}</b>{c.from} → {c.to}{c.locked && ' · 手动设置'}</p>)}
            {card.visualMatch && <p>{status === 'applied' ? '已对齐文字样式' : status === 'protected' ? '已保留手动设置' : '已保留原排版，请单独检查'}</p>}
            <div className="ws-proof-links">
              {row && ready.includes(row) && <button type="button" disabled={disabled} onClick={() => align([row])}>对齐文字样式</button>}
              {card.visualMatch && <button type="button" disabled={disabled} onClick={() => align([{ index }],true)}>撤销对齐</button>}
            </div>
          </div>
        </section>
      })}
    </div>
  )
}

export function XhsProofPanel({ selectReference, align, report, groups, cards, inspect, edit, close, smartLayout, toggleLayout, disabled }) {
  const [tab, setTab] = React.useState('current')
  const showNotes = !report || (tab === 'notes' && groups.length > 0)
  const showDeck = !showNotes && tab === 'deck'
  const deck = report?.deck || compareDeckStyles([])
  const count = deck.pages.filter(row => row.changes.length).length
  return (
    <>
      <header className="ws-proof-head">
        <span className="ws-proof-symbol"><Glyph name="proof" size={19} /></span>
        <h3>版面质检</h3>
        <span>共 {cards.length} 页</span>
        <button type="button" aria-label="关闭质检" onClick={close}><Glyph name="close" size={18} /></button>
      </header>
      <div className="ws-proof-switch" role="group" aria-label="质检内容">
        {report && <button type="button" aria-pressed={!showNotes && !showDeck} onClick={() => setTab('current')}>
          当前排版 <span>{report.pending ? '…' : report.pages.length + ' 页'}</span>
        </button>}
        {report && <button type="button" aria-pressed={showDeck} onClick={() => setTab('deck')}>
          整套风格 {count > 0 && <span>{count} 页</span>}
        </button>}
        {groups.length > 0 && <button type="button" aria-pressed={showNotes} onClick={() => setTab('notes')}>
          生成建议 <span>{groups.length} 组</span>
        </button>}
      </div>
      <div className="ws-proof-body" key={tab} tabIndex={0} aria-label={showNotes ? '生成建议' : showDeck ? '整套风格' : '当前排版'}>
        {!showNotes && !showDeck && toggleLayout && <LayoutReview report={report} smartLayout={smartLayout}
          toggleLayout={toggleLayout} disabled={disabled} inspect={inspect} />}
        {showNotes ? <GenerationNotes groups={groups} edit={edit} />
          : showDeck ? <DeckReview report={report} cards={cards} deck={deck} select={selectReference}
            inspect={inspect} edit={edit} align={align} disabled={disabled} />
          : <LocalPages report={report} cards={cards} inspect={inspect} edit={edit} />}
      </div>
      <footer className="ws-proof-foot">
        {showNotes ? '生成时的记录，仅供参考' : showDeck ? '封面、金句和尾页独立排版' : '本地检查 · 编辑后自动复检'}
        <span>{!showNotes && toggleLayout ? '按当前排版导出' : '不影响导出'}</span>
      </footer>
    </>
  )
}

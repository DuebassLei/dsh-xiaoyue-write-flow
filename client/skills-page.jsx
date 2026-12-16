import React from 'react'
import { CustomCoverStyleCard } from './custom-cover-style.jsx'
import { CustomInlineStyleCard } from './custom-inline-style.jsx'
import { EditorialColophon, EditorialMasthead } from './editorial-chrome.jsx'
import { builtinSummary, SKILL_INFO } from './skills-model.js'
import { copyText, loadSkills, loadStyleProfile, useStudio } from './state.js'
import { WritingStyleCard } from './writing-style.jsx'

const SKILL_GLYPHS = {
  writer: '写',
  headline: '题',
  humanizer: '去',
  zhuque: '朱',
  banner: '幅',
  cover: '封',
  'inline-diagram': '图',
  'wechat-svg-cards': '卡',
  'repurpose-thread': '串',
  'repurpose-xhs': '书',
}

export function SkillsView() {
  const data = useStudio(s => s.data)
  const skills = useStudio(s => s.skills)
  React.useEffect(() => {
    void loadSkills()
    void loadStyleProfile()
  }, [])
  return (
    <main className="ws-page ws-sk-page">
      <div className="ws-sk">
        <EditorialMasthead title="技能" meta="决定 AI 怎么写、怎么画" drag />
        <section className="ws-sk-section" aria-label="你的风格">
          <div className="ws-sk-head">
            <h2>你的风格</h2>
            <span className="ws-sk-head-hint">写稿、做图时自动带上</span>
          </div>
          <WritingStyleCard />
          <CustomCoverStyleCard />
          <CustomInlineStyleCard />
        </section>
        <BuiltinSkills skills={skills} />
        <EditorialColophon name={data?.colophonName} />
      </div>
    </main>
  )
}

function BuiltinSkills({ skills }) {
  const [open, setOpen] = React.useState(true)
  const listId = React.useId()
  const ready = !!(skills && !skills.error)
  const summary = ready ? builtinSummary(skills.skills) : null
  const expanded = ready && open
  return (
    <section className="ws-sk-builtin" aria-label="内置技能">
      <button
        type="button"
        className="ws-sk-fold"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        disabled={!ready}
        onClick={() => setOpen(v => !v)}
      >
        <svg className="ws-sk-caret" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        {!skills ? <span>内置技能 · 正在读取…</span>
          : skills.error ? <span className="is-bad">内置技能 · 读取失败：{skills.error}</span>
            : <span><b>{summary.total} 项内置技能</b> · {summary.text}{summary.missing ? <span className="is-bad">{summary.text ? '，' : ''}{summary.missing} 项缺失</span> : null}</span>}
      </button>
      {skills?.error ? <button type="button" className="ws-btn" onClick={() => void loadSkills()}>重试</button> : null}
      {expanded ? (
        <div id={listId}>
          <ul className="ws-sk-list">
            {skills.skills.filter(Boolean).map(item => {
              const info = SKILL_INFO[item.name]
              const displayName = info?.name ?? item.name
              const glyph = SKILL_GLYPHS[item.name] ?? Array.from(displayName)[0] ?? '技'
              return (
                <li className={`ws-sk-skill${item.source === 'user' ? ' is-mine' : ''}`} key={item.name}>
                  <i className="ws-sk-seal" aria-hidden="true">{glyph}</i>
                  <span className="ws-sk-skill-copy">
                    <span className="ws-sk-skill-name">{displayName}</span>
                    {info?.use ? <span className="ws-sk-skill-use">{info.use}</span> : null}
                  </span>
                  {item.source === 'user' ? <span className="ws-sk-skill-user">你的版本</span>
                    : item.source === 'missing' ? <span className="ws-sk-skill-missing">缺失</span>
                      : <code className="ws-sk-skill-path">{item.displayPath ?? `${item.name}.md`}</code>}
                </li>
              )
            })}
          </ul>
          <p className="ws-sk-foot">
            <span>想换成你自己的版本：把同名文件放进</span>
            <code>{skills.dir}</code>
            <button type="button" className="ws-sk-text-btn" onClick={() => void copyText(skills.dir, '已复制路径')}>复制路径</button>
          </p>
        </div>
      ) : null}
    </section>
  )
}

import React from 'react'
import { Landscape } from './landscape.jsx'
import { Orbit } from './orbit.jsx'

// 篇名只作刊头题签，模块标题由页面本身提供。
const sections = {
  备稿: '采撷篇', 稿面: '笔墨篇', 图库: '图鉴篇', 排期: '刊行篇', 复盘: '观澜篇', 技能: '器用篇',
}
const repeat = (n, draw) => Array.from({ length: n }, (_, i) => draw(i))
const ink = 'currentColor'
const paper = 'var(--bg)'
const tint = 'var(--accent)'

// 每篇共用一道书脊，两侧纸页从同一个折点向外舒展。
function OpenBook() {
  return <>
    {[-1, 1].map(side => <g key={side} transform={`translate(80 79) scale(${side} 1)`}>
      <path d="M0 3Q24-4 69-3L61-13Q20-13 0-3Z"/>
      {repeat(5, i => <path key={i} fill={paper} stroke={ink} strokeWidth=".95"
        d={`M0 ${-i}Q22 ${-10-i*6} ${65-i*4} ${-7-i*5}L${60-i*4} ${-13-i*5}Q24 ${-16-i*6} 0 ${-i-1}Z`}/>)}
      <path d="M0-4Q15-32 40-39Q18-36 0-4" fill={tint}/>
      <path d="M7-13Q24-31 44-30M14-17Q28-27 39-27" fill="none" stroke={ink} strokeWidth=".65"/>
    </g>)}
    <path d="M46 72L53 73L49 88L46 84L41 86Z" fill={tint}/>
  </>
}

function Vignette({ title }) {
  switch (title) {
    case '稿面':
      return <g>
        <path d="M74 72Q78 60 82 52C78 43 83 30 91 23L90 30L96 19Q106 10 130 6Q124 21 115 29L105 32L112 32Q104 41 89 47L101 44Q95 50 86 52Q80 60 74 72Z"/>
        <path d="M85 50Q98 30 122 12M91 42L93 32M96 36L108 30M101 31L104 19M106 26L117 20"
          stroke={paper} strokeWidth=".8" fill="none"/>
      </g>
    case '备稿':
      return <g>
        <path d="M78 74Q75 33 100 15M80 48L57 29M79 55L112 34" stroke={ink} strokeWidth="1.6" fill="none"/>
        {[[96,19,48],[88,30,-8],[80,44,67],[66,37,-64],[69,39,-12],[96,45,85],[108,37,43]].map(([x,y,a]) =>
          <g key={x} transform={`translate(${x} ${y}) rotate(${a})`}>
            <path d="M0 0Q-11-9 0-22Q11-10 0 0"/><path d="M0 0L1-16" stroke={paper} strokeWidth=".7"/>
          </g>)}
      </g>
    case '图库':
      return <g>
        <path fill={tint} opacity=".5" d="M26 49L49 37L76 45L106 31L135 52L84 67Z"/>
        <path d="M34 57L65 36L70 38L93 11L114 41L119 39L132 54L80 68Z"/>
        <path fill={paper} d="M54 49L66 37L64 43L72 40L92 15L85 32L89 30L74 49L78 40L64 53L68 44Z"/>
      </g>
    case '排期':
      return <g>
        <path d="M57 57L66 34H87L94 57ZM61 32H92V35H61ZM66 30V20L76 10L87 20V30Z"/>
        <circle cx="76.5" cy="24" r="7.5" fill={paper}/>
        <path stroke={ink} strokeWidth="1.6" fill="none" d="M76 18V24L81 26M76 11V5"/>
        <path fill={paper} d="M68 39H71L69 53H65ZM75 39H78V54H75Z"/>
      </g>
    case '复盘':
      return <g>
        <path d="M48 48Q79 52 110 46L99 58H59ZM80 9V47H53Q72 34 80 9"/>
        <path fill={tint} d="M83 14L105 43L83 46Z"/>
        <path stroke={paper} strokeWidth=".9" fill="none" d="M78 22Q75 38 62 45M60 52Q77 54 104 50"/>
      </g>
    case '技能':
      return <g transform="translate(82 35) rotate(24)">
        <circle r="25" fill={paper} stroke={ink} strokeWidth="1.5"/>
        {repeat(32,i => <path key={i} transform={`rotate(${i*11.25})`} d="M0-23V-20" stroke={ink}/>)}
        {repeat(4,i => <g key={i} transform={`rotate(${i*90})`}>
          <path d="M-5 0L0-28L5 0Z" fill={i===0?tint:ink}/><path fill={paper} d="M0-22L4-1L0-4Z"/>
        </g>)}
        <circle r="3" fill={tint}/>
      </g>
  }
}

const PrintPlate = React.memo(function PrintPlate({ title }) {
  if (!sections[title]) return null
  return <>
    <svg className="ws-print-plate" viewBox="0 0 160 92" fill={ink} aria-hidden="true" focusable="false">
      <circle cx="74" cy="43" r="37" fill={tint} opacity=".09"/>
      {repeat(13, i => {
        const x = Math.sqrt(37**2 - (i*4-36)**2)
        return <path key={i} d={`M${74-x} ${7+i*4}h${2*x}`} stroke={tint} opacity=".3" strokeWidth=".55"/>
      })}
      <circle cx={title === '备稿' ? 44 : title === '排期' ? 108 : 56} cy={title === '备稿' ? 17 : 28} r="10" fill="#db6943"/>
      <path d="M21 37q5-1 8 3q1-5 7-7q-5 3-6 9ZM31 27q4 0 6 2q1-4 5-5l-5 7Z"/>
      <Vignette title={title}/>
      <OpenBook/>
    </svg>
    <span className="ws-print-folio" aria-hidden="true">{sections[title]}</span>
  </>
})

// 以等距轮廓形成曲面。每组参数描述中心的位移、长短轴与旋转范围。
const contours = {
  备稿: t => [48+17*t, 41-10*t, 13, 28, -58+118*t],
  稿面: t => [31+50*t, 36-4*Math.sin(2*Math.PI*t), 16, 29, -48+96*t],
  图库: t => [56, 36, 15, 32, 180*t],
  排期: t => [25+62*t, 36, 10, 19+12*Math.sin(Math.PI*t), 26],
  复盘: t => [32+48*t, 46-20*t, 19, 12+10*t, -45],
  技能: t => [56+14*Math.cos(2*Math.PI*t), 36+14*Math.sin(2*Math.PI*t), 19, 9, 360*t+26],
}
const ContourMark = React.memo(function ContourMark({ title, mini = false }) {
  if (!sections[title]) return null
  const count = mini ? 16 : 24
  const closed = title === '图库' || title === '技能'
  return <svg className="ws-contour-mark" viewBox="0 0 112 72" fill="none" stroke="currentColor"
    strokeWidth={mini ? 1.8 : 1.35} aria-hidden="true" focusable="false">
    {repeat(count, i => {
      const t = i / (closed ? count : count - 1)
      const [x,y,rx,ry,angle] = contours[title](t)
      return <ellipse key={i} transform={`translate(${x} ${y}) rotate(${angle})`}
        rx={rx} ry={ry} opacity={.32+.68*t}/>
    })}
  </svg>
})

export const mastheadArt = Object.freeze({
  editorial: PrintPlate, classic: ContourMark, landscape: Landscape, orbit: Orbit,
  // 素笺 · 不绘图形，只保留题签文字，追求最少装饰。
  plain: function PlainMark({ title }) {
    if (!sections[title]) return null
    return <span className="ws-plain-folio" aria-hidden="true">{sections[title]}</span>
  },
})

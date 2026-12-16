import React from 'react'

const plates = {
  备稿: ['01', '彗光'], 稿面: ['02', '星环'], 图库: ['03', '光阑'],
  排期: ['04', '月序'], 复盘: ['05', '日冕'], 技能: ['06', '浑仪'],
}
const gold = '#ffda9c'
const ice = '#e2fcff'
const series = (n, draw) => Array.from({ length: n }, (_, i) => draw(i))
const rotate = angle => `rotate(${angle})`

// One path per magnitude keeps the star field cheap and stable while typing.
function sky(seed) {
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  return series(3, layer => series([470, 130, 38][layer], () =>
    `M${Math.floor(random()*720)} ${Math.floor(random()*216)}h.1`).join(''))
}

function Spark({ x, y, r = 6, step }) {
  return <path className={step == null ? undefined : 'ws-orbit-spark'}
    style={step == null ? undefined : { animationDelay: (160 + step * 230) + 'ms' }}
    transform={`translate(${x} ${y}) scale(${r})`} fill="currentColor"
    d="M0 -1Q.06 -.08 .75 0Q.06 .08 0 1Q-.06 .08 -.75 0Q-.06 -.08 0 -1"/>
}

function Instrument({ title, paint }) {
  switch (title) {
    case '稿面':
      return <g transform="rotate(-19)">
        {series(2, side => <g key={side}>
          {side === 1 && <>
            <circle r="61" fill={paint('world')} stroke={ice} strokeWidth=".7"/>
            <g clipPath={paint('disc')} fill="none">
              {series(48, i => <path key={i} d={`M-64 ${i*2.7-70}q64 21 128 0`}
                stroke={i%4 ? ice : '#142642'} opacity={i%3 ? .2 : .42} strokeWidth={i%5 ? .6 : 2.3}/>)}
            </g>
          </>}
          {series(28, i => {
            const r = 77 + i*2.8
            return <path key={i} d={`M-${r} 0a${r} ${r*.173} 0 0 ${1-side} ${2*r} 0`}
              fill="none" stroke={i < 16 ? gold : ice} opacity={i === 16 || i === 17 ? 0 : .85-i%5*.12}
              strokeWidth={i === 15 ? 1.7 : .55}/>
          })}
        </g>)}
        <circle cx="112" cy="-45" r="9" fill={paint('world')} stroke={gold} strokeWidth=".6"/>
        <Spark x={-116} y={16} r={10}/>
      </g>
    case '备稿':
      return <g transform="translate(-36 22) rotate(-23)">
        {series(43, i => <path key={i} fill="none" stroke={i%3 ? gold : ice}
          opacity={.85-i%7*.1} strokeWidth={i%4 ? .55 : 1.4}
          d={`M-122 ${i+36} Q-53 ${i-24} 0 0 Q96 ${(i-22)*.4} 320 ${35-i*2.8}`}/>)}
        <circle r="52" fill={paint('flare')}/><circle r="11" fill="#fff9dd"/>
        <Spark x={0} y={0} r={38}/>
      </g>
    case '图库':
      return <>
        {series(24, i => <g key={i} transform={rotate(i*15)}>
          <ellipse rx="23" ry="54" cy="-29" fill="var(--orbit-light)" fillOpacity=".035"
            stroke={i%2 ? gold : ice} strokeWidth=".7"/>
          <circle cy="-83" r="1.6" fill={gold}/>
        </g>)}
        <circle r="22" fill={paint('world')}/><Spark x={0} y={0} r={17}/>
      </>
    case '排期':
      return <>
        {series(7, i => {
          const r = [12,18,24,47,24,18,12][i]
          return <g key={i} transform={`translate(${(i-3)*48+Math.sign(i-3)*36} 0)`}>
            <circle r={r} fill={paint('moon')} stroke={gold} strokeWidth=".7"/>
            {i !== 3 && <path fill="#101c35" d={`M0 -${r}a${r} ${r} 0 0 ${+(i>3)} 0 ${2*r}a${Math.abs(i-3)===2 ? 0 : r*.66} ${r} 0 0 ${+(i===2 || i===6)} 0 -${2*r}`}/>}
          </g>
        })}
        <circle r="54" fill="none" stroke={gold} strokeDasharray="1 4"/>
      </>
    case '复盘':
      return <>
        <circle r="112" fill={paint('flare')}/>
        {series(144, i => <path key={i} transform={rotate(i*2.5)} stroke={gold}
          strokeWidth={i%6 ? .6 : 1.3} d={`M0 46V${i%12 ? 60+i*7%21 : 102}`}/>)}
        <circle r="44" fill="#0a162c" stroke="#fff7de" strokeWidth="2"/>
        <circle cx="-32" cy="-31" r="35" fill={paint('flare')}/>
        <Spark x={-32} y={-31} r={23}/>
      </>
    case '技能':
      return <>
        <circle r="61" fill={paint('world')} stroke={gold}/>
        {series(7, i => <ellipse key={i} rx={8+i*8} ry="61" transform="rotate(25)" stroke={ice} strokeWidth=".6" fill="none"/>)}
        {series(3, i => <g key={i} transform={rotate(i*60-20)}>
          <ellipse rx="108" ry="32" stroke={gold} strokeWidth="1.3" fill="none"/>
          <circle cx="108" r="4" fill={gold}/>
        </g>)}
        <Spark x={0} y={0} r={18}/>
      </>
  }
}

export const Orbit = React.memo(function Orbit({ title }) {
  const id = React.useId().replace(/:/g, '')
  const paint = name => `url(#${id}-${name})`
  if (!plates[title]) return null
  const [index, name] = plates[title]
  return <>
    <span className="ws-orbit-sky" aria-hidden="true">
      <svg viewBox="0 0 720 216" fill="none">
        <defs>
          <clipPath id={id+'-disc'}><circle r="61"/></clipPath>
          <radialGradient id={id+'-world'} cx=".22" cy=".14" r=".9">
            <stop stopColor="#fff8d7"/><stop offset=".36" stopColor="var(--orbit-light)"/>
            <stop offset=".8" stopColor="#172b49"/><stop offset=".96" stopColor="#091528"/>
            <stop offset="1" stopColor="#648199"/>
          </radialGradient>
          <radialGradient id={id+'-moon'} cx=".36" cy=".32" r=".74">
            <stop stopColor="#fffef4"/><stop offset=".7" stopColor={gold}/><stop offset="1" stopColor="#b67c51"/>
          </radialGradient>
          <radialGradient id={id+'-flare'}>
            <stop stopColor="white"/><stop offset=".38" stopColor={gold} stopOpacity=".8"/>
            <stop offset="1" stopColor={gold} stopOpacity="0"/>
          </radialGradient>
        </defs>
        {sky(+index*7919).map((d,i) => <path key={i} d={d} stroke={ice} opacity={.42+i*.22} strokeLinecap="round" strokeWidth={.8+i*.66}/>)}
        <g transform="translate(474 108)">
          <g stroke={ice} strokeWidth=".6" opacity=".45">
            <circle r="94" strokeDasharray="1 4"/><circle r="100"/><circle r="165"/>
            <ellipse rx="318" ry="75" transform="rotate(-12)"/>
            <ellipse rx="321" ry="78" transform="rotate(-12)" strokeDasharray="3 5"/>
            <ellipse rx="290" ry="121" transform="rotate(16)"/>
            <path d="M-347 0H244M0 -108V108" strokeDasharray="2 5"/>
            <path d="M-354 41L-274 -28L-215 -18L-184 -76L-127 -56M141 65L202 48L177 17L237 -19"/>
          </g>
          <g className="ws-orbit-dial" stroke={gold}>
            {series(24, i => <path key={i} transform={rotate(i*15)} d={i%3 ? 'M0 96v5' : 'M0 91v17'}/>)}
          </g>
          {[[-274,-28],[-215,-18],[-184,-76],[-127,-56],[141,65],[202,48],[177,17],[-165,0],[165,-80],[-205,67]].map(([x,y],i) =>
            <Spark key={i} x={x} y={y} r={i%3 ? 5 : 10} step={i%3 ? undefined : i/3}/>)}
          <Instrument title={title} paint={paint}/>
        </g>
      </svg>
    </span>
    <span className="ws-orbit-caption" aria-hidden="true">{index}<i/>{name}</span>
  </>
})

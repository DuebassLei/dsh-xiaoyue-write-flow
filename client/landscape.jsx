import React from 'react'

// Each panorama uses the same horizon. Coordinates are in a 760 × 200 print.
const scenes = {
  '备稿': { label: '壹', name: '采风', sun: [462, 64, 27], seed: 11, subject: 'grove',
    peaks: [146,110,80,113,77,116,124,88,40,77,38], shore: [188,140,130,153,165,205,212,182,141,78,83] },
  '稿面': { label: '贰', name: '行舟', sun: [513, 58, 32], seed: 22, subject: 'sail',
    peaks: [140,92,118,104,51,88,124,127,91,39,85], shore: [148,120,128,118,150,184,215,218,184,139,99] },
  '图库': { label: '叁', name: '叠嶂', sun: [603, 48, 29], seed: 33, subject: 'peaks',
    peaks: [143,110,90,124,75,106,33,87,120,54,23], shore: [163,154,139,120,87,148,102,146,158,114,65] },
  '排期': { label: '肆', name: '望月', sun: [515, 76, 48], seed: 44, subject: 'bridge',
    peaks: [120,101,62,77,110,67,109,126,102,86,29], shore: [164,149,117,141,125,151,207,214,152,123,108] },
  '复盘': { label: '伍', name: '登临', sun: [456, 51, 24], seed: 55, subject: 'tower',
    peaks: [120,103,61,122,99,56,93,116,134,106,76], shore: [150,131,126,149,164,150,166,147,104,112,66] },
  '技能': { label: '陆', name: '听松', sun: [522, 54, 30], seed: 66, subject: 'pavilion',
    peaks: [154,124,72,89,123,68,91,106,58,28,84], shore: [182,168,144,106,153,163,173,153,130,120,97] },
}

function printPaths({ seed, peaks, shore, subject, sun }) {
  let n = seed
  const random = () => ((n = (n * 16807) % 2147483647) / 2147483647)
  function ridge(heights, scale) {
    const points = []
    function segment(x, y, end, next, roughness) {
      if (end - x < 2) {
        points.push(x.toFixed(1) + ',' + y.toFixed(1))
        return
      }
      const mid = (end + x) / 2
      const height = (y + next) / 2 + (random() - .5) * roughness
      segment(x, y, mid, height, roughness * .62)
      segment(mid, height, end, next, roughness * .62)
    }
    heights.slice(1).forEach((y, i) => segment(i * 76, heights[i], (i + 1) * 76, y, scale))
    return 'M' + points.join(' ') + ' L760,' + heights.at(-1) + ' V205 H0Z'
  }
  const far = ridge(peaks.slice().reverse().map(h => h * .65 + 19), 38)
  const middle = ridge(peaks, subject === 'peaks' ? 59 : 30)
  const near = ridge(shore, 24)
  const land = ridge([206,189,167,180,198,215,227,221,196,162,143], 17)
  let ripples = '', glints = '', trees = ''
  for (let i = 0; i < 105; i++) {
    const x = 120 + random() * 640, y = 146 + random() * 54
    ripples += 'M' + Math.round(x) + ' ' + Math.round(y) + 'h' + (3 + Math.floor(random() * 33))
    glints += 'M' + Math.round(sun[0] + (random() - .5) * (y - 122)) + ' ' + Math.round(y) + 'h' + Math.ceil(random() * 10)
  }
  for (let i = 0; i < 100; i++) {
    const x = 594 + random() * 174
    const y = 212 - (x - 594) * .405 + random() * 9
    const h = (7 + random() ** 3 * (subject === 'grove' ? 86 : 36)) * (x - 560) / 200
    for (let j = 0; j < 6; j++) {
      const w = h * (.04 + .018 * j)
      trees += 'M' + x.toFixed(1) + ' ' + (y - h + j * h * .12).toFixed(1) + 'l' + (-w).toFixed(1) + ' ' + (h * .4).toFixed(1) + 'l' + (w * 2).toFixed(1) + ' 0Z'
    }
  }
  return { far, middle, near, land, ripples, glints, trees }
}

// 松枝的轮廓由同一组笔触叠出，避免缩小时针叶形成噪点。
function Pine({ x, y, size, flip = false }) {
  return <g transform={`translate(${x} ${y}) scale(${flip ? -size : size} ${size})`}>
    <path d="M-5 4L0 -22L-6 -41L4 -68L3 -87L7 -70L-2 -40L5 -21L3 5Z"/>
    <path d="M2 -25Q9 -35 26 -37M-3 -36Q-10 -50 -34 -52M-1 -54L19 -66M3 -70L-13 -78" stroke="currentColor" fill="none" strokeWidth="2.2"/>
    {[[3,-86,.62],[-12,-78,.62],[17,-66,.8],[-28,-52,1],[24,-37,.96]].map(([a,b,k]) =>
      <path key={b} transform={`translate(${a} ${b}) scale(${k})`} d="M-21 0l5 -4h-2l8 -3l-2 -2l9 -1l4 -4l6 4l8 1l-2 2l9 4l-3 1l4 2l-13 -1l-4 2l-9 -1l-7 2Z"/>
    )}
  </g>
}

function Landmark({ subject }) {
  if (subject === 'bridge') return <g fill="var(--land-deep)">
    <path d="M376 159 Q515 75 654 159 L654 166 H565 A50 43 0 0 0 465 166 H376Z" />
    <path d="M376 153 Q515 69 654 153" fill="none" stroke="currentColor" strokeWidth="1.4" />
    {Array.from({ length: 17 }, (_, i) => <rect key={i} x={390+i*15} y={109 + (i-8)**2*.55} width="2" height="12"/>)}
    <path d="M465 168 A50 32 0 0 0 565 168 Q514 215 465 168" opacity=".25"/>
  </g>
  if (subject === 'tower' || subject === 'pavilion') {
    const tower = subject === 'tower'
    return <g transform={tower ? 'translate(610 108)' : 'translate(627 135) scale(1.3)'}>
      <path d="M-61 29L-39 14L-31 12L-22 2L-13 -2H17L28 1L41 11L50 12L64 23L23 14L-8 15L-42 24Z"/>
      {Array.from({length: tower ? 5 : 1}, (_, i) => <g key={i} transform={`translate(0 ${-i * 10}) scale(${(tower ? .82 : 1.25) - i * .085} 1)`}>
        {(i === 0 || i === 3) && <rect x="-3" y="-11" width="6" height="9" fill="#ffca7b" opacity="var(--land-night)"/>}
        <path d="M-12 0V-14H12V0H9V-12H5V0H3V-12H-3V0H-5V-12H-9V0Z"/>
        <path d="M-21 -17Q-11 -14 0 -25 Q11 -14 21 -17L14 -12H-14Z"/>
      </g>)}
      <path d={tower ? 'M-2 -63L0 -78L2 -63Z' : 'M-1 -24L0 -29L1 -24Z'}/>
    </g>
  }
  if (subject === 'peaks') return <g fill="none" stroke="var(--land-falls)" strokeLinecap="round">
    <path d="M462 111Q464 144 457 186M466 115Q471 151 463 184M471 118Q473 145 468 164" strokeWidth="1.7" opacity=".76"/>
    <path className="ws-land-spray" d="M428 184q27 -7 62 0M444 187h44M452 190h17" opacity=".52"/>
  </g>
  return <g className="ws-land-boat" transform={subject === 'sail' ? 'translate(493 174)' : 'translate(441 182) scale(.56)'}>
    <path d="M-31 -4Q-2 0 32 -5L23 2H-22Z M1 -56H2V0H1Z"/>
    <path fill="var(--land-sail)" d="M-1 -54Q-19 -37 -21 -7L-1 -10Z M5 -42L20 -9L5 -8Z"/>
    <g opacity="var(--land-night)">
      <circle cx="-21" cy="-7" r="4" fill="#ff962d" opacity=".28"/>
      <circle cx="-21" cy="-7" r="1.9" fill="#ffe6a8"/>
      <path d="M-23 5h5m-6 3h4m-1 4h3" stroke="#ffc074" opacity=".7"/>
    </g>
    <path d="M-24 5H23L3 7Z M-9 10H15L-4 11Z" opacity=".42"/>
  </g>
}

const Panorama = React.memo(function Panorama({ scene }) {
  const id = React.useId().replace(/:/g, '')
  const { far, middle, near, land, ripples, glints, trees } = React.useMemo(() => printPaths(scene), [scene])
  const [x, y, r] = scene.sun
  const disc = scene.subject === 'bridge' ? 'var(--land-moon)' : 'var(--land-sun)'
  return <svg className="ws-land-art" viewBox="0 0 760 200" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" focusable="false">
    <defs>
      <radialGradient id={id+'halo'}>
        <stop stopColor="var(--land-moon)" stopOpacity=".36"/>
        <stop offset=".46" stopColor="var(--land-moon)" stopOpacity=".14"/>
        <stop offset="1" stopColor="var(--land-moon)" stopOpacity="0"/>
      </radialGradient>
      <linearGradient id={id+'mist'} x2="0" y2="1">
        <stop offset="0" stopColor="var(--land-mountain)"/><stop offset="1" stopColor="var(--land-sky)"/>
      </linearGradient>
      <linearGradient id={id+'lake'} x2="0" y2="1">
        <stop offset="0" stopColor="var(--land-sky)"/><stop offset="1" stopColor="var(--land-water)"/>
      </linearGradient>
    </defs>
    <circle cx={x} cy={y} r={r*3.3} fill={`url(#${id}halo)`} opacity="var(--land-night)"/>
    <circle cx={x} cy={y} r={r+6} fill="none" stroke={disc} strokeWidth=".6" opacity=".55"/>
    <circle cx={x} cy={y} r={r} fill={disc}/>
    <path d={far} fill={`url(#${id}mist)`} opacity=".39"/>
    <path d={middle} fill={`url(#${id}mist)`} opacity=".78"/>
    <path d="M0 143H760V200H0Z" fill={`url(#${id}lake)`}/>
    <ellipse cx={x} cy="171" rx={r*2.1} ry="28" fill={`url(#${id}halo)`} opacity="var(--land-night)"/>
    <path d={ripples} stroke="var(--land-mountain)" opacity=".27" strokeWidth=".6"/>
    <path className="ws-land-glints" d={glints} stroke="var(--land-glint)" opacity=".52" strokeWidth=".65"/>
    <path d={near} fill="var(--land-near)" opacity=".85"/>
    <g fill="var(--land-deep)" color="var(--land-deep)">
      <Landmark subject={scene.subject}/>
      <path d={land}/><path d={trees}/>
      {scene.subject === 'pavilion' && <><Pine x={688} y={172} size={1.18}/><Pine x={737} y={161} size={.83} flip/></>}
      {scene.subject === 'grove' && <><Pine x={678} y={178} size={.83}/><Pine x={720} y={166} size={1.48} flip/></>}
      <g transform={`translate(${x-103} ${Math.max(32,y-17)})`}>
        <path className="ws-land-flock" d="M0 0Q5 -2 9 3Q12 -2 18 -3Q12 0 9 6Q5 1 0 0M-24 12Q-20 10 -17 14Q-15 9 -10 9Q-14 11 -17 17Q-20 13 -24 12M-9 -8Q-6 -9 -4 -7Q-2 -11 2 -11L-4 -5Z"/>
      </g>
    </g>
  </svg>
})

export function Landscape({ title }) {
  const scene = scenes[title]
  if (!scene) return null
  return <>
    <Panorama scene={scene} />
    <span className="ws-land-caption" aria-hidden="true"><b>{scene.label}</b>{scene.name}</span>
  </>
}

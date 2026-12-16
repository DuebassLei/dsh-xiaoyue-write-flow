// Each plate has a different horizon and boat position. Leave all type in HTML.
const plates = {
  cover: [754, 78, 490, 354, 'M0 219L128 122 216 188 387 48 599 222 754 151 960 254'],
  compare: [490, 87, 505, 340, 'M0 149L152 58 295 184 390 150 512 238 679 115 736 151 863 42 960 110'],
  steps: [793, 74, 645, 334, 'M0 196L165 68 270 147 349 99 501 176 620 88 751 179 866 126 960 195'],
  metrics: [182, 68, 251, 338, 'M0 210Q83 83 211 220Q340 3 489 196Q632 -40 788 205Q887 83 960 180'],
  grid: [675, 90, 566, 350, 'M0 207L188 47 319 175 427 104 643 227 817 88 960 180'],
  list: [750, 86, 710, 350, 'M0 162L241 40 437 152 537 117 724 227 874 134 960 185'],
  quote: [228, 82, 402, 333, 'M0 207Q128 78 251 214Q422 -18 589 206Q752 -102 960 163'],
  end: [724, 102, 652, 350, 'M0 144Q136 5 287 190Q371 76 501 213L632 253Q710 158 811 209Q895 70 960 136'],
}

function landscape(kind, index) {
  const [sun, y, boat, water, ridge] = plates[kind]
  const river = kind === 'cover' || kind === 'quote'
  const mist = kind === 'end' || kind === 'metrics'
  const a = 'var(--xhs-accent)'
  return `<svg class="ss-art" viewBox="0 0 960 420" data-xhs-decor="landscape">
    <circle cx="${sun}" cy="${y}" r="${kind === 'cover' ? 53 : 35}" fill="var(--ss-red)" />
    <g fill="none" stroke="var(--xhs-ink)" stroke-width="2.4" opacity=".58" transform="translate(${sun > 480 ? 115 : 790} ${55 + index % 3 * 12})">
      <path d="M0 15q10 -10 21 1q9 -14 22 -9M52 0q8 -8 16 1q6 -10 17 -8"/>
    </g>
    <path d="${ridge}V297H0Z" fill="${a}" opacity=".16"/>
    <path d="${mist ? 'M0 222Q124 102 237 240Q316 131 465 247Q537 197 633 251Q754 112 852 225Q918 140 960 206' : 'M0 241L170 145 252 212 372 138 515 235 617 183 683 229 809 161 960 258'}V304H0Z" fill="${a}" opacity=".32"/>
    <path d="M0 255L94 209 176 239 261 202 384 256 464 248 585 281 751 214 815 238 960 191V295Q705 274 511 294T0 282Z" fill="${a}" opacity=".65"/>
    <path d="M0 277Q265 300 416 283T960 288V420H0Z" fill="${a}" opacity=".10"/>
    ${river ? `<path d="M0 282L156 250 343 313 518 313 792 249 960 282V420H0Z" fill="${a}" opacity=".79"/>
    <path d="M487 203C550 245 383 261 496 292S${boat-139} 344 ${boat+139} 420H${boat-107}C${boat-182} 334 573 337 480 295S531 244 487 203Z" fill="var(--xhs-bg)"/>` :
    `<path d="M0 305Q164 285 248 324T398 347L0 362ZM960 303Q850 302 781 348L960 368Z" fill="${a}" opacity=".18"/>`}
    <g stroke="${a}" stroke-width="2" opacity=".36" fill="none">
      <path d="M66 380h142m18 0h48m356 9h238M124 316h130m36 0h90m298 -12h144"/>
      <path d="M${boat-64} ${water+12}q50 6 132 0m-105 10h58"/>
    </g>
    <g transform="translate(${boat} ${water})">
      <path d="M-42 -8H42L24 3H-26Z" fill="var(--xhs-ink)"/>
      <path d="M0 -16V-84Q-6 -54 -31 -16Z" fill="var(--ss-red)"/>
      <path d="M6 -16V-58L26 -16Z" fill="${a}"/>
    </g>
  </svg>`
}

function closingSpread(card, lines, art, esc) {
  const compact = s => (s || '').replace(/[\s，。·、！？?]/g, '')
  const question = /[？?]$/.test(lines.at(-1)?.trim() || '') ? lines.at(-1) : ''
  const title = question || card.heading
  if (!title) return ''
  const copy = question ? lines.slice(0, -1) : lines.slice()
  const intro = []
  if (question && card.heading && compact(card.heading) !== compact(card.badge || '归舟') &&
      compact(card.heading) !== compact(question)) intro.push(card.heading)
  const accent = compact(card.accent)
  const first = compact(copy[0])
  // Only fold an echoing strapline. Never drop a body line or a numeric detail.
  const echo = first && (first === accent || (/^把[\u4e00-\u9fff]{8,}$/.test(accent) &&
    first.startsWith('把') && first.endsWith(accent.slice(-5)) && first.includes(accent.slice(-7, -5)) &&
    !/[不未无别勿莫非]/.test(accent + first)))
  if (accent && !echo && ![title, ...intro].some(s => compact(s) === accent)) intro.push(card.accent)
  if (!intro.length && copy.length) intro.push(copy.shift())
  const note = line => line.split(/(\b[a-z0-9]+(?:[-_.][a-z0-9]+)+\b)/ig)
    .map((s, i) => i % 2 ? `<b>${esc(s)}</b>` : esc(s)).join('')
  const tight = lines.join('').length + intro.join('').length > 135 || copy.length > 3 || title.length > 20
  const heading = esc(title).replace(/([？?])$/, '<span>$1</span>')
  return `<main class="cd-main ss-page ss-end ss-finale${tight ? ' ss-short' : ''}">
    <div class="ss-opening"><h1>${heading}</h1>
      ${intro.map(s => `<p>${esc(s)}</p>`).join('')}</div>
    ${art}
    ${copy.length ? `<div class="ss-postscript">${copy.map(s => `<p>${note(s)}</p>`).join('')}</div>` : ''}
  </main>`
}

export function shanshuiHtml(card, { index, total, author, legacyEnd }, esc, image) {
  const kind = Object.hasOwn(plates, card.kind) ? card.kind : 'list'
  const lines = (card.lines || []).filter(Boolean)
  const dense = lines.join('').length > 100 || (image && lines.length >= 3)
  const num = n => String(n).padStart(2, '0')
  const title = esc(card.heading).replace(/([，。！？])(?=.)/, '$1<br>')
  const labels = { cover:'开卷', compare:'两岸', steps:'沿江', metrics:'观澜', grid:'群岛', list:'拾景', quote:'听潮', end:'归舟' }
  const landscapeHtml = landscape(kind, index)
  const closing = kind === 'end' && !image && !legacyEnd && closingSpread(card, lines, landscapeHtml, esc)
  const rows = lines.map((line, i) => {
    const metric = kind === 'metrics' && /[0-9]+(?:[.,][0-9]+)*(?:\s*(?:→|至|~|–)\s*\d+)?(?:%|％|倍|次|秒|分钟|小时|天|种|页|套|个|万)?/.exec(line)
    const pair = /^([^：｜]{1,10})[：｜](.+)$/.exec(line)
    const number = ['list','steps','compare'].includes(kind) ? `<i>${num(i+1)}</i>` : ''
    let copy = esc(line)
    if (metric) copy = esc(line.slice(0, metric.index)) + '<b>' + esc(metric[0]) + '</b>' + esc(line.slice(metric.index + metric[0].length))
    else if (pair) copy = `<strong>${esc(pair[1])}</strong>${esc(pair[2])}`
    else if (kind === 'end' && /^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/i.test(line)) copy = `<b>${copy}</b>`
    return `<section>${number}<p>${copy}</p></section>`
  }).join('')
  const tags = (card.tags || []).map(tag => '#' + esc(tag.replace(/^#/, ''))).join('　')
  const artFirst = ['cover','steps','list'].includes(kind) && !image
  return `<header class="ss-head"><span>${esc(card.badge || labels[kind])}</span><i></i>${num(index+1)} / ${num(total)}</header>
  ${closing || `<main class="cd-main ss-page ss-${kind}${dense ? ' ss-dense' : ''}${image ? ' ss-photo' : ''}">
    ${title ? `<h1>${title}</h1>` : ''}
    ${card.accent ? `<div class="ss-lead">${esc(card.accent)}</div>` : ''}
    ${artFirst ? landscapeHtml : ''}
    ${image ? `<figure data-xhs-slot="image">${image}</figure>` : ''}
    ${rows ? `<div class="ss-lines">${rows}</div>` : ''}
    ${artFirst ? '' : landscapeHtml}
  </main>`}
  <footer class="ss-foot"><strong>${esc(card.callout || author)}</strong>${tags ? `<span>${tags}</span>` : ''}</footer>`
}

export const shanshuiCss = `
.xhs-artboard .ss-head, .xhs-artboard .ss-page, .xhs-artboard .ss-foot {
  --ss-red:#C54D37; --ss-serif:"Songti SC","STSong","Noto Serif CJK SC",serif;
  --ss-jade:color-mix(in srgb,var(--xhs-accent) 76%,var(--xhs-ink));
  --ss-rule:color-mix(in srgb,var(--xhs-accent) 25%,transparent);
  overflow-wrap:anywhere;
}
.ss-head { display:flex; align-items:center; gap:24px; font:500 23px/1.5 var(--ss-serif); letter-spacing:3px; color:var(--ss-jade); }
.ss-head::before { content:""; width:15px; height:15px; background:var(--ss-red); transform:rotate(45deg); }
.ss-head i { height:1px; background:var(--ss-rule); flex:1; }
.xhs-artboard .ss-page { justify-content:space-evenly; gap:22px; font-size:calc(36px * var(--xhs-scale,1)); }
.ss-page > * { flex:none; }
.ss-page h1 { font:700 72px/1.22 var(--ss-serif); text-wrap:balance; letter-spacing:2px; }
.ss-cover h1 { font-size:100px; }
.ss-end h1, .ss-quote h1 { font-size:80px; }
.ss-lead { color:var(--ss-jade); font:600 36px/1.45 var(--ss-serif); }
.ss-art { width:100%; height:auto; display:block; align-self:center; }
.ss-lines { display:grid; gap:24px; line-height:1.52; }
.ss-lines section { display:flex; align-items:baseline; gap:24px; }
.ss-lines p { min-width:0; }
.ss-lines i { font:500 32px/1.45 Georgia,serif; color:var(--ss-jade); }
.ss-lines strong { display:block; color:var(--ss-jade); font:700 1.14em/1.45 var(--ss-serif); margin-bottom:6px; }
.ss-lines b { color:var(--ss-jade); font:600 1.56em/1.16 Georgia,var(--ss-serif); }
.ss-cover .ss-lines, .ss-grid .ss-lines, .ss-compare .ss-lines, .ss-metrics .ss-lines { grid-template-columns:repeat(2,minmax(0,1fr)); column-gap:50px; }
.ss-lines section:last-child:nth-child(odd) { grid-column:1 / -1; }
.ss-compare section, .ss-grid section, .ss-list section, .ss-metrics section { padding-top:12px; border-top:1px solid var(--ss-rule); }
.ss-compare section { flex-direction:column; gap:5px; }
.ss-grid section::before { content:""; flex:none; width:12px; height:12px; background:var(--ss-red); transform:rotate(45deg); }
.ss-steps section { position:relative; align-items:center; }
.ss-steps i { flex:none; width:62px; line-height:62px; border-radius:50%; text-align:center; color:var(--xhs-bg); background:var(--xhs-accent); }
.ss-steps section:not(:last-child)::after { content:""; position:absolute; left:30px; width:1px; background:var(--ss-rule); top:calc(50% + 31px); bottom:-24px; }
.ss-quote .ss-lines { padding-left:48px; border-left:3px solid var(--xhs-accent); font:600 48px/1.55 var(--ss-serif); }
.ss-quote .ss-lines section:only-child { font-size:1.18em; }
.ss-end .ss-lines { font-size:1.15em; gap:28px; }
.ss-end .ss-lines b { font:600 1.32em/1.3 monospace; }
.ss-finale h1 { font-size:94px; line-height:1.2; max-width:9.6em; line-break:strict; }
.ss-finale h1 span { color:var(--ss-red); }
.ss-opening p { margin-top:32px; font:500 1.1em/1.55 var(--ss-serif); text-wrap:pretty; }
.ss-opening p + p { margin-top:8px; }
.ss-postscript { border-left:4px solid var(--ss-jade); padding-left:32px; line-height:1.6; }
.ss-postscript p + p { margin-top:8px; }
.ss-postscript b { font:600 1.06em/1.4 monospace; color:var(--ss-jade); }
.ss-finale.ss-short { font-size:calc(31px * var(--xhs-scale,1)); gap:16px; }
.ss-short h1 { font-size:68px; max-width:none; }
.ss-short .ss-art { width:68%; }
.ss-page.ss-dense, .ss-page.ss-photo { font-size:calc(31px * var(--xhs-scale,1)); gap:16px; }
.ss-dense .ss-lines { gap:16px 36px; font-size:1em; }
.ss-dense .ss-art { width:65%; }
.ss-page figure { width:100%; height:440px; overflow:hidden; }
.ss-page.ss-dense figure { height:360px; }
.ss-page figure img { display:block; width:100%; height:100%; object-fit:contain; }
.ss-photo .ss-art { width:36%; align-self:flex-end; }
.ss-foot { display:flex; flex-wrap:wrap; align-items:baseline; gap:10px 30px; border-top:1px solid var(--ss-rule); padding-top:20px; }
.ss-foot:has(> strong:only-child:empty), .ss-foot strong:empty { display:none; }
.ss-foot strong { font:700 34px/1.4 var(--ss-serif); }
.ss-foot span { margin-left:auto; font-size:24px; color:var(--ss-jade); }
`

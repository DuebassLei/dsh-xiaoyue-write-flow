// Studio's inline SMIL renderer. All geometry is in a 750 unit viewBox.
// Base values are the finished state, including when a reader strips animation.

const escapeText = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const num = n => Math.round(n * 100) / 100
const index = i => String(i + 1).padStart(2, '0')
const rect = (x, y, w, h, fill, r = 0, animation = '') =>
  `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="${r}" fill="${fill}">${animation}</rect>`
const dot = (x, y, r, fill, stroke = 'none', width = 2) =>
  `<circle cx="${num(x)}" cy="${num(y)}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`
const path = (d, stroke, width = 2, fill = 'none') =>
  `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`
const text = (x, y, s, size, fill, weight = 500, anchor = 'start') =>
  `<text x="${num(x)}" y="${num(y)}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${escapeText(s)}</text>`
const center = (x, y, s, size, fill, weight = 700) => text(x, y, s, size, fill, weight, 'middle')
const group = (x, y, body) => `<g transform="translate(${num(x)} ${num(y)})">${body}</g>`
const ease = 'keyTimes="0;1" calcMode="spline" keySplines="0.19 0.82 0.25 1"'
const grow = (w, t) => `<animate attributeName="width" values="0;0;${num(w)}" keyTimes="0;${num(t / (t + 0.85))};1" dur="${num(t + 0.85)}s" calcMode="spline" keySplines="0 0 1 1;0.19 0.82 0.25 1"/>`
// A short hold before a staggered reveal. No invisible base elements.
function enter(body, t, dx = 0, dy = 14) {
  const delay = num(t / (t + 0.48))
  return `<g><animate attributeName="opacity" values="0;0;1" keyTimes="0;${delay};1" dur="${num(t + 0.48)}s"/><animateTransform attributeName="transform" type="translate" values="${dx} ${dy};0 0" begin="${num(t)}s" dur="0.48s" ${ease}/>${body}</g>`
}
// The later animation overrides the initial hold on click, or automatically.
// Without SMIL both disappear and the complete content stays readable.
function reveal(body, t, hit) {
  const begin = `begin="click;${num(t)}s" restart="never"`
  return `<g><animate attributeName="opacity" values="0;0" dur="${num(t)}s"/><animate attributeName="opacity" values="0;1" ${begin} dur="0.36s" fill="freeze"/><animateTransform attributeName="transform" type="translate" values="0 12;0 0" ${begin} dur="0.42s" ${ease}/>${body}<g opacity="0">${hit}</g></g>`
}
function tap(x, y, w, h, content, persist = false) {
  const motion = persist ? 'values="0;1" dur="0.22s" fill="freeze"' : 'values="0;1;1;0" keyTimes="0;0.12;0.82;1" dur="2.5s"'
  return `<g opacity="0"><animate attributeName="opacity" begin="click" ${motion}/>${content}<g opacity="0">${rect(x, y, w, h, '#FFFFFF')}</g></g>`
}

function measure(s, size) {
  return [...s].reduce((w, c) => w + size * (/[^\x00-\x7f]|[MW@]/.test(c) ? 1.02 : /[il.,: ]/.test(c) ? 0.35 : 0.68), 0)
}
function block(s, width, size, fill, weight = 500, align = 'start') {
  const lines = []
  let line = ''
  for (const c of s) {
    if (line && measure(line + c, size) > width) {
      lines.push(line)
      line = ''
    }
    line += c
  }
  if (line) lines.push(line)
  const step = Math.ceil(size * 1.38)
  return {
    h: step * lines.length,
    draw: (x, y) => lines.map((l, i) => text(x, y + i * step + size, l, size, fill, weight, align)).join(''),
  }
}

function parse(lines, kind) {
  const literal = kind === 'svg-quote'
  const rows = []
  let quote = '', note = ''
  for (const raw of lines) {
    const s = raw.trim()
    if (!s) continue
    if (!literal && s.startsWith('>')) { quote = s.slice(1).trim(); continue }
    if (kind === 'svg-concept' && s.startsWith('!')) { note = s.slice(1).trim(); continue }
    if (!literal && /^[| :\-]+$/.test(s) && s.includes('-') && s.includes('|')) continue
    const cells = literal ? [s] : s.replace(/^\||\|$/g, '').replaceAll('★', '').split('|').map(v => v.trim())
    rows.push({ cells, hot: s.includes('★') })
  }
  if (!rows.length) throw new Error('empty card')
  if (literal && rows.length !== 1) throw new Error('invalid excerpt')
  if (kind === 'svg-orbit' || kind === 'svg-funnel' || kind === 'svg-faq') {
    const faq = kind === 'svg-faq'
    if (rows.length < (faq ? 1 : 3) || rows.length > (faq ? 3 : 5)
      || rows.some(r => r.cells.length !== 2 || r.cells.some(c => !c))) throw new Error('invalid rows')
  }
  return { rows, quote, note }
}

export function drawStudioCard(kind, title, lines, theme) {
  const { rows, quote, note } = parse(lines, kind)
  const poster = kind === 'svg-quote', orbit = kind === 'svg-orbit'
  const dark = orbit || ['dark', 'noir'].includes(theme.st)
  const paper = dark ? '#15252A' : poster || ['song', 'press', 'muse'].includes(theme.st) ? '#FBF6EC' : '#FFFFFF'
  const ink = dark ? '#F6F5EE' : '#17262B', muted = dark ? '#B5C5CA' : '#56656B'
  const main = dark ? theme.line : theme.main, on = dark ? '#14242C' : '#FFFFFF'
  const pale = dark ? '#263C42' : theme.soft, tint = dark ? '#344D54' : theme.tint
  const rule = dark ? '#3C5257' : '#DDE4E5'
  const out = []
  const heading = block(title, 570, poster ? 25 : 34, poster ? main : ink, 750)
  out.push(heading.draw(40, 29))
  const hint = { 'svg-timeline': '轻点时间', 'svg-compare': '轻点揭晓', 'svg-phone': '轻点消息', 'svg-steps': '轻点打勾', 'svg-bars': '轻点柱子', 'svg-concept': '轻点节点' }[kind]
  if (hint) out.push(text(710, 60, hint, 20, muted, 500, 'end'))
  else if (!poster) {
    // Small editorial equalizer, animated independently of the text.
    ;[16, 32, 23, 11].forEach((h, i) => out.push(enter(rect(656 + i * 14, 53 - h / 2, 7, h, main, 3), i * 0.11)))
  }
  let y = 49 + heading.h
  const ruleAt = top => rect(40, top, 670, 2, rule)
  const add = (item, x = 40, gap = 14) => { out.push(item.draw(x, y)); y += item.h + gap }
  const pair = (row, a, b) => {
    const [name, desc] = row.cells
    return [block(name, a, 26, ink, 700), block(desc || '', b, 24, muted)]
  }
  if (kind === 'svg-steps') {
    rows.forEach((row, i) => {
      const [a, b] = pair(row, 500, 500)
      const h = a.h + b.h + 26, cy = y + h / 2
      if (i) out.push(rect(123, y, 587, 2, rule))
      out.push(enter(center(70, cy + 13, index(i), 38, main) + a.draw(123, y + 11)
        + b.draw(123, y + 14 + a.h) + dot(680, cy, 18, pale, main, 2.5), 0.12 + i * 0.32, -16, 0))
      out.push(tap(40, y, 670, h, dot(680, cy, 20, main) + path(`M670 ${cy}l7 7 13 -15`, on, 4), true))
      y += h
    })
  } else if (kind === 'svg-breakdown') {
    const lw = Math.min(216, Math.max(102, ...rows.map(r => measure(r.cells[0], 24) + 32)))
    rows.forEach(({ cells: [label, value], hot }, i) => {
      const a = block(label, lw - 24, 24, hot ? on : main, 700, 'middle')
      const b = block(value, 640 - lw, 27, ink, hot ? 750 : 500)
      const h = Math.max(a.h, b.h) + 32, t = 0.1 + i * 0.42
      const w = Math.min(666 - lw, measure(value, 27) + 18)
      out.push(enter(rect(40, y + 6, lw, h - 12, hot ? main : tint, 12)
        + a.draw(40 + lw / 2, y + (h - a.h) / 2)
        + rect(54 + lw, y + h - 26, w, 12, hot && !dark ? theme.mark : tint, 3, grow(w, t + 0.2))
        + b.draw(63 + lw, y + (h - b.h) / 2), t, -12, 0))
      y += h + 10
    })
  } else if (kind === 'svg-compare') {
    if (rows.length < 2) throw new Error('missing comparison')
    const top = y
    const columns = []
    rows.forEach(({ cells: [before, after] }, i) => {
      const a = block(before, 264, i ? 25 : 27, i ? muted : ink, i ? 500 : 750, 'middle')
      const b = block(after, 264, i ? 25 : 27, i ? ink : on, 700, 'middle')
      const h = Math.max(a.h, b.h) + 31
      if (!i) columns.push(rect(394, y, 316, h, main, 12))
      if (i > 1) columns.push(rect(66, y, 264, 2, rule), rect(420, y, 264, 2, paper))
      columns.push(enter(a.draw(198, y + (h - a.h) / 2), i * 0.12, -10, 0))
      const right = b.draw(552, y + (h - b.h) / 2)
      const arrow = dot(375, y + h / 2, 23, paper) + path(`M364 ${y + h / 2}h22m-8 -8l8 8 -8 8`, main, 3)
      columns.push(i ? reveal(arrow + right, 0.55 + i * 0.58, rect(40, y, 670, h, '#FFFFFF')) : right)
      y += h
    })
    out.push(rect(40, top, 316, y - top, dark ? pale : '#F2F4F5', 14), rect(394, top, 316, y - top, tint, 14), ...columns)
  } else if (kind === 'svg-table') {
    const n = rows[0].cells.length
    if (n < 2 || rows.length < 2 || rows.some(r => r.cells.length !== n)) throw new Error('invalid columns')
    // Wide tables are split into bands, repeating the first column for context.
    const bands = []
    for (let start = 1; start < n; start += 4) {
      bands.push(rows.map(({ cells, hot }) => ({ cells: [cells[0], ...cells.slice(start, start + 4)], hot })))
    }
    bands.forEach((band, bandIndex) => {
      if (bandIndex) y += 22
      const count = band[0].cells.length
      const w = 670 / count, size = count > 4 ? 21 : 25
      band.forEach(({ cells, hot }, i) => {
        const parts = cells.map((s, j) => block(s, w - 36, size, !i ? on : hot ? main : ink, !i || hot || !j ? 700 : 500))
        const h = Math.max(...parts.map(p => p.h)) + 30
        let row = !i ? rect(40, y, 670, h, main, 9) : hot ? rect(40, y, 670, h, tint) + rect(40, y, 6, h, main) : ruleAt(y + h - 2)
        parts.forEach((p, j) => { row += p.draw(58 + w * j, y + (h - p.h) / 2) })
        out.push(enter(row, i * 0.26, -16, 0))
        y += h
      })
    })
  } else if (kind === 'svg-bars') {
    const values = rows.map(r => Number(r.cells[1].replace(/[,%\s]/g, '')))
    const max = Math.max(...values) || 1
    if (!Number.isFinite(max) || Math.min(...values) < 0) throw new Error('invalid value')
    rows.forEach(({ cells: [label, value, display], hot }, i) => {
      const v = values[i], w = 670 * (v / max), t = 0.1 + i * 0.35
      const a = block(label, 320, 25, ink, 650)
      const b = block(display && /\d/.test(display) ? display : value + (display || ''), 320, 28, main, 750, 'end')
      const h = Math.max(a.h, b.h) + 57
      const track = y + h - 46
      out.push(enter(a.draw(40, y) + b.draw(710, y) + rect(40, track, 670, 19, tint, 9)
        + rect(40, track, w, 19, hot || v === max ? main : theme.line, 9, grow(w, t)), t))
      const tip = v === max ? '最高值' : '最高值的 ' + Math.round(v / max * 100) + '%'
      out.push(tap(40, y, 670, h, rect(250, track - 12, 250, 43, ink, 21) + center(375, track + 17, tip, 21, paper)))
      y += h
    })
    y -= 15
  } else if (kind === 'svg-timeline') {
    const perLine = rows.length > 4 ? 3 : 4
    for (let start = 0; start < rows.length; start += perLine) {
      const chunk = rows.slice(start, start + perLine)
      const w = 670 / chunk.length
      const points = chunk.map(({ cells: [date, label] }) => [block(date, w - 12, 27, main, 750, 'middle'), block(label, w - 12, 24, ink, 550, 'middle')])
      const cy = y + Math.max(...points.map(p => p[0].h)) + 45
      out.push(rect(40, cy - 2, 670, 4, tint), rect(40, cy - 2, 670, 4, main, 2, grow(670, 0.25 + start * 0.48)))
      points.forEach(([a, b], i) => {
        const x = 40 + (i + 0.5) * w
        out.push(a.draw(x, cy - 32 - a.h), dot(x, cy, 18, paper, main, 4),
          reveal(dot(x, cy, 10, main) + b.draw(x, cy + 32), 0.65 + (start + i) * 0.48, rect(x - w / 2, y, w, cy - y + b.h + 40, '#FFFFFF')))
      })
      y = cy + Math.max(...points.map(p => p[1].h)) + 62
    }
  } else if (kind === 'svg-concept') {
    add(block(rows[0].cells[0], 670, 26, muted))
    rows.slice(1).forEach(({ cells: [label, ...nodes] }, i) => {
      if (!nodes.length) throw new Error('missing nodes')
      const a = block(label, 152, 23, i ? on : ink, 700, 'middle')
      const width = 472 / Math.min(4, nodes.length)
      const items = nodes.map(s => block(s, width - 12, 22, i ? main : muted, i ? 700 : 500, 'middle'))
      const tracks = []
      let offset = 0
      for (let j = 0; j < items.length; j += 4) {
        const slice = items.slice(j, j + 4)
        const t = 0.22 + i * 0.65 + j * 0.12
        const cy = offset + 16
        const length = (slice.length - 1) * width
        const start = 474 - length / 2
        tracks.push(rect(start, cy - 2, length, 4, i ? main : rule, 2, grow(length, t)))
        slice.forEach((item, k) => {
          const x = start + k * width
          tracks.push(enter(dot(x, cy, 11, i ? main : paper, i ? paper : muted, 3) + item.draw(x, cy + 17), t + k * 0.22))
          tracks.push(tap(x - width / 2, cy - 16, width, item.h + 34, dot(x, cy, 16, 'none', main, 3)))
        })
        offset += Math.max(...slice.map(item => item.h)) + 44
      }
      const h = Math.max(a.h + 24, offset)
      out.push(rect(40, y + 7, 178, h - 14, i ? main : tint, 12), a.draw(129, y + (h - a.h) / 2),
        group(0, y + (h - offset) / 2, tracks.join('')))
      y += h + 12
    })
    if (note) add(block(note, 670, 24, main, 700))
  } else if (kind === 'svg-phone') {
    add(block(rows[0].cells[0], 670, 22, muted))
    const top = y
    const bubbles = []
    y += 42
    rows.slice(1).forEach(({ cells: [name, who, message] }, i) => {
      const me = /^(我|me|用户)$/i.test(who)
      const width = Math.min(266, measure(message, 22) + 34), x = me ? 385 - width : 67
      const a = block(name, 218, 24, ink, 700), b = block(who, 218, 20, muted)
      const c = block(message, 232, 22, me ? on : ink, 600)
      const h = Math.max(a.h + b.h, c.h + 26) + 26
      bubbles.push(enter(center(442, y + h / 2 + 9, index(i), 24, main)
        + a.draw(486, y + 10) + b.draw(486, y + 13 + a.h), i * 0.23),
      reveal(rect(x, y + 10, width, c.h + 26, me ? main : paper, 18) + c.draw(x + 16, y + 23), 0.55 + i * 0.82, rect(50, y, 660, h, '#FFFFFF')))
      y += h
    })
    y += 40
    out.push(rect(40, top, 372, y - top, '#121B23', 39), rect(49, top + 9, 354, y - top - 18, tint, 31),
      rect(180, top + 17, 92, 16, '#121B23', 8), rect(171, y - 25, 110, 6, '#121B23', 3), ...bubbles)
  } else if (orbit) {
    const top = y
    const items = rows.map(row => pair(row, 312, 312))
    const h = Math.max(306, items.reduce((sum, [a, b]) => sum + a.h + b.h + 23, 0))
    const cy = top + h / 2
    out.push(dot(190, cy, 131, 'none', tint), dot(190, cy, 98, 'none', tint),
      dot(190, cy, 64, pale, main), center(190, cy + 18, String(rows.length).padStart(2, '0'), 51, main))
    let offset = 0
    items.forEach(([a, b], i) => {
      const angle = i * 2 * Math.PI / items.length - Math.PI / 2
      const x = 190 + 130 * Math.cos(angle), yy = cy + 130 * Math.sin(angle)
      const t = 0.12 + i * 0.45
      out.push(enter(dot(x, yy, 23, main) + center(x, yy + 7, index(i), 19, on), t),
        enter(text(350, top + offset + 24, index(i), 21, main, 700) + a.draw(395, top + offset)
          + b.draw(395, top + offset + a.h), t, 12, 0))
      offset += a.h + b.h + 23
    })
    y += h
  } else if (kind === 'svg-funnel') {
    const d = 116 / rows.length
    rows.forEach((row, i) => {
      const [a, b] = pair(row, 319, 319)
      const h = a.h + b.h + 32, t = 0.1 + i * 0.4
      const w = 160 - i * d
      const shape = path(`M-${w} 0H${w}L${w - d} ${h - 9}H-${w - d}Z`, 'none', 0, main)
      out.push(group(202, y, enter(`<g opacity="${num(i === rows.length - 1 ? 1 : 0.16 + 0.42 * i / (rows.length - 1))}">${shape}</g>`
        + center(0, h / 2 + 5, index(i), 27, i + 1 === rows.length ? on : ink), t, 0, -18)),
      enter(a.draw(390, y + 9) + b.draw(390, y + 9 + a.h), t + 0.15, 16, 0))
      y += h
    })
  } else if (poster) {
    const sentence = rows[0].cells[0]
    const body = block(sentence, 596, sentence.length > 45 ? 37 : 50, ink, 700)
    out.push(ruleAt(y), group(55, y + 30, [0, 45].map(x => group(x, 0,
      path('M0 55V36Q0 9 31 0L34 9Q16 17 16 28H34V55Z', 'none', 0, main))).join('')))
    y += 111
    out.push(enter(`<g font-family="Songti SC,STSong,SimSun,serif">${body.draw(78, y)}</g>`, 0.18))
    y += body.h + 32
    out.push(rect(79, y, 134, 6, main, 3, grow(134, 0.68)))
    y += 24
  } else if (kind === 'svg-faq') {
    rows.forEach(({ cells: [question, answer] }, i) => {
      const a = block(question, 592, 27, ink, 750), b = block(answer, 592, 24, muted)
      const t = 0.1 + i * 0.65
      out.push(ruleAt(y), enter(text(44, y + 45, 'Q', 33, main, 750) + a.draw(112, y + 17), t))
      y += a.h + 29
      out.push(enter(path(`M52 ${y + 2}v16h22l-7 -7m7 7 -7 7`, main, 3) + b.draw(112, y), t + 0.35, -12, 0))
      y += b.h + 24
    })
  } else throw new Error('unknown card')
  if (quote) {
    out.push(ruleAt(y + 6))
    y += 25
    add(block(quote, 670, 25, main, 700, 'middle'), 375, 0)
  }
  const h = y + 34
  const radius = ['swiss', 'press', 'min', 'song'].includes(theme.st) ? 2 : 24
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 750 ${h}" width="100%" style="display:block;max-width:100%;height:auto;margin:0 auto;font-family:'PingFang SC','Microsoft YaHei',sans-serif">${rect(0, 0, 750, h, rule, radius)}${rect(2, 2, 746, h - 4, paper, radius)}${out.join('')}</svg>`
}

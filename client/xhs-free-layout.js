// Geometry is always in 1080 × 1440 design pixels, independent of canvas zoom.
const metaSelector = 'footer,.cd-footer,small,[class*="badge"],[class*="folio"],[class*="page-no"]'

function intersects(a, b) {
  return b.right > b.left && b.bottom > b.top && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

function hasCollision(rects) {
  const sorted = [...rects].sort((a, b) => a.top - b.top)
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]
    for (let j = i + 1; j < sorted.length && sorted[j].top < a.bottom; j++) {
      const b = sorted[j]
      if (a.node === b.node && Math.abs(a.top-b.top) < 1) continue
      const width = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const height = Math.min(a.bottom, b.bottom) - b.top
      if (width > 10 && height > Math.min(a.bottom - a.top, b.bottom - b.top) * (a.node === b.node ? .18 : .42)) return true
    }
  }
  return false
}

export function readXhsPage(root, layout = false) {
  const board = root.getBoundingClientRect()
  const scale = board.height / 1440
  if (!scale || !board.width) return null
  const rect = r => ({
    left: (r.left - board.left) / scale, right: (r.right - board.left) / scale,
    top: (r.top - board.top) / scale, bottom: (r.bottom - board.top) / scale,
  })
  const cache = new Map()
  function bounds(el) {
    if (el === root) return { left:0, top:0, right:1080, bottom:1440, opacity:1, zoom:1 }
    if (cache.has(el)) return cache.get(el)
    const cs = getComputedStyle(el)
    const box = { ...bounds(el.parentElement) }
    box.opacity *= Number(cs.opacity)
    box.zoom *= parseFloat(cs.zoom) || 1
    if (cs.display === 'none') box.opacity = 0
    if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
      const r = rect(el.getBoundingClientRect())
      if (cs.overflowX !== 'visible') {
        box.left = Math.max(box.left, r.left)
        box.right = Math.min(box.right, r.right)
      }
      if (cs.overflowY !== 'visible') {
        box.top = Math.max(box.top, r.top)
        box.bottom = Math.min(box.bottom, r.bottom)
      }
    }
    cache.set(el, box)
    return box
  }

  const text = [], ink = [], media = []
  const range = document.createRange()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let clipped = false
  while (walker.nextNode()) {
    const node = walker.currentNode
    const el = node.parentElement
    const copy = node.textContent.trim()
    if (!copy || el.closest('style,script,[data-xhs-decor],.xhs-ambient-decor')) continue
    const svg = el.closest('svg')
    if (svg && !el.closest('text')) continue
    const cs = getComputedStyle(el)
    const box = bounds(el)
    const paint = svg ? cs.fill : cs.webkitTextFillColor || cs.color
    if (box.opacity < .12 || cs.visibility !== 'visible' || paint === 'none' ||
        (/^rgba\(.*,[ ]*0\)$/.test(paint) && cs.backgroundClip !== 'text')) continue
    range.selectNodeContents(node)
    let visible = false
    for (const raw of range.getClientRects()) {
      if (!raw.width || !raw.height) continue
      const r = rect(raw)
      if (!intersects(r, box)) { clipped = true; continue }
      if (r.left < box.left - 5 || r.right > box.right + 5 || r.top < box.top - 6 || r.bottom > box.bottom + 6) clipped = true
      ink.push({ ...r, node })
      visible = true
    }
    if (visible) text.push({
      ...(layout ? { el } : {}), copy, size: parseFloat(cs.fontSize) * box.zoom,
      meta: Boolean(el.closest(metaSelector)), font: cs.fontFamily, color: cs.color,
    })
  }
  const overlap = hasCollision(ink)
  const glyphs = ink.slice()
  let broken = false, distorted = false, artwork = false, pending = false, hasImage = false
  for (const el of root.querySelectorAll('img,svg')) {
    if (el.closest('.xhs-ambient-decor, [data-xhs-decor]') || bounds(el).opacity < .12) continue
    const img = el.localName === 'img'
    if (getComputedStyle(el).visibility !== 'visible') continue
    if (img && !el.complete) pending = true
    if (img && el.complete && !el.naturalWidth) broken = true
    const r = rect(el.getBoundingClientRect())
    const w = r.right - r.left, h = r.bottom - r.top
    if (w < 40 || h < 40 || !intersects(r, bounds(el))) continue
    if (img) hasImage = true
    if (img && getComputedStyle(el).objectFit === 'fill' && el.naturalWidth && el.naturalHeight) {
      const ratio = (w / h) / (el.naturalWidth / el.naturalHeight)
      if (ratio > 1.3 || ratio < .77) distorted = true
    }
    // Ignore a full-page decorative border, not every tall illustration.
    if (!img && getComputedStyle(el).position === 'absolute' &&
        !el.querySelector('text,image,foreignObject') &&
        (el.matches('[data-xhs-background],.background,.bg,[class$="-background"]') ||
         (w >= 1030 && h >= 1380 && (el.matches('[aria-hidden="true"]') ||
          !el.querySelector('path,polygon,polyline,circle,ellipse,use'))))) continue
    if (w * h > 90000) artwork = true
    if (img && el.naturalWidth && el.naturalHeight && getComputedStyle(el).objectFit === 'contain') {
      // Only the painted part of a letterboxed screenshot carries visual weight.
      const ratio = Math.min(w / el.naturalWidth, h / el.naturalHeight)
      const dx = (w - el.naturalWidth * ratio) / 2, dy = (h - el.naturalHeight * ratio) / 2
      r.left += dx
      r.right -= dx
      r.top += dy
      r.bottom -= dy
    }
    if (layout) {
      const box = bounds(el)
      const cut = r.left < box.left - 4 || r.right > box.right + 4 || r.top < box.top - 4 || r.bottom > box.bottom + 4
      // Compare individual text nodes so an existing caption does not mask a new collision.
      const covered = new Set(glyphs.filter(t => intersects(t, r) && !el.contains?.(t.node)).map(t => t.node))
      media.push({ ...r, el, img, cut, covered })
    }
    ink.push(r)
  }
  let end = 0, gap = 0
  for (const r of ink.sort((a, b) => a.top - b.top)) {
    if (end) gap = Math.max(gap, r.top - end)
    end = Math.max(end, r.bottom)
  }
  const letter = root.classList?.contains('is-free-letter') &&
    text.some(t => !t.meta && t.size >= 42 && t.copy.length >= 2) &&
    text.filter(t => !t.meta).reduce((n,t) => n + t.copy.length, 0) <= 110 &&
    (artwork || text.some(t => t.meta && t.copy.length >= 2) ||
      (end >= 1000 && text.some(t => t.size >= 22 && t.size < 42 && t.copy.length >= 4)))
  const intentionalSpace = Boolean(root.classList?.contains('is-free-art') || letter)
  return { text, intentionalSpace, gap, end, overlap, clipped, broken, distorted, pending, artwork, hasImage,
    ...(layout ? { ink, media } : {}),
    changes: root.dataset.layoutChanges || '',
    fallback: root.dataset.fallbackApplied === '1',
    violations: (root.dataset.balanceViolations || '').split(',').filter(Boolean) }
}

function primaryTitle(root, main) {
  for (const selector of ['h1', 'h2', '.cd-title-xl,.cd-title', '[class$="-title"]:not(.cd-slot-title)']) {
    for (const scope of main ? [main, root] : [root]) {
      const el = scope.querySelector(selector)
      if (el && !el.closest('footer,.cd-slot') &&
          (!selector.startsWith('[') || !el.closest('header,.cd-header'))) return el
    }
  }
  return null
}

function phraseBreak(title) {
  if (title.childNodes.length !== 1 || title.firstChild.nodeType !== 3) return 0
  const value = title.textContent
  const split = value.search(/[，、：。！？]/) + 1
  return split >= 3 && split >= value.length / 2 && value.length - split >= 3 ? split : 0
}

// Reward the actual break, not the CSS that attempted it.
function breaksAt(title, split) {
  const range = document.createRange()
  range.setStart(title.firstChild, 0)
  range.setEnd(title.firstChild, split)
  if (range.getClientRects().length !== 1) return false
  range.setEnd(title.firstChild, split + 1)
  return range.getClientRects().length > 1
}

// Penalize very short last lines. Explicit breaks are an editorial choice.
function headingPenalty(ink, title) {
  if (!title || title.querySelector('br')) return 0
  const lines = []
  for (const r of ink) {
    if (!r.node || !title.contains(r.node)) continue
    const line = lines.find(l => Math.min(l.bottom, r.bottom) - Math.max(l.top, r.top) > 6)
    if (!line) lines.push({ ...r })
    else {
      line.left = Math.min(line.left, r.left)
      line.right = Math.max(line.right, r.right)
    }
  }
  if (lines.length < 2) return 0
  const widths = lines.map(l => l.right - l.left)
  const last = lines.at(-1)
  const orphan = widths.at(-1) < (last.bottom - last.top) * 1.45
  const split = phraseBreak(title)
  if (split && !orphan && lines.length === 2 && breaksAt(title, split)) return 0
  return (orphan ? 80 : 0) + (split ? 6 : 0) + Math.max(0, .67 - Math.min(...widths) / Math.max(...widths)) * 55
}

// A range of plausible optical centres is preferable to forcing symmetry.
// An illustration contributes less weight per pixel than solid type.
export function layoutProfile(page, title, artPage) {
  let mass = 0, momentX = 0, momentY = 0
  for (const r of page.ink) {
    const weight = (r.right - r.left) * (r.bottom - r.top) * (r.node ? 1 : .45)
    mass += weight
    momentX += weight * (r.left + r.right) / 2
    momentY += weight * (r.top + r.bottom) / 2
  }
  const x = mass ? momentX / mass : 540
  const y = mass ? momentY / mass : 720
  const body = page.text.some(t => t.el) ? bodyBlocks(page.text, title) : page.text.filter(t => !t.meta && t.copy.length >= 6 && t.size >= 12 && t.size < 42)
  const chars = body.reduce((sum, t) => sum + t.copy.length, 0)
  const sparse = !artPage && (chars >= 16 || page.hasImage) && (page.gap > 245 || page.end < 1090 || y < 460)
  const target = sparse && chars < 110 ? 34 : 26
  const typeCost = body.reduce((sum, t) => sum + Math.max(0, target - t.size) * t.copy.length, 0) / Math.max(chars, 1)
  const heading = headingPenalty(page.ink, title)
  const spaceCost = artPage ? 0 :
    Math.max(0, page.gap - 215) / 7 + Math.max(0, 1160 - page.end) / 8 +
    Math.max(0, Math.abs(y - 685) - 140) / 6 + Math.max(0, Math.abs(x - 540) - 210) / 12
  const imageCost = page.media.reduce((sum, r) => r.img && r.right - r.left > 150
    ? sum + Math.max(0, 160000 - (r.right - r.left) * (r.bottom - r.top)) / 6000 : sum, 0)
  return { sparse, heading, score: heading + spaceCost + typeCost * 3 + imageCost + (page.distorted ? 75 : 0) }
}

// Try a natural phrase boundary without inserting a break into the user's HTML.
function phraseWidth(title) {
  const split = phraseBreak(title)
  if (!split || title.closest('[data-xhs-manual-width],[data-xhs-manual-max-width],[data-xhs-manual-max-inline-size]')) return 0
  const cs = getComputedStyle(title)
  if (!['left','start'].includes(cs.textAlign) || cs.writingMode !== 'horizontal-tb' || cs.display !== 'block') return 0
  const range = document.createRange()
  range.setStart(title.firstChild, 0)
  range.setEnd(title.firstChild, split)
  const parts = range.getClientRects()
  if (parts.length !== 1 || !title.offsetWidth) return 0
  const scale = title.getBoundingClientRect().width / title.offsetWidth
  if (!scale) return 0
  const inset = cs.boxSizing === 'border-box'
    ? ['paddingLeft','paddingRight','borderLeftWidth','borderRightWidth'].reduce((sum,k) => sum + (parseFloat(cs[k]) || 0), 0) : 0
  const limit = Math.ceil(parts[0].width / scale + inset) + 2
  return limit < (cs.boxSizing === 'border-box' ? title.offsetWidth : parseFloat(cs.width)) ? limit : 0
}

// Group short inline fragments by their nearest text block. This also keeps
// the population used for typography scoring in sync with the trial rules.
function bodyBlocks(text, title) {
  const blocks = new Map()
  for (const { el, copy, meta } of text) {
    if (!el || meta || title?.contains(el) || el.closest('header,footer,h1,h2,h3,.cd-header,.cd-footer,svg,code,pre,table,[data-xhs-decor]')) continue
    let block = el
    while (block && ['inline','contents'].includes(getComputedStyle(block).display)) block = block.parentElement
    if (!block || block.querySelector('p,div,section,ul,ol,li,blockquote,img,svg')) continue
    const cs = getComputedStyle(block)
    const size = parseFloat(cs.fontSize)
    if (size < 14 || size > 40 || cs.writingMode !== 'horizontal-tb' ||
        !['static','relative'].includes(cs.position) || cs.whiteSpace === 'nowrap' ||
        !['block','list-item'].includes(cs.display)) continue
    if (!blocks.has(block)) blocks.set(block, { el:block, size, copy:'' })
    blocks.get(block).copy += copy
  }
  return [...blocks.values()].filter(b => b.copy.length >= 6)
}

function photoRules(initial, profile, dense, rule) {
  const images = initial.media.filter(r => r.img)
  if (images.length !== 1) return ''
  const img = images[0].el
  const cs = getComputedStyle(img)
  const altered = (name, value) => img.hasAttribute('data-img-' + name) && Number(img.getAttribute?.('data-img-' + name)) !== value
  if (!img.naturalWidth || !img.naturalHeight || img.clientWidth < 240 || cs.transform !== 'none' ||
      cs.objectFit === 'cover' || ['absolute','fixed'].includes(cs.position) ||
      altered('zoom',100) || altered('pan-x',0) || altered('pan-y',0) || altered('pos-x',50) || altered('pos-y',50)) return ''
  const frame = img.parentElement.closest('.cd-shot-window,figure,.ed-fig,.ny-fig,.nb-photo,.vn-sleeve-shot,[data-xhs-slot="image"]')
  const outer = frame || img
  const viewport = frame && img.parentElement !== frame && img.parentElement.matches('.cd-shot-frame') ? img.parentElement : null
  const boxes = [...new Set([outer, viewport, img].filter(Boolean))]
  if (boxes.some(el => el.matches?.('[data-xhs-manual-height],[data-xhs-manual-max-height]'))) return ''
  const width = Math.min(944, outer.parentElement.clientWidth)
  if (width < 540) return ''
  const height = Math.round(Math.min(dense ? 340 : 550, width * img.naturalHeight / img.naturalWidth))
  if (height < 140 || !(initial.distorted || (dense ? height < img.clientHeight : profile.sparse && height > img.clientHeight + 30))) return ''
  return boxes.map(el => {
    // The bar and caption occupy their own space outside the image viewport.
    const h = el === frame ? 'auto' : height + 'px'
    const w = el.matches?.('[data-xhs-manual-width],[data-xhs-manual-max-width]') ? '' : 'width:100%!important;'
    const fit = el === img ? 'display:block!important;object-fit:contain!important;' : ''
    return rule(el, w + 'height:' + h + '!important;max-height:none!important;flex:none!important;' + fit)
  }).join('')
}

function freeCandidates(root, main, paths, initial, profile, dense, artPage, title, illustration) {
  const rule = (el, css) => paths.get(el) + '{' + css + '}\n'
  const plans = []
  const add = (label, css) => {
    if (css && !plans.some(p => p.css === css)) plans.push({ label, css })
  }
  const wrap = profile.heading > 0 && !title.style.whiteSpace && getComputedStyle(title).whiteSpace !== 'nowrap'
    ? rule(title, 'text-wrap:balance!important;line-break:strict!important;word-break:normal!important;') : ''
  if (wrap) {
    const limit = phraseWidth(title)
    if (limit) add('标题断句', rule(title, 'max-inline-size:' + limit + 'px!important;line-break:strict!important;'))
    add('标题断行', wrap)
  }
  const headings = plans.slice()
  if (!dense && illustration && !root.querySelector('[data-xhs-manual-type]')) add('插画间距', illustration)
  if (artPage && !dense) return plans

  const textBlocks = bodyBlocks(initial.text, title)
  const typeset = factor => textBlocks.map(({ el, size }) => {
    if (el.closest('[data-xhs-manual-type]') || el.closest('[data-xhs-manual-font-size]')) return ''
    const px = dense ? Math.max(22, Math.round(size * factor)) :
      Math.min(38, Math.max(23, Math.round(size * factor)))
    if (dense ? px >= size : px <= size) return ''
    const line = el.closest('[data-xhs-manual-line-height]') ? '' : 'line-height:1.48!important;'
    return rule(el, 'font-size:' + px + 'px!important;' + line)
  }).join('')
  const column = main || root.querySelector('main')
  const style = column && getComputedStyle(column)
  const flowing = style?.display === 'flex' && style.flexDirection === 'column' &&
    !column.style.justifyContent && !column.querySelector('table') &&
    !column.matches('[data-xhs-manual-gap],[data-xhs-manual-row-gap],[data-xhs-manual-justify-content]')
  const spacing = flowing && dense && parseFloat(style.rowGap) > 16
    ? rule(column, 'row-gap:16px!important;') : ''
  const spread = flowing && profile.sparse && !dense && column.clientHeight > 540
    ? rule(column, 'justify-content:space-evenly!important;') : ''
  const photo = photoRules(initial, profile, dense, rule)
  const type = typeset(dense ? .92 : profile.sparse ? 1.14 : 1)
  if (dense) {
    add('收紧间距', spacing)
    add('紧凑排版', spacing + type)
    if (photo) add('图文比例', spacing + photo + type)
  } else {
    if (type) add('正文字号', type)
    if (spread) add('段落间距', spread)
    if (photo) add('图文比例', photo)
    if (profile.sparse && type) add(spread || photo ? '图文重心' : '正文字号', typeset(1.28) + spread + photo)
  }
  // Bounded cross product: either title strategy can survive a rejected
  // aggressive layout by pairing with a milder safe alternative instead.
  const bodies = plans.slice(headings.length)
  for (const heading of headings) {
    for (const body of bodies) add(heading.label + ' · ' + body.label, heading.css + body.css)
  }
  return plans
}

function safeComposition(initial, next, copy = new Set(initial.ink.filter(t => t.node).map(t => t.node))) {
  if (!next || next.clipped || next.overlap || next.pending || next.media.length < initial.media.length ||
      (!initial.distorted && next.distorted)) return false
  if (initial.media.some(old => {
    const item = next.media.find(r => r.el === old.el)
    return !item || (item.cut && !old.cut) || [...item.covered].some(node => !old.covered.has(node))
  })) return false
  const visible = new Set(next.ink.map(r => r.node))
  if ([...copy].some(node => !visible.has(node))) return false
  return true
}

export function trialFreeLayout(root, sheet, main, paths, overflow, illustration, matchedTitle) {
  const base = sheet.textContent
  const title = matchedTitle || primaryTitle(root, main)
  const initial = readXhsPage(root, true)
  if (!initial || initial.pending || !initial.text.length) return null
  const artPage = initial.intentionalSpace
  const profile = layoutProfile(initial, title, artPage)
  const dense = overflow() > 3 || initial.clipped
  const plans = freeCandidates(root, main, paths, initial, profile, dense, artPage, title, illustration)
  // Avoid making small changes to an already well-balanced composition.
  if (!dense && !profile.sparse && !profile.heading && !initial.distorted && profile.score < 2 && !illustration) return null
  const copy = new Set(initial.ink.filter(r => r.node).map(r => r.node))
  const body = visualRoles(root,initial).body[0]
  const bodyBase = body && parseFloat(getComputedStyle(body).fontSize)
  let best = { css:'', label:'', score:dense ? Infinity : profile.score, gap:initial.gap }
  for (const plan of plans) {
    sheet.textContent = base + plan.css
    if (overflow() > 3 || root.scrollWidth > 1083) continue
    const next = readXhsPage(root, true)
    if (!safeComposition(initial,next,copy)) continue
    const candidate = layoutProfile(next, title, artPage)
    if (candidate.heading > profile.heading + 1 || candidate.score + 1 >= best.score) continue
    best = { ...plan, score:candidate.score, gap:next.gap }
  }
  sheet.textContent = base + best.css
  if (best.css && bodyBase && parseFloat(getComputedStyle(body).fontSize) !== bodyBase) best.bodyBase = bodyBase
  return best
}

// Compare like roles only. Numbers, labels and small secondary notes must not
// become the body reference just because they have the largest type.
function visualRoles(root, page) {
  const main = root.querySelector(':scope > main, .cd-main, main')
  let title = primaryTitle(root, main)
  if (!title || !page.text.some(t => title.contains(t.el))) {
    const candidates = new Map()
    for (const t of page.text) {
      if (t.meta || t.size < 40 || t.el.closest('header,footer,svg,code,pre,table')) continue
      let block = t.el
      while (block && ['inline','contents'].includes(getComputedStyle(block).display)) block = block.parentElement
      if (!block || block === root || block === main) continue
      const group = candidates.get(block) || { el:block, size:0, copy:'' }
      group.size = Math.max(group.size,t.size)
      group.copy += t.copy
      candidates.set(block,group)
    }
    title = [...candidates.values()].filter(t => t.copy.length >= 4 && /\p{L}/u.test(t.copy))
      .sort((a,b) => b.size-a.size)[0]?.el
  }
  const blocks = bodyBlocks(page.text,title).filter(b => b.size >= 18 &&
    !b.el.closest('figcaption,aside,blockquote') && /\p{L}/u.test(b.copy))
  const groups = new Map()
  for (const { el, size, copy } of blocks) {
    const cs = getComputedStyle(el)
    const key = [cs.fontFamily, cs.fontWeight, Math.round(size)].join('|')
    if (!groups.has(key)) groups.set(key, { length:0, elements:[] })
    const group = groups.get(key)
    group.length += copy.length
    group.elements.push(el)
  }
  const group = [...groups.values()].sort((a,b) => b.length-a.length)[0]
  const body = group?.length >= 12 ? group.elements : []
  return { title:title ? [title] : [], body }
}

function lockedType(el, prop) {
  const attr = { Font:'font-family', Size:'font-size', Weight:'font-weight' }[prop]
  const selector = '[data-xhs-manual-' + attr + '],[data-xhs-manual-type]'
  return Boolean(el.closest(selector) || el.querySelector(selector))
}

function elementZoom(el,root) {
  let zoom = 1
  for (let node = el; node && node !== root; node = node.parentElement) zoom *= parseFloat(getComputedStyle(node).zoom) || 1
  return zoom
}

// Computed CSS colors are normally serialized as rgb()/rgba(). Approximate
// gradient paper by the mean of its composited stops rather than the root tint.
function rgbChannels(value, paper = [255,255,255]) {
  const hit = /^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i.exec(value)
  if (!hit) return null
  const alpha = Number(hit[4] ?? 1)
  return paper.map((c,i) => c*(1-alpha) + Number(hit[i+1])*alpha)
}

function colorHex(channels) {
  return channels && '#' + channels.map(n => Math.round(n).toString(16).padStart(2,'0')).join('').toUpperCase()
}

function paperChannels(el, underneath) {
  const cs = getComputedStyle(el)
  const paper = rgbChannels(cs.backgroundColor,underneath) || underneath
  if (!cs.backgroundImage?.includes('gradient(')) return paper
  const stops = (cs.backgroundImage.match(/rgba?\([^)]+\)/g) || []).map(s => rgbChannels(s,paper)).filter(Boolean)
  return stops.length ? paper.map((_,i) => stops.reduce((sum,c) => sum+c[i],0)/stops.length) : paper
}

function pagePalette(root, board, page) {
  let paper = paperChannels(root,[255,255,255])
  let paperApproximate = Boolean(getComputedStyle(root).backgroundImage?.includes('gradient('))
  let surface = root
  while (surface) {
    surface = [...surface.children].find(el => {
      if (el.matches('svg,img,[data-xhs-decor]')) return false
      const r = el.getBoundingClientRect()
      return r.height >= board.height*.9 && r.width >= board.width*.85 && getComputedStyle(el).visibility === 'visible'
    })
    if (surface) {
      if (getComputedStyle(surface).backgroundImage?.includes('gradient(')) paperApproximate = true
      paper = paperChannels(surface,paper)
    }
  }
  const scores = new Map()
  const count = (value,weight) => {
    const color = rgbChannels(value,paper)
    if (!color || Math.max(...color)-Math.min(...color) < 50) return
    const hex = colorHex(color)
    scores.set(hex,(scores.get(hex) || 0)+weight)
  }
  for (const t of page.text) count(t.color,t.el.closest('em,strong,mark,[class*="accent"],.cd-hl') ? 4 : 1)
  for (const m of page.media) {
    if (m.img) continue
    for (const shape of [...m.el.querySelectorAll('path,circle,rect,polygon,line')].slice(0,24)) {
      const cs = getComputedStyle(shape)
      count(cs.fill,.25)
      count(cs.stroke,.25)
    }
  }
  return { paper, paperApproximate, accent:[...scores].sort((a,b) => b[1]-a[1])[0]?.[0] }
}

function visual_hasHeaderFolio(header, footer) {
  return [header, footer].some(el => el && /(?:^|\D)\d{1,2}\s*[/／]\s*\d{1,2}(?:\D|$)/.test(el.textContent))
}

function pageFurniture(root, page, board, scale) {
  const find = selector => [...root.querySelectorAll(selector)].find(el => {
    const box = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    return box.height && box.width && style.visibility === 'visible' && Number(style.opacity) > 0 &&
      box.bottom > board.top && box.top < board.bottom
  })
  const header = find('header,.cd-header,[class$="-head"],[class$="-header"],[class*="masthead"]')
  const footer = find('footer,.cd-footer,[class$="-foot"],[class$="-footer"]')
  const folio = find('[class*="folio"],[class*="page-no"],[class*="pageno"],[class*="page-num"],[data-page-number]')
  const main = find('main,.cd-main')
  const folioNode = folio || page.text.find(t => /(?:^|\D)\d{1,2}\s*[/／]\s*\d{1,2}(?:\D|$)/.test(t.copy) &&
    (header?.contains(t.el) || footer?.contains(t.el) || t.meta))?.el || null
  let folioPosition = 'none'
  if (folioNode && board.width > 0 && board.height > 0) {
    const fr = folioNode.getBoundingClientRect()
    const cx = ((fr.left + fr.right) / 2 - board.left) / board.width
    const cy = ((fr.top + fr.bottom) / 2 - board.top) / board.height
    folioPosition = cy < 0.5 ? (cx < 0.5 ? 'top-left' : 'top-right') : (cx < 0.5 ? 'bottom-left' : 'bottom-right')
  } else if (visual_hasHeaderFolio(header, footer)) {
    folioPosition = header && /(?:^|\D)\d{1,2}\s*[/／]\s*\d{1,2}(?:\D|$)/.test(header.textContent) ? 'top-right' : 'bottom-right'
  }
  const visual = {
    header:Boolean(header), footer:Boolean(footer),
    folio:Boolean(folioNode || visual_hasHeaderFolio(header, footer)),
    folioPosition,
  }
  if (footer) visual.foot = Math.round((board.bottom-footer.getBoundingClientRect().bottom)/scale)
  if (main) {
    const cs = getComputedStyle(main)
    const padding = (parseFloat(cs.paddingLeft)||0) + (parseFloat(cs.paddingRight)||0)
    visual.width = Math.round(main.getBoundingClientRect().width/scale - padding*elementZoom(main,root))
  }
  return visual
}

export function readXhsProofPage(root, onInspect = null) {
  const page = readXhsPage(root,true)
  if (!page) return null
  const roles = visualRoles(root,page)
  const board = root.getBoundingClientRect()
  const scale = board.height / 1440
  const { paper, paperApproximate, accent } = pagePalette(root,board,page)
  const visual = { locked:[], status:root.dataset.matchStatus || '', paper:colorHex(paper), accent,
    ...pageFurniture(root,page,board,scale) }
  for (const [role, elements] of Object.entries(roles)) {
    const el = elements[0]
    if (!el) continue
    // A hero wrapper can inherit body type while inline runs carry the display size.
    const run = role === 'title' && page.text.filter(t => el.contains(t.el)).sort((a,b) => b.size-a.size)[0]
    const sample = run && run.size > parseFloat(getComputedStyle(el).fontSize)*elementZoom(el,root) ? run.el : el
    const style = getComputedStyle(sample)
    visual[role+'Font'] = style.fontFamily
    const zoom = elementZoom(sample,root)
    visual[role+'Size'] = Math.round(parseFloat(style.fontSize)*zoom*10)/10
    if (role === 'body' && Number(root.dataset.bodyBase) > 0) {
      visual.bodyBase = Math.round(Number(root.dataset.bodyBase)*zoom*10)/10
    }
    const weight = ({ normal:400, bold:700 })[style.fontWeight] ?? Number(style.fontWeight)
    if (Number.isFinite(weight)) visual[role+'Weight'] = weight
    visual[role+'Color'] = colorHex(rgbChannels(style.color,paper))
    for (const prop of ['Font','Size','Weight']) {
      if (elements.some(node => lockedType(node,prop))) visual.locked.push(role+prop)
    }
  }
  const title = roles.title[0]
  const leftAlignedTitle = Boolean(title && ['left','start'].includes(getComputedStyle(title).textAlign))
  if (leftAlignedTitle) {
    const lines = page.ink.filter(t => t.node && title.contains(t.node))
    if (lines.length) visual.left = Math.round(Math.min(...lines.map(t => t.left)))
  }
  // Exclude screenshots from motif comparisons. Read painted SVG marks only.
  if (!page.hasImage) {
    const art = page.media.filter(m => !m.img && (m.bottom-m.top)*(m.right-m.left) >= 90000)
    if (!art.length) visual.illustration = '无大幅插画'
    else {
      let fills = 0, strokes = 0
      for (const m of art) {
        const shapes = m.el.querySelectorAll('path,polygon,circle,ellipse,polyline,line')
        for (const shape of [...shapes].slice(0,48)) {
          if (shape.closest('defs,clipPath,mask')) continue
          const cs = getComputedStyle(shape)
          if (cs.fill !== 'none' && shape.localName !== 'line') fills++
          if (cs.stroke !== 'none') strokes++
        }
      }
      visual.illustration = strokes > 2*fills ? '线描' : fills > 2*strokes ? '色块' : '图形混排'
    }
  }
  try {
    if (typeof onInspect === 'function') {
      onInspect({ root, page, roles, visual, board, scale })
    }
  } finally {
    // Do not keep live DOM references in the React quality snapshot.
    delete page.ink
    delete page.media
    for (const t of page.text) delete t.el
  }
  return { ...page, paperApproximate, leftApplicable: !title || leftAlignedTitle, visual }
}

export function tryVisualMatch(root, sheet, paths, overflow, match, adapt) {
  const before = readXhsPage(root,true)
  if (!before || before.pending) return 'blocked'
  const roles = visualRoles(root,before)
  const base = sheet.textContent
  const css = []
  for (const [role, elements] of Object.entries(roles)) {
    for (const el of elements) {
      const styles = []
      for (const [prop, attr] of [['Font','font-family'],['Size','font-size'],['Weight','font-weight']]) {
        const value = match[role+prop]
        if (!value || lockedType(el,prop)) continue
        const size = prop === 'Size'
        const target = size ? Math.round(value / elementZoom(el,root)*100)/100 : value
        styles.push(attr + ':' + target + (size ? 'px' : '') + '!important')
        if (size && !el.closest('[data-xhs-manual-line-height]')) {
          styles.push('line-height:' + (role === 'title' ? '1.2' : '1.48') + '!important')
        }
      }
      if (!styles.length) continue
      css.push(paths.get(el) + '{' + styles.join(';') + '}')
      // Inline accents may have explicit sizes. Keep their color and emphasis.
      if (role === 'title') {
        for (const child of el.querySelectorAll?.('span,strong,b,em,mark,i') || []) {
          const inherit = []
          if (match.titleFont && !lockedType(el,'Font')) inherit.push('font-family:inherit!important')
          if (match.titleSize && !lockedType(el,'Size')) {
            inherit.push('font-size:inherit!important')
            if (!child.closest('[data-xhs-manual-line-height]')) inherit.push('line-height:inherit!important')
          }
          if (inherit.length) css.push(paths.get(child) + '{' + inherit.join(';') + '}')
        }
      }
    }
  }
  if (!css.length) return 'protected'
  const heading = headingPenalty(before.ink, roles.title[0])
  sheet.textContent = base + '\n' + css.join('\n')
  const title = roles.title[0]
  adapt?.(title)
  const next = readXhsPage(root,true)
  if (overflow() > 3 || root.scrollWidth > 1083 || !safeComposition(before,next) ||
      headingPenalty(next.ink,title) > heading + 1) {
    sheet.textContent = base
    return 'blocked'
  }
  return 'applied'
}

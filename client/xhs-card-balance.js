import { normalizeVisualMatch } from '../src/xhs-visual-match.js'
import { trialFreeLayout, readXhsPage, tryVisualMatch } from './xhs-free-layout.js'

// Measure ink rather than panel backgrounds: a tall, nearly empty grid cell
// otherwise looks indistinguishable from a full illustration.
function measure(root, nodes, checkGap = false) {
  const board = root.getBoundingClientRect()
  const scale = board.height / 1440
  if (!scale) return null
  const lanes = Array.from({ length: 2 }, () => [])
  let overflow = 0
  const range = document.createRange()
  function record(rect) {
    if (!rect.width || !rect.height) return
    const top = (rect.top - board.top) / scale
    const bottom = (rect.bottom - board.top) / scale
    overflow = Math.max(overflow, bottom - 1440, -top,
      (rect.right - board.right) / scale, (board.left - rect.left) / scale)
    const middle = board.left + board.width / 2
    if (rect.left < middle) lanes[0].push([top, bottom])
    if (rect.right > middle) lanes[1].push([top, bottom])
  }
  for (const node of nodes) {
    if (node.nodeType === 3) {
      range.selectNodeContents(node)
      for (const rect of range.getClientRects()) record(rect)
    } else record(node.getBoundingClientRect())
  }
  let score = 0
  for (const spans of lanes) {
    if (!spans.length) continue
    spans.sort((a, b) => a[0] - b[0])
    let end = 60
    for (const [top, bottom] of spans) {
      score += Math.max(0, top - end - 100) ** 2
      end = Math.max(end, bottom)
    }
    score += Math.max(0, 1280 - end) ** 2
  }
  if (!checkGap) return { score, overflow }
  const rows = lanes.flat().sort((a, b) => a[0] - b[0])
  let bottom = 0
  let wideGap = false
  for (const [start, end] of rows) {
    if (bottom > 0 && start - bottom >= 320 && start <= 1440) wideGap = true
    bottom = Math.max(bottom, end)
  }
  return { score, overflow, wideGap }
}

function parseRgba(str) {
  const m = String(str || '').match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/)
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
}

function relativeLuminance(rgb) {
  const toLin = c => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * toLin(rgb[0]) + 0.7152 * toLin(rgb[1]) + 0.0722 * toLin(rgb[2])
}

function contrastRatio(l1, l2) {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

const DECORATIVE_TEXT_SEL = [
  '[data-xhs-decor]',
  '[aria-hidden="true"]',
  '.mo-giant-num',
  '.vn-wm',
  '.p5-no',
  '[class*="wm"]',
  '[class*="water"]',
  '[class*="ghost"]',
  '[class*="giant-num"]',
].join(', ')

function isDecorativeWatermark(el, cs, text, rootPointerEvents = 'auto') {
  if (!el) return false
  if (cs.pointerEvents === 'none' && rootPointerEvents !== 'none') return true
  if (el.closest(DECORATIVE_TEXT_SEL)) return true
  const fs = parseFloat(cs.fontSize)
  if (fs >= 64 && text.length <= 6 && !el.closest('h1, h2, h3, .cd-title, .cd-title-xl, .p1-title, .p4-big, .p7-title, .cd-metric-num')) {
    return true
  }
  return false
}

function effectiveBackground(el, root) {
  let cur = el
  while (cur && cur.nodeType === 1) {
    const cs = getComputedStyle(cur)
    const bg = parseRgba(cs.backgroundColor)
    if (bg && bg[3] >= 0.65) return { rgba: bg, owner: cur, unmeasurable: false }
    if (cs.backgroundImage && cs.backgroundImage !== 'none') {
      return { rgba: [0, 0, 0, 0], owner: cur, unmeasurable: true }
    }
    if (cur === root) break
    cur = cur.parentElement
  }
  return { rgba: [247, 247, 250, 1], owner: root, unmeasurable: false }
}

function buildContrastGuardCss(root, elements, paths) {
  const board = root.getBoundingClientRect()
  const scale = board.height / 1440
  if (!scale) return ''
  const rootPointerEvents = getComputedStyle(root).pointerEvents
  const p1Scene = root.querySelector('.p1-scene')
  const bottomMountain = root.querySelector('[class*="-mountain"], .p5-slope')
  const mtnRect = bottomMountain ? bottomMountain.getBoundingClientRect() : null
  const rules = []
  const seen = new Set()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode
    const text = node.textContent.trim()
    if (!text) continue
    const el = node.parentElement
    if (!el || seen.has(el) || el.closest('svg,style,script')) continue
    seen.add(el)
    const path = paths.get(el)
    if (!path) continue
    const cs = getComputedStyle(el)
    if (isDecorativeWatermark(el, cs, text, rootPointerEvents)) continue
    const fg = parseRgba(cs.color)
    if (!fg || fg[3] < 0.2) continue
    if (cs.webkitTextStrokeWidth && parseFloat(cs.webkitTextStrokeWidth) > 0 && fg[3] < 0.1) continue
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    const fgLum = relativeLuminance(fg)
    const bgInfo = effectiveBackground(el, root)
    if (bgInfo.unmeasurable) continue
    const hasOwnBg = bgInfo.owner !== root && bgInfo.owner !== p1Scene && !bgInfo.owner.matches('.ap-layout')
    const bgLum = relativeLuminance(bgInfo.rgba)

    // Geometry-aware guard for full-bleed alpine cover diagonal mountain vs light sky
    if (p1Scene && p1Scene.contains(el) && !hasOwnBg) {
      const cx = (rect.left + rect.width / 2 - board.left) / scale
      const cy = (rect.top + rect.height / 2 - board.top) / scale
      const ridgeY = 1080 - (cx / 1080) * 760
      if (cy < ridgeY - 18 && fgLum > 0.62) {
        rules.push(path + '{color:#141824!important}')
        continue
      }
      if (cy > ridgeY + 18 && fgLum < 0.35) {
        rules.push(path + '{color:#FFFFFF!important}')
        continue
      }
      if (Math.abs(cy - ridgeY) <= 40 && el.matches('.p1-station-label, [class*="cap"], [class*="label"]')) {
        rules.push(path + '{color:var(--cable-red,#E25B2A)!important;background:var(--alpine-sky,#F4EEDF)!important;padding:4px 14px!important;border-radius:999px!important}')
        continue
      }
    }

    // Geometry-aware guard for dark text falling into bottom alpine mountain silhouette
    if (mtnRect && !hasOwnBg && el.closest('.cd-footer, footer, [class*="-foot"]')) {
      const cy = rect.top + rect.height / 2
      if (cy >= mtnRect.top + mtnRect.height * 0.32 && fgLum < 0.38) {
        rules.push(path + '{color:#FFFFFF!important;text-shadow:0 1px 4px rgba(0,0,0,0.35)!important}')
        continue
      }
    }

    // General WCAG contrast guard for solid backgrounds
    if (!p1Scene && contrastRatio(fgLum, bgLum) < 2.2) {
      rules.push(path + '{color:' + (bgLum > 0.45 ? '#141824' : '#FFFFFF') + '!important}')
    }
  }
  return rules.join('\n')
}

// A flex child with min-height:0 can paint through its footer even when
// the whole artboard still fits. Reserve the main area's actual boundary.
function mainOverflow(main) {
  return main ? Math.max(0, main.scrollHeight - main.clientHeight) : 0
}

function measureEndMountainGap(root) {
  const mountain = root.querySelector('[class*="-mountain"]')
  if (!mountain) return null
  const board = root.getBoundingClientRect()
  const scale = board.height / 1440
  if (!scale) return null
  const mtnTop = (mountain.getBoundingClientRect().top - board.top) / scale
  let lowest = 0
  for (const el of root.querySelectorAll('.cd-main, .cd-footer, footer, [class*="-foot"], [class*="-list"]')) {
    if (el.closest('[class*="-mountain"]')) continue
    const r = el.getBoundingClientRect()
    if (r.height > 0) lowest = Math.max(lowest, (r.bottom - board.top) / scale)
  }
  return Math.round(mtnTop - lowest)
}

// An invisible text layer still contributes to textContent and scrollHeight.
// Only substitute a fallback when the whole copy has disappeared.
function hasPaintedCopy(root, board) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  while (walker.nextNode()) {
    const node = walker.currentNode
    const el = node.parentElement
    if (!node.textContent.trim() || el.closest('style,script,[data-xhs-decor],.xhs-ambient-decor')) continue
    const svg = el.closest('svg')
    if (svg && !el.closest('text')) continue
    const cs = getComputedStyle(el)
    const paint = svg ? cs.fill : cs.webkitTextFillColor || cs.color
    if (cs.visibility !== 'visible' || paint === 'none' ||
        (/^rgba\(.*,[ ]*0\)$/.test(paint) && cs.backgroundClip !== 'text')) continue
    let opacity = 1
    let { left, right, top, bottom } = board
    for (let p = el; p && p !== root; p = p.parentElement) {
      const style = getComputedStyle(p)
      opacity *= Number(style.opacity)
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
        const clip = p.getBoundingClientRect()
        if (style.overflowX !== 'visible') {
          left = Math.max(left, clip.left)
          right = Math.min(right, clip.right)
        }
        if (style.overflowY !== 'visible') {
          top = Math.max(top, clip.top)
          bottom = Math.min(bottom, clip.bottom)
        }
      }
    }
    if (opacity < .05) continue
    range.selectNodeContents(node)
    for (const r of range.getClientRects()) {
      if (r.width && r.height && right > left && bottom > top && r.right > left && r.left < right &&
          r.top < bottom && r.bottom > top) return true
    }
  }
  return false
}

function validateXhsArtboard(root, main) {
  const board = root.getBoundingClientRect()
  const scale = board.height / 1440 || 1
  const violations = []
  const scrollWidth = root.scrollWidth
  const scrollHeight = root.scrollHeight
  if (scrollHeight > 1444 || scrollWidth > 1084 || mainOverflow(main) > 4) {
    violations.push('canvas_overflow')
  }

  // Check main-vs-footer overlap
  const footer = root.querySelector('.cd-footer, footer, [class*="-foot"]')
  if (main && footer && !main.contains(footer)) {
    const mr = main.getBoundingClientRect()
    const fr = footer.getBoundingClientRect()
    if (mr.height > 0 && fr.height > 0 && (mr.bottom - fr.top) / scale > 6) {
      violations.push('footer_overlap')
    }
  }

  // Check end-page CTA / text entering bottom mountain safe zone
  const endMountainGap = measureEndMountainGap(root)
  if (endMountainGap !== null && endMountainGap < -4) {
    violations.push('end_mountain_overlap')
  }

  // Check minimum readable body font size & residual contrast failure
  let minFontSize = 999
  let lowContrast = false
  const rootPointerEvents = getComputedStyle(root).pointerEvents
  const p1Scene = root.querySelector('.p1-scene')
  const seen = new Set()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode
    const text = node.textContent.trim()
    if (text.length < 6) continue
    const el = node.parentElement
    if (!el || seen.has(el) || el.closest('svg,style,script')) continue
    seen.add(el)
    const cs = getComputedStyle(el)
    if (isDecorativeWatermark(el, cs, text, rootPointerEvents)) continue
    const fs = parseFloat(cs.fontSize)
    if (fs > 0 && !el.closest('header,.cd-header,footer,.cd-footer,[class*="-tag"],[class*="-badge"],[class*="-no"],[class*="-pageno"]')) {
      minFontSize = Math.min(minFontSize, fs)
    }
    if (!p1Scene) {
      const fg = parseRgba(cs.color)
      if (fg && fg[3] >= 0.4) {
        const bgInfo = effectiveBackground(el, root)
        if (!bgInfo.unmeasurable && contrastRatio(relativeLuminance(fg), relativeLuminance(bgInfo.rgba)) < 2.1) {
          lowContrast = true
        }
      }
    }
  }
  if (minFontSize < 15) violations.push('font_too_small')
  if (lowContrast) violations.push('low_contrast')

  const isAlpine = Boolean(root.querySelector('.ap-layout'))
  const hasVisibleContent = root.textContent.trim().length > 0 || Boolean(root.querySelector('img, svg:not([data-xhs-decor])'))
  const invisible = root.classList.contains('is-free') && board.height > 0 &&
    !root.querySelector('img') && !hasPaintedCopy(root, board)
  if (invisible) violations.push('missing_copy')
  const ok = violations.length === 0
  return {
    ok,
    shouldFallback: invisible || !hasVisibleContent || (isAlpine && !ok),
    violations,
    metrics: {
      scrollWidth,
      scrollHeight,
      minFontSize: minFontSize === 999 ? null : Math.round(minFontSize),
      endMountainGap,
    },
  }
}

// Older generated pages use arbitrary class names. Repair measured text columns
// before fitting, without rewriting saved HTML or touching intentional marginalia.
function journalFlowRules(main, paths) {
  if (!main) return ''
  const rules = []
  const add = (el, css) => rules.push(paths.get(el) + '{' + css + '}')
  for (const el of [main, ...main.querySelectorAll('*')]) {
    if (el.closest('svg, .mo-rail, .mo-title-block, .mo-giant-num, .cd-footer')) continue
    if (el.tagName === 'IMG' && el.clientWidth > 0 && el.clientWidth < 420 &&
      el.parentElement.clientWidth >= 700 && el.naturalWidth >= 600) {
      add(el, 'width:100%!important;max-width:100%!important;height:auto!important;max-height:400px!important;object-fit:contain!important;')
      continue
    }
    if (el.children.length < 2) continue
    const cs = getComputedStyle(el)
    if (cs.position === 'absolute' || cs.writingMode !== 'horizontal-tb') continue
    const grid = cs.display === 'grid'
    const flex = cs.display === 'flex'
    if (!grid && !flex) continue
    const items = [...el.children].filter(child =>
      child.clientWidth && getComputedStyle(child).position !== 'absolute' && !child.matches('svg,style'))
    if (items.length < 2) continue
    const column = flex && cs.flexDirection === 'column'
    const tracks = grid ? cs.gridTemplateColumns.split(' ').length : 1
    const textItems = items.filter(child => child.textContent.trim().length >= 10 &&
      getComputedStyle(child).writingMode === 'horizontal-tb')
    if (!textItems.length) continue
    if (!column && (flex || tracks > 1)) {
      // A split inside a half-page column can leave just 4–7 characters per line.
      const narrow = textItems.some(child => child.clientWidth < 290 &&
        child.textContent.trim().length >= 16 && child.clientHeight >= 90)
      const nested = el.clientWidth >= 700 && items.some(item =>
        item.clientWidth < 540 && item.textContent.trim().length >= 40 &&
        [...item.children].some(cell => cell.clientWidth > 0 && cell.clientWidth < 260 && cell.textContent.trim().length >= 16))
      if ((narrow || nested) && !items.some(child => child.matches('.mo-rail, .mo-giant-num'))) {
        add(el, 'display:flex!important;flex-direction:column!important;align-items:stretch!important;justify-content:flex-start!important;gap:24px!important;')
        for (const item of items) {
          add(item, 'flex:none!important;width:auto!important;max-width:none!important;min-width:0!important;')
        }
      }
      continue
    }
    if (el.clientHeight < 430 || textItems.length < 2) continue
    const distributed = /space-(between|around|evenly)/.test(column ? cs.justifyContent : cs.alignContent)
    const growing = column && textItems.filter(item => Number(getComputedStyle(item).flexGrow) > 0).length >= 2
    const gaps = items.slice(1).some((item, i) => item.offsetTop - items[i].offsetTop - items[i].offsetHeight > 84)
    const stretched = grid && textItems.filter(item => item.clientHeight > 220 &&
      item.textContent.trim().length < 80 && !item.querySelector('img,svg')).length >= 2
    if (!distributed && !growing && !gaps && !stretched) continue
    add(el, 'justify-content:safe center!important;align-content:safe center!important;row-gap:32px!important;' +
      (grid ? 'grid-template-rows:none!important;grid-auto-rows:auto!important;' : ''))
    if (growing) {
      for (const item of textItems) add(item, 'flex:0 0 auto!important;')
    }
  }
  return rules.join('\n')
}

// A full-height illustration can hide a large empty band from the ink score.
// Use the actual gap between the copy and the next section or anchored artwork.
function illustratedFlowRules(root, paths) {
  const scale = root.getBoundingClientRect().height / 1440
  if (!scale) return ''
  const rules = []
  for (const svg of root.querySelectorAll('main > svg, main > figure > svg')) {
    if (getComputedStyle(svg).position !== 'absolute' || svg.clientWidth < 600 || svg.querySelector('text')) continue
    const box = svg.parentElement
    const figure = box.matches('figure')
    const before = figure ? box.querySelector('figcaption') : box.lastElementChild?.previousElementSibling
    const after = figure ? svg : box.lastElementChild
    if (!before || before === svg || !before.textContent.trim() || !after) continue
    const gap = (after.getBoundingClientRect().top - before.getBoundingClientRect().bottom) / scale
    if (gap < 210) continue
    const main = box.closest('main')
    if (main.querySelector('img,table') || getComputedStyle(main).flexDirection !== 'column') continue
    for (const el of main.querySelectorAll('p,figcaption')) {
      const size = parseFloat(getComputedStyle(el).fontSize)
      if (size < 20 || size > 34 || el.textContent.length < 8) continue
      const target = Math.min(el === before && figure ? 40 : 32, size * 1.32)
      if (target > size) rules.push(paths.get(el) + '{font-size:' + target + 'px!important;line-height:1.55!important}')
    }
    if (figure) rules.push(paths.get(before) + '{padding-top:' + Math.min(112, gap * .3) + 'px!important}')
    else rules.push(paths.get(svg) + '{top:auto!important;height:65%!important;bottom:0!important}')
  }
  return rules.join('\n')
}

export function balanceXhsArtboard(root, sheet, visualMatch) {
  sheet.textContent = ''
  const alpine = Boolean(root.querySelector('.ap-layout'))
  const fullBleed = root.querySelector(':scope > .vn-sleeve, :scope > .nb-paper')
  const directMain = root.querySelector(':scope > .cd-main')
  const main = directMain || root.querySelector(':scope > main') || root.querySelector('.cd-main, main')
  const mainSelector = () => main
    ? paths.get(main)
    : '.xhs-artboard > :not(.xhs-ambient-decor)'
  const measureFullBleedOverflow = () => {
    if (!fullBleed) return 0
    let over = fullBleed.scrollHeight - 1440
    for (const child of fullBleed.children) {
      if (getComputedStyle(child).position === 'absolute') continue
      if (child.clientHeight > 0 && child.scrollHeight > child.clientHeight) {
        over = Math.max(over, child.scrollHeight - child.clientHeight)
      }
    }
    return over
  }
  const footer = root.querySelector('.cd-footer,footer,[class*="-foot"]')
  const measureOverflow = () => {
    const overlap = main && footer && !main.contains(footer)
      ? (main.getBoundingClientRect().bottom - footer.getBoundingClientRect().top) / (root.getBoundingClientRect().height / 1440 || 1) : 0
    return Math.max(mainOverflow(main), root.scrollHeight - 1440, measureFullBleedOverflow(), overlap)
  }
  const buildFitRule = zoom => {
    if (!main && fullBleed) {
      const bleedClass = fullBleed.classList.contains('vn-sleeve') ? '.vn-sleeve' : '.nb-paper'
      return (
        '.xhs-artboard > ' + bleedClass + ' > :not(svg):not(.vn-wm):not(.vn-watermark) {zoom:' + zoom + '}\n' +
        '.xhs-artboard > ' + bleedClass + ' > :where([class*="-wrap"], [class*="-root"], [class*="-inner"], [class*="-stage"]) {height:auto!important;flex:1!important}'
      )
    }
    return mainSelector() + ' {zoom:' + zoom + '}'
  }
  const elements = [...root.querySelectorAll('*')]
  const paths = new Map([[root, '.xhs-artboard']])
  for (const el of elements) {
    const index = Array.prototype.indexOf.call(el.parentElement.children, el) + 1
    paths.set(el, paths.get(el.parentElement) + ' > :nth-child(' + index + ')')
  }
  const journal = root.classList.contains('is-monocle')
  const free = root.classList.contains('is-free')
  const smart = free && !root.classList.contains('is-free-original')
  const illustration = journal || (free && root.querySelector('[data-xhs-manual-font-size],[data-xhs-manual-line-height],[data-xhs-manual-height],[data-xhs-manual-gap]'))
    ? '' : illustratedFlowRules(root, paths)
  let trial
  if (free) {
    const adapt = title => {
      trial = smart ? trialFreeLayout(root, sheet, main, paths, measureOverflow, illustration, title) : null
    }
    const match = normalizeVisualMatch(visualMatch)
    const status = match ? tryVisualMatch(root, sheet, paths, measureOverflow, match, adapt) : ''
    // A rejected match must re-run the unmodified page, including its own label.
    if (status !== 'applied') adapt()
    root.dataset.matchStatus = status
    root.dataset.bodyBase = trial?.bodyBase ? String(trial.bodyBase) : ''
  }
  let flowRules = free ? sheet.textContent : journal ? journalFlowRules(main, paths) : illustration
  if (!journal && !free && flowRules) {
    sheet.textContent = flowRules
    if (measureOverflow() > 3 || elements.some(el => el.matches('main,figure,p,figcaption') &&
        (el.scrollWidth > el.clientWidth + 3 || el.scrollHeight > el.clientHeight + 3))) {
      sheet.textContent = flowRules = ''
    }
  }
  let fitRules = flowRules
  if (flowRules) sheet.textContent = flowRules
  if (measureOverflow() > 3) {
    let smallestOverflow = measureOverflow()
    for (const zoom of [0.95, 0.9, 0.85, 0.8, 0.75, 0.7]) {
      sheet.textContent = flowRules + buildFitRule(zoom)
      const overflow = measureOverflow()
      if (overflow < smallestOverflow) {
        fitRules = sheet.textContent
        smallestOverflow = overflow
      }
      if (overflow <= 3) break
    }
    sheet.textContent = fitRules
  }

  // Hard safe-zone auto-repair for alpine end-page CTA vs bottom mountain
  const endMountain = root.querySelector('[class*="-mountain"]')
  if (endMountain) {
    const gap = measureEndMountainGap(root)
    if (gap !== null && gap < 0) {
      for (const zoom of [0.92, 0.86, 0.8]) {
        const repair = '.xhs-artboard .cd-main, .xhs-artboard .cd-footer, .xhs-artboard [class*="-foot"] { zoom: ' + zoom + ' !important; }'
        sheet.textContent = (fitRules ? fitRules + '\n' : '') + repair
        const nextGap = measureEndMountainGap(root)
        if (nextGap !== null && nextGap >= 0) {
          fitRules = sheet.textContent
          break
        }
      }
      sheet.textContent = fitRules
    }
  }

  let measuredNodes
  const applyFinal = rules => {
    sheet.textContent = rules
    const contrastRules = buildContrastGuardCss(root, elements, paths)
    if (contrastRules) sheet.textContent = (rules ? rules + '\n' : '') + contrastRules
    const report = validateXhsArtboard(root, main)
    if (free) {
      const finalPage = readXhsPage(root)
      report.metrics.layoutChanges = trial?.label || ''
      report.metrics.wideGap = Boolean(finalPage && !finalPage.intentionalSpace && finalPage.gap >= 320)
    }
    if (measuredNodes) report.metrics.wideGap = Boolean(measure(root, measuredNodes, true)?.wideGap)
    return report
  }

  // Free pages have already compared their original and alternative layouts.
  if (free) return applyFinal(fitRules)

  // The scroll reserves a landscape between text blocks, not an empty gap.
  if (directMain?.classList.contains('ss-page')) return applyFinal(fitRules)
  if (alpine && root.querySelector('.p1-scene, .p7-mountain, .p8-mountain, [class*="-mountain"], .p5-slope')) {
    return applyFinal(fitRules)
  }
  const airyEditorial = Boolean(
    root.querySelector('.mo-issue-bar, .mo-body-with-rail, .mo-letter-end, .ny-masthead, .ny-cols, .ed-asym, .ed-dropquote'),
  )
  if (journal || airyEditorial) {
    return applyFinal(fitRules)
  }
  const rootPointerEvents = getComputedStyle(root).pointerEvents
  const nodes = [...root.querySelectorAll('img,svg:not([data-xhs-decor])')]
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const sizes = new Map()
  while (walker.nextNode()) {
    const node = walker.currentNode
    const text = node.textContent.trim()
    if (!text || node.parentElement.closest('svg,style')) continue
    nodes.push(node)
    const el = node.parentElement
    const cs = getComputedStyle(el)
    if (isDecorativeWatermark(el, cs, text, rootPointerEvents)) continue
    const size = parseFloat(cs.fontSize)
    if (size >= 12 && size < 42 && text.length >= 5 &&
        !el.closest('header,.cd-header,footer,.cd-footer') && !el.style.fontSize) sizes.set(el, size)
  }
  measuredNodes = nodes
  let best = measure(root, nodes)
  if (!best || best.score < 16000 || !sizes.size) return applyFinal(fitRules)
  const maxOverflow = Math.max(1, best.overflow + 1)
  const baselineClipped = new Set(elements.filter(el => el.clientHeight > 0 &&
    (el.scrollHeight > el.clientHeight + 3 || el.scrollWidth > el.clientWidth + 3) &&
    /hidden|clip|auto|scroll/.test(getComputedStyle(el).overflow)))
  const hasNewClip = () => elements.some(el => !baselineClipped.has(el) && el.clientHeight > 0 &&
    (el.scrollHeight > el.clientHeight + 3 || el.scrollWidth > el.clientWidth + 3) &&
    /hidden|clip|auto|scroll/.test(getComputedStyle(el).overflow))
  let accepted = fitRules
  for (const factor of [1.12, 1.22]) {
    sheet.textContent = fitRules + [...sizes].map(([el, size]) =>
      paths.get(el) + '{font-size:' + Math.min(38, size * factor) + 'px!important;line-height:1.45!important}'
    ).join('\n')
    const next = measure(root, nodes)
    if (measureOverflow() <= 3 && !hasNewClip() && next.overflow <= maxOverflow && next.score < best.score) {
      accepted = sheet.textContent
      best = next
    }
  }
  const textRules = accepted
  const rowCandidates = new Set()
  for (const el of sizes.keys()) {
    const display = getComputedStyle(el).display
    if (['block', 'table-cell'].includes(display) && !el.style.padding && !el.style.paddingBlock) {
      rowCandidates.add(el)
    }
    const row = el.closest('[class*="-row"], [class*="-item"], .cd-item, li')
    if (row && row !== root && !row.closest('header,.cd-header,footer,.cd-footer') &&
        !row.style.padding && !row.style.paddingBlock) {
      rowCandidates.add(row)
    }
  }
  if (rowCandidates.size) {
    for (const padding of [12, 20, 28]) {
      const rules = [...rowCandidates].map(el => paths.get(el) + '{padding-block:' + padding + 'px!important}')
      sheet.textContent = textRules + '\n' + rules.join('\n')
      const next = measure(root, nodes)
      if (measureOverflow() > 3 || next.overflow > maxOverflow || hasNewClip()) break
      if (next.score < best.score) {
        accepted = sheet.textContent
        best = next
      }
    }
  }
  if (best.score >= 32000) {
    const flowContainers = elements.filter(el => {
      if (el.closest('header,.cd-header,footer,.cd-footer')) return false
      const cs = getComputedStyle(el)
      if (cs.display !== 'flex' && cs.display !== 'grid') return false
      const rect = el.getBoundingClientRect()
      const board = root.getBoundingClientRect()
      const scale = board.height / 1440 || 1
      return rect.height / scale >= 520 && el.children.length >= 1
    })
    const baseRules = accepted
    for (const mode of [
      'justify-content:center!important;align-content:center!important;',
      'justify-content:space-evenly!important;align-content:space-evenly!important;',
    ]) {
      const rules = flowContainers
        .filter(el => el === main || el.matches('[class*="-main"], [class*="-route"], [class*="-grid"]'))
        .map(el => paths.get(el) + '{' + mode + '}')
      if (!rules.length) continue
      sheet.textContent = baseRules + '\n' + rules.join('\n')
      const next = measure(root, nodes)
      if (measureOverflow() <= 3 && next.overflow <= maxOverflow && !hasNewClip() && next.score < best.score) {
        accepted = sheet.textContent
        best = next
      }
    }
  }
  return applyFinal(accepted)
}

// Keep an absolutely anchored popover inside the visible area.
// anchor: container (its positioned parent) rect {left,right}; width: popover width; bounds {left,right}.
// Returns inline style props: {} when it already fits, a flip, or a clamped left offset.
export function fitPopover(anchor, width, bounds, prefer = 'left') {
  const room = bounds.right - bounds.left
  const w = Math.min(width, room)
  const fits = side => {
    const left = side === 'left' ? anchor.left : anchor.right - w
    return left >= bounds.left - 0.5 && left + w <= bounds.right + 0.5
  }
  const other = prefer === 'left' ? 'right' : 'left'
  const cap = width > room ? { maxWidth: `${Math.floor(room)}px` } : {}
  if (width <= room && fits(prefer)) return {}
  if (width <= room && fits(other)) return other === 'left' ? { left: '0px', right: 'auto' } : { left: 'auto', right: '0px' }
  const left = Math.min(Math.max(anchor.left, bounds.left), bounds.right - w)
  return { left: `${Math.round(left - anchor.left)}px`, right: 'auto', ...cap }
}

// Viewport intersected with every clipping ancestor, inset by 8px.
export function visibleBounds(el, inset = 8) {
  let left = 0
  let right = document.documentElement.clientWidth
  for (let node = el.parentElement; node && node !== document.documentElement; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.overflowX === 'visible') continue
    const rect = node.getBoundingClientRect()
    left = Math.max(left, rect.left)
    right = Math.min(right, rect.right)
  }
  return { left: left + inset, right: right - inset }
}

const FIT_PROPS = ['left', 'right', 'maxWidth']

export function applyKeepInView(el) {
  for (const prop of FIT_PROPS) el.style[prop] = ''
  const parent = el.offsetParent
  if (!parent) return
  const anchor = parent.getBoundingClientRect()
  const prefer = Math.abs(el.offsetLeft) <= Math.abs(parent.offsetWidth - el.offsetLeft - el.offsetWidth) ? 'left' : 'right'
  Object.assign(el.style, fitPopover(anchor, el.offsetWidth, visibleBounds(el), prefer))
}

export function resetKeepInView(el) {
  for (const prop of FIT_PROPS) el.style[prop] = ''
}

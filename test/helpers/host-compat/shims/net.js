const V4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/

function isV6(str) {
  const addr = str.split('%')[0]
  const halves = addr.split('::')
  if (halves.length > 2) return false
  const groups = half => (half ? half.split(':') : [])
  const parts = halves.flatMap(groups)
  let count = 0
  for (const [i, part] of parts.entries()) {
    if (i === parts.length - 1 && V4.test(part)) count += 2
    else if (/^[0-9a-f]{1,4}$/i.test(part)) count += 1
    else return false
  }
  return halves.length === 2 ? count < 8 : count === 8
}

export function isIP(str) {
  if (V4.test(str)) return 4
  return typeof str === 'string' && str.includes(':') && isV6(str) ? 6 : 0
}

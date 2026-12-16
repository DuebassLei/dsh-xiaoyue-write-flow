// Only these six typography values may pass from a saved deck to a trial sheet.
export function normalizeVisualMatch(input) {
  if (!input || typeof input !== 'object') return null
  const out = {}
  for (const role of ['title', 'body']) {
    const font = input[role + 'Font']
    const size = input[role + 'Size']
    const weight = input[role + 'Weight']
    if (typeof font === 'string' && font.length <= 200 &&
        /^[\p{L}\p{N}_ .,"'-]+$/u.test(font) && !/^(inherit|unset|initial|revert)$/i.test(font.trim())) {
      out[role + 'Font'] = font.trim()
    }
    if (Number.isInteger(size) && size >= (role === 'title' ? 32 : 22) && size <= (role === 'title' ? 96 : 38)) out[role + 'Size'] = size
    if (Number.isInteger(weight) && weight >= 300 && weight <= 900) out[role + 'Weight'] = weight
  }
  return Object.keys(out).length ? out : null
}

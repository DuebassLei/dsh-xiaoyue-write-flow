// POSIX path subset for the browser build.
export const sep = '/'

function normalizeParts(path, absolute) {
  const out = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (out.length && out.at(-1) !== '..') out.pop()
      else if (!absolute) out.push('..')
    } else out.push(part)
  }
  return out
}

export function resolve(...segments) {
  let path = ''
  for (let i = segments.length - 1; i >= 0 && !path.startsWith('/'); i--) {
    if (segments[i]) path = path ? `${segments[i]}/${path}` : segments[i]
  }
  if (!path.startsWith('/')) path = `/${path}`
  return `/${normalizeParts(path, true).join('/')}`
}

export function join(...segments) {
  const joined = segments.filter(Boolean).join('/')
  if (!joined) return '.'
  const absolute = joined.startsWith('/')
  const body = normalizeParts(joined, absolute).join('/')
  const out = absolute ? `/${body}` : body || '.'
  return joined.endsWith('/') && out !== '/' ? `${out}/` : out
}

export function dirname(path) {
  const trimmed = path.length > 1 ? path.replace(/\/+$/, '') : path
  const i = trimmed.lastIndexOf('/')
  if (i < 0) return '.'
  return i === 0 ? '/' : trimmed.slice(0, i)
}

export function basename(path, ext) {
  const name = path.replace(/\/+$/, '').split('/').pop()
  return ext && name.endsWith(ext) && name !== ext ? name.slice(0, -ext.length) : name
}

export function extname(path) {
  const name = basename(path)
  const i = name.lastIndexOf('.')
  return i <= 0 ? '' : name.slice(i)
}

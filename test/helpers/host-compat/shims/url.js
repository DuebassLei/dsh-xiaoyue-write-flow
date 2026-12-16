export function fileURLToPath(url) {
  const u = new URL(url)
  if (u.protocol !== 'file:') throw new TypeError('The URL must be of scheme file')
  return decodeURIComponent(u.pathname)
}

export const pathToFileURL = path => new URL(`file://${encodeURI(path)}`)

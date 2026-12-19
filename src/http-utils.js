export const MAX_JSON = 4_000_000

export const MAX_ANALYZE_JSON = 10_000_000

export const MAX_PDF = 30_000_000

export const MAX_IMPORT = 10_000_000

export const MAX_NEWSPIC_ZIP = 40_000_000

export function json(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

export async function withTemplateConflictBody(res, fn) {
  try {
    return await fn()
  } catch (err) {
    if (err?.status !== 409 || err.currentRevision == null) throw err
    json(res, 409, {
      error: err.message,
      ...(err.code ? { code: err.code } : {}),
      currentRevision: err.currentRevision,
      ...(err.template ? { template: err.template } : {}),
    })
    return null
  }
}

export async function readBuffer(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw Object.assign(new Error('内容太大'), { status: 413 })
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export async function readJson(req, limit = MAX_JSON) {
  const raw = await readBuffer(req, limit)
  if (!raw.length) return {}
  try {
    return JSON.parse(raw.toString('utf8'))
  } catch {
    throw Object.assign(new Error('请求不是有效的 JSON'), { status: 400 })
  }
}

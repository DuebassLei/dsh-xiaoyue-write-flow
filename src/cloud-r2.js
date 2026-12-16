// Cloudflare R2 private bucket CloudBackend using Web Crypto AWS SigV4 and S3 Multipart Upload.
// Zero node: imports.
import { CLOUD_ERROR_CODES, CloudError } from './cloud-backend.js'

const REGION = 'auto'
const SERVICE = 's3'
const DEFAULT_PREFIX = 'dsh-xiaoyue-write-flow-sync'
const DEFAULT_TIMEOUT_MS = 30_000
const GET_TIMEOUT_MS = 120_000
const PUT_TIMEOUT_MS = 120_000
const PART_TIMEOUT_MS = 120_000
const DEFAULT_PART_SIZE = 8 * 1024 * 1024
const DEFAULT_PART_MAX_RETRIES = 2
const DEFAULT_RETRY_DELAY_MS = 500
const HEADER_KEY_RE = /^[!#$%&'*+\-.^_`|~0-9a-z]+$/

const enc = new TextEncoder()

function toBytes(input) {
  if (input === undefined || input === null) return new Uint8Array(0)
  if (input instanceof Uint8Array) return input
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  if (typeof input === 'string') return enc.encode(input)
  return new Uint8Array(input)
}

function toHex(buffer) {
  const bytes = new Uint8Array(buffer)
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return out
}

async function sha256Hex(data) {
  const bytes = typeof data === 'string' ? enc.encode(data) : toBytes(data)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return toHex(digest)
}

async function hmacSha256(key, data) {
  const rawKey = typeof key === 'string' ? enc.encode(key) : toBytes(key)
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const msg = typeof data === 'string' ? enc.encode(data) : toBytes(data)
  return new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', cryptoKey, msg))
}

function rfc3986Encode(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}

function encodePath(path) {
  return path.split('/').map(rfc3986Encode).join('/')
}

function buildCanonicalQuery(entries) {
  if (!entries?.length) return ''
  return entries
    .map(([k, v]) => [rfc3986Encode(String(k)), rfc3986Encode(v === undefined || v === null ? '' : String(v))])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
}

function decodeXmlEntities(str) {
  return str.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, entity => {
    switch (entity) {
      case '&amp;': return '&'
      case '&lt;': return '<'
      case '&gt;': return '>'
      case '&quot;': return '"'
      case '&apos;': return "'"
      default: {
        const code = entity.startsWith('&#x')
          ? Number.parseInt(entity.slice(3, -1), 16)
          : Number.parseInt(entity.slice(2, -1), 10)
        return Number.isFinite(code) ? String.fromCodePoint(code) : entity
      }
    }
  })
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function extractXmlTag(xml, tag) {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml)
  return match ? decodeXmlEntities(match[1]) : null
}

function parseListObjectsXml(xml, cleanPrefix) {
  const items = []
  const prefixWithSlash = `${cleanPrefix}/`
  const blockRe = /<Contents(?:\s[^>]*)?>([\s\S]*?)<\/Contents>/g
  let block
  while ((block = blockRe.exec(xml)) !== null) {
    const content = block[1]
    const rawKey = extractXmlTag(content, 'Key')
    if (!rawKey || !rawKey.startsWith(prefixWithSlash)) continue
    const key = rawKey.slice(prefixWithSlash.length)
    if (!key) continue
    const etag = normalizeStrongEtag(extractXmlTag(content, 'ETag'))
    const updatedAt = extractXmlTag(content, 'LastModified')?.trim()
    const sizeText = extractXmlTag(content, 'Size')?.trim()
    const size = sizeText !== undefined ? Number(sizeText) : 0
    items.push({
      key,
      size: Number.isFinite(size) ? size : 0,
      ...(etag ? { etag } : {}),
      ...(updatedAt ? { updatedAt } : {}),
    })
  }
  const truncatedText = extractXmlTag(xml, 'IsTruncated')
  const isTruncated = truncatedText?.trim().toLowerCase() === 'true'
  const nextContinuationToken = extractXmlTag(xml, 'NextContinuationToken')?.trim() || null
  return { items, isTruncated, nextContinuationToken }
}

function parseXmlErrorDetail(text) {
  if (!text) return ''
  const code = extractXmlTag(text, 'Code')?.trim()
  const message = extractXmlTag(text, 'Message')?.trim()
  if (code && message) return `${code}: ${message}`
  return code || message || ''
}

function normalizeStrongEtag(raw) {
  if (raw === undefined || raw === null) return undefined
  const str = String(raw)
  if (/[\r\n]/.test(str)) return str
  const trimmed = str.trim()
  if (!trimmed) return undefined
  // Cloudflare edge gzip-compresses JSON GET responses and downgrades the object's
  // strong S3 ETag `"<md5>"` to a weak ETag `W/"<md5>"`. R2 PutObject `If-Match`
  // enforces RFC 9110 strong comparison and always rejects weak `W/` tags with HTTP 412.
  return trimmed.replace(/^W\//i, '')
}

function applyConditionHeaders(headers, opts) {
  if (opts?.ifMatch !== undefined && opts.ifMatch !== null) {
    const val = normalizeStrongEtag(opts.ifMatch)
    headers['if-match'] = val ?? String(opts.ifMatch)
  }
  if (opts?.ifNoneMatch !== undefined && opts.ifNoneMatch !== null) {
    const val = normalizeStrongEtag(opts.ifNoneMatch)
    headers['if-none-match'] = val ?? String(opts.ifNoneMatch)
  }
  return headers
}

function normalizeHeaderValue(raw, label) {
  const value = String(raw)
  if (/[\r\n]/.test(value)) {
    throw new Error(`Invalid header value for ${label}`)
  }
  return value.trim().replace(/[^\S\r\n]+/g, ' ')
}

function toNetworkCloudError(err) {
  if (err instanceof CloudError || err?.code === 'HOST_PERMISSION_REQUIRED') return err
  return new CloudError(
    CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR,
    `连接 R2 失败或超时：${err?.message || '网络错误'}`,
    502,
  )
}

function isRetryableR2Error(err) {
  return (
    err instanceof CloudError
    && err.code === CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR
    && (err.status === 408 || err.status === 429 || err.status >= 500)
  )
}

function sleepMs(ms) {
  return ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve()
}

async function readBodyText(res) {
  try {
    return await res.text()
  } catch (err) {
    throw toNetworkCloudError(err)
  }
}

async function readBodyBytes(res) {
  try {
    return new Uint8Array(await res.arrayBuffer())
  } catch (err) {
    throw toNetworkCloudError(err)
  }
}

function buildMetadataHeaders(metadata) {
  const headers = {}
  if (!metadata || typeof metadata !== 'object') return headers
  for (const [rawKey, rawVal] of Object.entries(metadata)) {
    if (rawVal === undefined || rawVal === null) continue
    const lower = String(rawKey).toLowerCase()
    const headerName = lower.startsWith('x-amz-meta-') ? lower : `x-amz-meta-${lower}`
    if (!HEADER_KEY_RE.test(headerName)) {
      throw new Error(`Invalid R2 metadata key: ${rawKey}`)
    }
    headers[headerName] = normalizeHeaderValue(rawVal, `R2 metadata "${rawKey}"`)
  }
  return headers
}

function extractResponseMetadata(headers) {
  const metadata = {}
  if (!headers?.forEach) return metadata
  headers.forEach((value, name) => {
    const lower = name.toLowerCase()
    if (lower.startsWith('x-amz-meta-')) {
      metadata[lower.slice('x-amz-meta-'.length)] = value
    }
  })
  return metadata
}

function normalizeConfig(config) {
  const accountId = String(config?.accountId ?? '').trim()
  const accessKeyId = String(config?.accessKeyId ?? '').trim()
  const secretAccessKey = String(config?.secretAccessKey ?? '').trim()
  const bucket = String(config?.bucket ?? '').trim()
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    throw new CloudError(
      CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR,
      'R2 配置不完整，请填写 Account ID、Access Key ID、Secret Access Key 和 Bucket。',
      400,
    )
  }
  if (/[\s/?#\\@]/.test(accountId) || /[\s/?#\\@]/.test(bucket)) {
    throw new CloudError(CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR, 'R2 Account ID 或 Bucket 包含非法字符。', 400)
  }
  const rawPrefix = config?.prefix === undefined || config?.prefix === null ? DEFAULT_PREFIX : String(config.prefix)
  if (/[\x00-\x1f\x7f\\]/.test(rawPrefix)) {
    throw new Error('R2 Prefix 包含非法字符。')
  }
  const cleanPrefix = rawPrefix.trim().replace(/^\/+|\/+$/g, '') || DEFAULT_PREFIX
  if (cleanPrefix.split('/').some(seg => !seg || seg === '.' || seg === '..')) {
    throw new Error(`R2 Prefix 路径无效：${cleanPrefix}`)
  }
  return { accountId, accessKeyId, secretAccessKey, bucket, cleanPrefix }
}

function normalizeRelativeKey(key, { allowEmpty = false } = {}) {
  if (typeof key !== 'string') throw new Error('CloudBackend: key must be a string')
  if (/[\x00-\x1f\x7f\\]/.test(key)) throw new Error(`CloudBackend: invalid key ${key}`)
  const clean = key.replace(/^\/+/, '')
  if (!clean) {
    if (allowEmpty) return ''
    throw new Error('CloudBackend: key must be a non-empty string')
  }
  if (clean.split('/').some(seg => seg === '.' || seg === '..')) {
    throw new Error(`CloudBackend: invalid key traversal ${key}`)
  }
  return clean
}

/**
 * Create a Cloudflare R2 private-bucket CloudBackend using Web Crypto SigV4.
 */
export function createR2Backend(config, fetchImpl = fetch) {
  const { accountId, accessKeyId, secretAccessKey, bucket, cleanPrefix } = normalizeConfig(config)
  const host = `${accountId}.r2.cloudflarestorage.com`
  const identity = `r2:${accountId}:${bucket}:${cleanPrefix}`

  async function signHeaders({ method, canonicalUri, canonicalQuery, headers = {}, body }) {
    const now = new Date()
    const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, '')
    const day = amzDate.slice(0, 8)
    const payloadHash = await sha256Hex(body)

    const canonicalMap = {
      host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    }
    for (const [k, v] of Object.entries(headers)) {
      if (v === undefined || v === null) continue
      const lower = k.toLowerCase()
      if (!HEADER_KEY_RE.test(lower)) throw new Error(`Invalid header name: ${k}`)
      canonicalMap[lower] = normalizeHeaderValue(v, k)
    }

    const sortedKeys = Object.keys(canonicalMap).sort()
    const signedHeaders = sortedKeys.join(';')
    const canonicalRequest = [
      method,
      canonicalUri,
      canonicalQuery,
      ...sortedKeys.map(k => `${k}:${canonicalMap[k]}`),
      '',
      signedHeaders,
      payloadHash,
    ].join('\n')

    const scope = `${day}/${REGION}/${SERVICE}/aws4_request`
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256Hex(canonicalRequest)].join('\n')
    const kDate = await hmacSha256(`AWS4${secretAccessKey}`, day)
    const kRegion = await hmacSha256(kDate, REGION)
    const kService = await hmacSha256(kRegion, SERVICE)
    const kSigning = await hmacSha256(kService, 'aws4_request')
    const signature = toHex(await hmacSha256(kSigning, stringToSign))

    const { host: _host, ...sendHeaders } = canonicalMap
    sendHeaders.authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
    return sendHeaders
  }

  async function sendRequest({ method, objectKey, queryEntries, headers, body, timeoutMs = DEFAULT_TIMEOUT_MS }) {
    const canonicalUri = objectKey
      ? `/${rfc3986Encode(bucket)}/${encodePath(objectKey)}`
      : `/${rfc3986Encode(bucket)}`
    const canonicalQuery = buildCanonicalQuery(queryEntries)
    const url = canonicalQuery ? `https://${host}${canonicalUri}?${canonicalQuery}` : `https://${host}${canonicalUri}`
    const signed = await signHeaders({ method, canonicalUri, canonicalQuery, headers, body })
    try {
      return await fetchImpl(url, {
        method,
        headers: signed,
        ...(body !== undefined ? { body } : {}),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      })
    } catch (err) {
      throw toNetworkCloudError(err)
    }
  }

  async function throwHttpError(res) {
    const bodyText = await res.text().catch(() => '')
    const detail = parseXmlErrorDetail(bodyText)
    if (res.status === 401 || res.status === 403) {
      throw new CloudError(
        CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR,
        `R2 鉴权失败（HTTP ${res.status}），请检查 Access Key ID、Secret Access Key 和 Bucket。`,
        res.status,
      )
    }
    if (res.status === 412 || res.status === 409) {
      throw new CloudError(
        CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR,
        `R2 条件写入冲突（HTTP ${res.status}）。`,
        res.status,
      )
    }
    throw new CloudError(
      CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR,
      `R2 请求失败（HTTP ${res.status}）${detail ? `：${detail}` : ''}`,
      res.status,
    )
  }

  async function abortMultipartUpload(objectKey, uploadId) {
    const res = await sendRequest({
      method: 'DELETE',
      objectKey,
      queryEntries: [['uploadId', uploadId]],
    })
    await res.body?.cancel().catch(() => {})
  }

  const backend = {
    kind: 'r2',
    identity,

    async test() {
      const res = await sendRequest({
        method: 'GET',
        queryEntries: [
          ['list-type', '2'],
          ['max-keys', '1'],
          ['prefix', `${cleanPrefix}/`],
        ],
      })
      if (!res.ok) await throwHttpError(res)
      const xml = await readBodyText(res)
      const errCode = extractXmlTag(xml, 'Code')
      if (xml.includes('<Error>') && errCode) {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, `R2 测试失败：${parseXmlErrorDetail(xml)}`, 502)
      }
      return { ok: true }
    },

    async list(prefix = '') {
      const cleanRel = normalizeRelativeKey(prefix, { allowEmpty: true })
      const listPrefix = cleanRel ? `${cleanPrefix}/${cleanRel}` : `${cleanPrefix}/`
      const results = []
      const seenTokens = new Set()
      let continuationToken = null

      while (true) {
        const queryEntries = [
          ['list-type', '2'],
          ['prefix', listPrefix],
        ]
        if (continuationToken) queryEntries.push(['continuation-token', continuationToken])

        const res = await sendRequest({ method: 'GET', queryEntries })
        if (!res.ok) await throwHttpError(res)
        const xml = await readBodyText(res)
        const page = parseListObjectsXml(xml, cleanPrefix)
        results.push(...page.items)

        if (!page.isTruncated || !page.nextContinuationToken) break
        if (seenTokens.has(page.nextContinuationToken)) {
          throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, 'R2 分页游标重复，中止列表读取。', 502)
        }
        seenTokens.add(page.nextContinuationToken)
        continuationToken = page.nextContinuationToken
      }

      return results
    },

    async get(key, opts = {}) {
      const objectKey = `${cleanPrefix}/${normalizeRelativeKey(key)}`
      const timeoutMs = Number.isFinite(opts?.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : GET_TIMEOUT_MS
      const res = await sendRequest({ method: 'GET', objectKey, timeoutMs })
      if (res.status === 404) {
        await res.body?.cancel().catch(() => {})
        return null
      }
      if (!res.ok) await throwHttpError(res)
      const bytes = await readBodyBytes(res)
      const etag = normalizeStrongEtag(res.headers.get('etag'))
      const metadata = extractResponseMetadata(res.headers)
      return { bytes, etag, metadata }
    },

    async put(key, bytes, opts = {}) {
      const objectKey = `${cleanPrefix}/${normalizeRelativeKey(key)}`
      const body = toBytes(bytes)
      const timeoutMs = Number.isFinite(opts?.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : PUT_TIMEOUT_MS
      const headers = applyConditionHeaders({
        'content-type': opts.contentType || 'application/octet-stream',
        ...buildMetadataHeaders(opts.metadata),
      }, opts)

      const res = await sendRequest({ method: 'PUT', objectKey, headers, body, timeoutMs })
      if (!res.ok) await throwHttpError(res)
      await res.body?.cancel().catch(() => {})
      return { etag: normalizeStrongEtag(res.headers.get('etag')) }
    },

    async putMultipart(key, bytes, opts = {}) {
      const cleanRel = normalizeRelativeKey(key)
      const body = toBytes(bytes)
      const partSize = opts.partSize ?? DEFAULT_PART_SIZE
      if (!Number.isFinite(partSize) || partSize < 1) {
        throw new Error(`Invalid multipart partSize: ${partSize}`)
      }
      const total = body.byteLength
      if (total <= partSize) {
        const res = await backend.put(cleanRel, body, opts)
        opts.onProgress?.(total, total)
        return res
      }

      const objectKey = `${cleanPrefix}/${cleanRel}`
      const initHeaders = {
        'content-type': opts.contentType || 'application/octet-stream',
        ...buildMetadataHeaders(opts.metadata),
      }
      const initRes = await sendRequest({
        method: 'POST',
        objectKey,
        queryEntries: [['uploads', '']],
        headers: initHeaders,
      })
      if (!initRes.ok) await throwHttpError(initRes)
      const initXml = await readBodyText(initRes)
      const uploadId = extractXmlTag(initXml, 'UploadId')?.trim()
      if (!uploadId) {
        throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, 'R2 未返回有效的 Multipart UploadId。', 502)
      }

      try {
        const parts = []
        let sent = 0
        const maxPartRetries = Number.isInteger(opts.maxRetries) && opts.maxRetries >= 0
          ? opts.maxRetries
          : DEFAULT_PART_MAX_RETRIES
        const retryDelayMs = Number.isFinite(opts.retryDelayMs) && opts.retryDelayMs >= 0
          ? opts.retryDelayMs
          : DEFAULT_RETRY_DELAY_MS
        const partTimeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
          ? opts.timeoutMs
          : PART_TIMEOUT_MS
        for (let offset = 0, partNumber = 1; offset < total; offset += partSize, partNumber += 1) {
          const end = Math.min(offset + partSize, total)
          const chunk = body.subarray(offset, end)
          let partEtag = null
          for (let attempt = 0; ; attempt += 1) {
            try {
              const partRes = await sendRequest({
                method: 'PUT',
                objectKey,
                queryEntries: [
                  ['partNumber', String(partNumber)],
                  ['uploadId', uploadId],
                ],
                body: chunk,
                timeoutMs: partTimeoutMs,
              })
              if (!partRes.ok) await throwHttpError(partRes)
              partEtag = normalizeStrongEtag(partRes.headers.get('etag'))
              await partRes.body?.cancel().catch(() => {})
              if (!partEtag) {
                throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, `R2 分片 ${partNumber} 未返回 ETag。`, 502)
              }
              break
            } catch (err) {
              if (!isRetryableR2Error(err) || attempt >= maxPartRetries) throw err
              await sleepMs(retryDelayMs * (2 ** attempt))
            }
          }
          parts.push({ partNumber, etag: partEtag })
          sent = end
          opts.onProgress?.(sent, total)
        }

        const completeXml = `<CompleteMultipartUpload>${parts
          .map(p => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${escapeXml(p.etag)}</ETag></Part>`)
          .join('')}</CompleteMultipartUpload>`
        const completeBytes = enc.encode(completeXml)
        const completeHeaders = applyConditionHeaders({ 'content-type': 'application/xml' }, opts)

        const completeRes = await sendRequest({
          method: 'POST',
          objectKey,
          queryEntries: [['uploadId', uploadId]],
          headers: completeHeaders,
          body: completeBytes,
          timeoutMs: PART_TIMEOUT_MS,
        })
        if (!completeRes.ok) await throwHttpError(completeRes)
        const resultXml = await readBodyText(completeRes)
        if (resultXml.includes('<Error>')) {
          const detail = parseXmlErrorDetail(resultXml)
          throw new CloudError(CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR, `R2 完成分片上传失败${detail ? `：${detail}` : ''}`, 502)
        }
        const etag = normalizeStrongEtag(extractXmlTag(resultXml, 'ETag') || completeRes.headers.get('etag'))
        return { etag }
      } catch (err) {
        await abortMultipartUpload(objectKey, uploadId).catch(() => {})
        throw err
      }
    },

    async delete(key) {
      const objectKey = `${cleanPrefix}/${normalizeRelativeKey(key)}`
      const res = await sendRequest({ method: 'DELETE', objectKey })
      if (res.status === 204 || res.status === 200 || res.status === 404) {
        await res.body?.cancel().catch(() => {})
        return
      }
      await throwHttpError(res)
    },
  }

  return backend
}

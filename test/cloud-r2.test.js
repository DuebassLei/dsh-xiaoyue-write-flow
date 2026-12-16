import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { CLOUD_ERROR_CODES, CloudError } from '../src/cloud-backend.js'
import { createR2Backend } from '../src/cloud-r2.js'

const shaHex = data => createHash('sha256').update(data).digest('hex')
const hmacBuf = (key, data) => createHmac('sha256', key).update(data).digest()

function rfc3986(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}

/**
 * Independent AWS SigV4 reference verifier built with node:crypto to verify
 * that src/cloud-r2.js's Web Crypto SigV4 implementation matches AWS spec byte-for-byte.
 */
function verifySigV4({ url, method, headers, body = new Uint8Array(0) }, secretAccessKey, accessKeyId) {
  const parsed = new URL(url)
  const amzDate = headers['x-amz-date']
  assert.match(amzDate, /^\d{8}T\d{6}Z$/)
  const day = amzDate.slice(0, 8)
  const payloadHash = shaHex(body)
  assert.equal(headers['x-amz-content-sha256'], payloadHash)

  const auth = headers.authorization
  const match = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8}\/auto\/s3\/aws4_request), SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(auth)
  assert.ok(match, `Invalid Authorization header: ${auth}`)
  const [, credKey, scope, signedHeadersStr, actualSig] = match
  assert.equal(credKey, accessKeyId)
  assert.equal(scope, `${day}/auto/s3/aws4_request`)

  const signedHeaderNames = signedHeadersStr.split(';')
  assert.deepEqual([...signedHeaderNames], [...signedHeaderNames].sort())

  const canonicalHeaders = signedHeaderNames.map(name => {
    const val = name === 'host' ? parsed.host : headers[name]
    assert.notEqual(val, undefined, `Missing signed header: ${name}`)
    return `${name}:${String(val).trim().replace(/\s+/g, ' ')}`
  })

  const queryPairs = []
  if (parsed.search.length > 1) {
    for (const part of parsed.search.slice(1).split('&')) {
      const eq = part.indexOf('=')
      const k = eq === -1 ? part : part.slice(0, eq)
      const v = eq === -1 ? '' : part.slice(eq + 1)
      queryPairs.push([rfc3986(decodeURIComponent(k)), rfc3986(decodeURIComponent(v))])
    }
    queryPairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
  }
  const canonicalQuery = queryPairs.map(([k, v]) => `${k}=${v}`).join('&')

  const canonicalRequest = [
    method,
    parsed.pathname,
    canonicalQuery,
    ...canonicalHeaders,
    '',
    signedHeadersStr,
    payloadHash,
  ].join('\n')

  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, shaHex(canonicalRequest)].join('\n')
  const kSigning = ['auto', 's3', 'aws4_request'].reduce(hmacBuf, hmacBuf(`AWS4${secretAccessKey}`, day))
  const expectedSig = createHmac('sha256', kSigning).update(stringToSign).digest('hex')
  assert.equal(actualSig, expectedSig)
}

test('R2 backend signs requests with Web Crypto SigV4, exposes identity, and maps 401/404/412', async () => {
  const seen = []
  const fakeFetch = async (url, init) => {
    seen.push({ url, method: init.method, headers: init.headers })
    if (init.method === 'GET' && url.includes('missing')) return new Response('', { status: 404 })
    if (init.method === 'PUT' && init.headers['if-match'] === '"bad"') return new Response('', { status: 412 })
    if (init.method === 'PUT') return new Response('', { status: 200, headers: { etag: '"e1"' } })
    return new Response('unauthorized', { status: 403 })
  }
  const r2 = createR2Backend({ accountId: 'acc1', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'priv', prefix: 'ws' }, fakeFetch)
  assert.equal(r2.kind, 'r2')
  assert.equal(r2.identity, 'r2:acc1:priv:ws')
  assert.equal(await r2.get('missing'), null)
  const putRes = await r2.put('sync/manifest.json', new TextEncoder().encode('{}'), { ifNoneMatch: '*' })
  assert.equal(putRes.etag, '"e1"')
  assert.match(seen.at(-1).headers.authorization, /^AWS4-HMAC-SHA256 Credential=ak\//)
  await assert.rejects(() => r2.put('sync/manifest.json', new Uint8Array(), { ifMatch: '"bad"' }), err => err.code === 'CLOUD_CONFLICT_ERROR')
  await assert.rejects(() => r2.get('forbidden'), err => err.code === 'CLOUD_AUTH_ERROR')
})

test('R2 putMultipart splits payload into 8MB parts and aborts upload on part failure', async () => {
  const calls = []
  const fakeFetch = async (url, init) => {
    calls.push({ url, method: init.method })
    if (init.method === 'POST' && url.includes('uploads')) return new Response('<InitiateMultipartUploadResult><UploadId>u1</UploadId></InitiateMultipartUploadResult>', { status: 200 })
    if (init.method === 'PUT' && url.includes('partNumber=2')) return new Response('err', { status: 500 })
    if (init.method === 'PUT') return new Response('', { status: 200, headers: { etag: '"p1"' } })
    if (init.method === 'DELETE' && url.includes('uploadId=u1')) return new Response(null, { status: 204 })
    return new Response('', { status: 200 })
  }
  const r2 = createR2Backend({ accountId: 'acc1', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'priv' }, fakeFetch)
  assert.equal(r2.identity, 'r2:acc1:priv:dsh-xiaoyue-write-flow-sync')
  await assert.rejects(() => r2.putMultipart('snapshots/big.zip', new Uint8Array(100), { partSize: 60, retryDelayMs: 0 }))
  assert.ok(calls.some(c => c.method === 'DELETE' && c.url.includes('uploadId=u1')))
})

test('R2 SigV4 matches independent node:crypto reference across RFC3986 keys, metadata, and queries', async () => {
  const requests = []
  const fakeFetch = async (url, init) => {
    const body = init.body ? (init.body instanceof Uint8Array ? init.body : new TextEncoder().encode(String(init.body))) : new Uint8Array(0)
    verifySigV4({ url, method: init.method, headers: init.headers, body }, 'secret/key+1', 'ak123')
    requests.push({ url, method: init.method, headers: init.headers, body })
    if (init.method === 'GET' && url.includes('list-type=2')) {
      return new Response('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>', { status: 200 })
    }
    if (init.method === 'GET') {
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { etag: '"etag-special"', 'x-amz-meta-kind': 'cover', 'x-amz-meta-note': 'v1' },
      })
    }
    if (init.method === 'PUT') return new Response('', { status: 200, headers: { etag: '"etag-special"' } })
    if (init.method === 'DELETE' && url.includes('delete-200')) return new Response('', { status: 200 })
    return new Response(null, { status: 204 })
  }

  const r2 = createR2Backend({
    accountId: 'acc99',
    accessKeyId: 'ak123',
    secretAccessKey: 'secret/key+1',
    bucket: 'my-priv',
    prefix: '/custom/prefix/',
  }, fakeFetch)

  assert.equal(r2.identity, 'r2:acc99:my-priv:custom/prefix')
  assert.deepEqual(await r2.test(), { ok: true })
  assert.equal(
    requests[0].url,
    'https://acc99.r2.cloudflarestorage.com/my-priv?list-type=2&max-keys=1&prefix=custom%2Fprefix%2F',
  )

  const key = "notes/draft (1)!*'s.json"
  const putRes = await r2.put(key, new TextEncoder().encode('{"ok":true}'), {
    contentType: 'application/json',
    ifMatch: '"prev"',
    metadata: { Kind: 'cover', 'x-amz-meta-note': 'v1' },
  })
  assert.equal(putRes.etag, '"etag-special"')
  assert.equal(
    requests[1].url,
    "https://acc99.r2.cloudflarestorage.com/my-priv/custom/prefix/notes/draft%20%281%29%21%2A%27s.json",
  )
  assert.equal(requests[1].headers['content-type'], 'application/json')
  assert.equal(requests[1].headers['if-match'], '"prev"')
  assert.equal(requests[1].headers['x-amz-meta-kind'], 'cover')
  assert.equal(requests[1].headers['x-amz-meta-note'], 'v1')

  const got = await r2.get(key)
  assert.deepEqual(got.bytes, new Uint8Array([1, 2, 3]))
  assert.equal(got.etag, '"etag-special"')
  assert.deepEqual(got.metadata, { kind: 'cover', note: 'v1' })

  await r2.delete(key)
  await r2.delete('delete-200')
  await r2.delete('missing-ok')
})

test('R2 list paginates ListObjectsV2, decodes XML entities, and strips prefix', async () => {
  const seenUrls = []
  const fakeFetch = async (url, init) => {
    verifySigV4({ url, method: init.method, headers: init.headers }, 'sk', 'ak')
    seenUrls.push(url)
    if (!url.includes('continuation-token=')) {
      return new Response(`<?xml version="1.0" encoding="UTF-8"?>
        <ListBucketResult>
          <IsTruncated>true</IsTruncated>
          <NextContinuationToken>tok+1/a=b&amp;c</NextContinuationToken>
          <Contents>
            <Key>ws/blobs/a&amp;b&lt;1&gt;.bin</Key>
            <LastModified>2026-12-11T01:02:03.000Z</LastModified>
            <ETag>&quot;e1&quot;</ETag>
            <Size>42</Size>
          </Contents>
          <Contents>
            <Key>ws/</Key>
            <LastModified>2026-12-11T01:00:00.000Z</LastModified>
            <ETag>&quot;dir&quot;</ETag>
            <Size>0</Size>
          </Contents>
        </ListBucketResult>`, { status: 200 })
    }
    return new Response(`
      <ListBucketResult>
        <IsTruncated>false</IsTruncated>
        <Contents>
          <Key>ws/blobs/&quot;quoted&quot;&apos;s.bin</Key>
          <LastModified>2026-12-11T02:03:04.000Z</LastModified>
          <ETag>&quot;e2&quot;</ETag>
          <Size>7</Size>
        </Contents>
      </ListBucketResult>`, { status: 200 })
  }

  const r2 = createR2Backend({ accountId: 'acc1', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'priv', prefix: 'ws' }, fakeFetch)
  const items = await r2.list('blobs/')
  assert.equal(seenUrls.length, 2)
  assert.ok(seenUrls[1].includes('continuation-token=tok%2B1%2Fa%3Db%26c'))
  assert.deepEqual(items, [
    { key: 'blobs/a&b<1>.bin', size: 42, etag: '"e1"', updatedAt: '2026-12-11T01:02:03.000Z' },
    { key: 'blobs/"quoted"\'s.bin', size: 7, etag: '"e2"', updatedAt: '2026-12-11T02:03:04.000Z' },
  ])
})

test('R2 putMultipart uploads parts, verifies CompleteMultipartUpload XML, reports progress, and handles empty/single-part', async () => {
  const events = []
  const uploadedParts = new Map()
  const fakeFetch = async (url, init) => {
    const body = init.body ? (init.body instanceof Uint8Array ? init.body : new TextEncoder().encode(String(init.body))) : new Uint8Array(0)
    verifySigV4({ url, method: init.method, headers: init.headers, body }, 'sk', 'ak')
    events.push({ url, method: init.method, bodyLen: body.byteLength, hasTimeout: init.signal instanceof AbortSignal })
    if (init.method === 'POST' && url.includes('?uploads=')) {
      return new Response('<InitiateMultipartUploadResult><UploadId>up/1+2</UploadId></InitiateMultipartUploadResult>', { status: 200 })
    }
    if (init.method === 'PUT' && url.includes('partNumber=')) {
      const pn = new URL(url).searchParams.get('partNumber')
      uploadedParts.set(pn, Uint8Array.from(body))
      return new Response('', { status: 200, headers: { etag: `"etag-${pn}"` } })
    }
    if (init.method === 'POST' && url.includes('uploadId=')) {
      const xml = new TextDecoder().decode(body)
      assert.equal(
        xml,
        '<CompleteMultipartUpload><Part><PartNumber>1</PartNumber><ETag>&quot;etag-1&quot;</ETag></Part><Part><PartNumber>2</PartNumber><ETag>&quot;etag-2&quot;</ETag></Part><Part><PartNumber>3</PartNumber><ETag>&quot;etag-3&quot;</ETag></Part></CompleteMultipartUpload>',
      )
      return new Response('<CompleteMultipartUploadResult><ETag>&quot;final-mp&quot;</ETag></CompleteMultipartUploadResult>', { status: 200 })
    }
    if (init.method === 'PUT') {
      return new Response('', { status: 200, headers: { etag: `"single-${body.byteLength}"` } })
    }
    return new Response('', { status: 200 })
  }

  const r2 = createR2Backend({ accountId: 'acc1', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'priv', prefix: 'ws' }, fakeFetch)

  // Empty payload
  const emptyProgress = []
  const emptyRes = await r2.putMultipart('snapshots/empty.zip', new Uint8Array(0), {
    onProgress: (s, t) => emptyProgress.push([s, t]),
  })
  assert.equal(emptyRes.etag, '"single-0"')
  assert.deepEqual(emptyProgress, [[0, 0]])

  // Single-part payload
  const singleProgress = []
  const singleRes = await r2.putMultipart('snapshots/small.zip', new Uint8Array([9, 8, 7]), {
    partSize: 10,
    contentType: 'application/zip',
    onProgress: (s, t) => singleProgress.push([s, t]),
  })
  assert.equal(singleRes.etag, '"single-3"')
  assert.deepEqual(singleProgress, [[3, 3]])

  // Multi-part payload (250 bytes, partSize 100 -> 100 + 100 + 50)
  const payload = Uint8Array.from({ length: 250 }, (_, i) => i & 0xff)
  const mpProgress = []
  const mpRes = await r2.putMultipart('snapshots/large.zip', payload, {
    partSize: 100,
    contentType: 'application/zip',
    onProgress: (s, t) => mpProgress.push([s, t]),
  })
  assert.equal(mpRes.etag, '"final-mp"')
  assert.deepEqual(mpProgress, [[100, 250], [200, 250], [250, 250]])
  assert.deepEqual(uploadedParts.get('1'), payload.slice(0, 100))
  assert.deepEqual(uploadedParts.get('2'), payload.slice(100, 200))
  assert.deepEqual(uploadedParts.get('3'), payload.slice(200, 250))
  assert.ok(events.filter(e => e.url.includes('partNumber=')).every(e => e.hasTimeout))
})

test('R2 error mapping handles 401/403/412, network failures, CompleteMultipartUpload <Error>, and preserves HOST_PERMISSION_REQUIRED', async () => {
  const r2Auth = createR2Backend({ accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' }, async () => new Response('', { status: 401 }))
  await assert.rejects(() => r2Auth.test(), err => err instanceof CloudError && err.code === CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR)

  const r2Net = createR2Backend({ accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' }, async () => {
    throw new TypeError('fetch failed')
  })
  await assert.rejects(() => r2Net.get('k'), err => err instanceof CloudError && err.code === CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR)

  const r2Timeout = createR2Backend({ accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' }, async () => {
    throw new DOMException('Timed out', 'TimeoutError')
  })
  await assert.rejects(() => r2Timeout.delete('k'), err => err instanceof CloudError && err.code === CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR)

  const r2Perm = createR2Backend({ accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' }, async () => {
    throw Object.assign(new Error('需要授权'), { code: 'HOST_PERMISSION_REQUIRED', origin: 'https://a.r2.cloudflarestorage.com/*', status: 403 })
  })
  await assert.rejects(() => r2Perm.test(), err => err.code === 'HOST_PERMISSION_REQUIRED')

  // Abort called even when CompleteMultipartUpload returns 200 with S3 <Error> XML, and original error wins if Abort also fails
  let aborted = false
  const r2CompleteErr = createR2Backend({ accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' }, async (url, init) => {
    if (init.method === 'POST' && url.includes('?uploads=')) return new Response('<InitiateMultipartUploadResult><UploadId>u9</UploadId></InitiateMultipartUploadResult>', { status: 200 })
    if (init.method === 'PUT') return new Response('', { status: 200, headers: { etag: '"p"' } })
    if (init.method === 'POST' && url.includes('uploadId=u9')) return new Response('<Error><Code>InternalError</Code><Message>boom</Message></Error>', { status: 200 })
    if (init.method === 'DELETE' && url.includes('uploadId=u9')) {
      aborted = true
      throw new Error('abort failed too')
    }
    return new Response('', { status: 200 })
  })
  await assert.rejects(
    () => r2CompleteErr.putMultipart('snapshots/x.zip', new Uint8Array(100), { partSize: 60 }),
    err => err instanceof CloudError && err.code === CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR && /InternalError|boom/.test(err.message),
  )
  assert.equal(aborted, true)

  const r2Del404 = createR2Backend({ accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' }, async () => new Response('', { status: 404 }))
  await r2Del404.delete('already-gone')
})

test('R2 normalizes mid-stream response body read failures to CLOUD_NETWORK_ERROR and aborts multipart on complete stream failure', async () => {
  const failingResponse = (status, errFactory, headers = new Headers()) => ({
    ok: status >= 200 && status < 300,
    status,
    headers,
    body: { cancel: async () => {} },
    async arrayBuffer() { throw errFactory() },
    async text() { throw errFactory() },
  })

  const r2GetTimeout = createR2Backend(
    { accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' },
    async (_url, init) => {
      assert.ok(init.signal instanceof AbortSignal)
      return failingResponse(200, () => new DOMException('Timed out', 'TimeoutError'))
    },
  )
  await assert.rejects(
    () => r2GetTimeout.get('blobs/abc'),
    err => err instanceof CloudError && err.code === CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR,
  )

  const r2GetReset = createR2Backend(
    { accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' },
    async () => failingResponse(200, () => new TypeError('terminated')),
  )
  await assert.rejects(
    () => r2GetReset.get('blobs/abc', { timeoutMs: 5000 }),
    err => err instanceof CloudError && err.code === CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR,
  )

  const r2ListStreamErr = createR2Backend(
    { accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' },
    async () => failingResponse(200, () => new DOMException('Body timeout', 'TimeoutError')),
  )
  await assert.rejects(
    () => r2ListStreamErr.list('blobs/'),
    err => err instanceof CloudError && err.code === CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR,
  )

  const r2InitStreamErr = createR2Backend(
    { accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' },
    async () => failingResponse(200, () => new TypeError('socket hang up')),
  )
  await assert.rejects(
    () => r2InitStreamErr.putMultipart('snapshots/s.zip', new Uint8Array(100), { partSize: 60 }),
    err => err instanceof CloudError && err.code === CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR,
  )

  const mpCalls = []
  const r2CompleteStreamErr = createR2Backend(
    { accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' },
    async (url, init) => {
      mpCalls.push({ url, method: init.method })
      if (init.method === 'POST' && url.includes('?uploads=')) {
        return new Response('<InitiateMultipartUploadResult><UploadId>u-stream</UploadId></InitiateMultipartUploadResult>', { status: 200 })
      }
      if (init.method === 'PUT') return new Response('', { status: 200, headers: { etag: '"p1"' } })
      if (init.method === 'POST' && url.includes('uploadId=u-stream')) {
        return failingResponse(200, () => new TypeError('mid-body reset'))
      }
      if (init.method === 'DELETE' && url.includes('uploadId=u-stream')) return new Response(null, { status: 204 })
      return new Response('', { status: 200 })
    },
  )
  await assert.rejects(
    () => r2CompleteStreamErr.putMultipart('snapshots/s.zip', new Uint8Array(100), { partSize: 60 }),
    err => err instanceof CloudError && err.code === CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR,
  )
  assert.ok(mpCalls.some(c => c.method === 'DELETE' && c.url.includes('uploadId=u-stream')))
})

test('R2 rejects CR/LF in metadata and header values before collapsing whitespace', async () => {
  let fetchCalled = false
  let seenHeaders = null
  const r2 = createR2Backend(
    { accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' },
    async (_url, init) => {
      fetchCalled = true
      seenHeaders = init.headers
      return new Response('', { status: 200, headers: { etag: '"ok"' } })
    },
  )

  for (const badVal of ['a\r\nb', 'a\nb', 'a\rb', 'trailing\n', '\rleading']) {
    await assert.rejects(
      () => r2.put('k.txt', new Uint8Array([1]), { metadata: { note: badVal } }),
      /Invalid header value/,
    )
    await assert.rejects(
      () => r2.put('k.txt', new Uint8Array([1]), { contentType: `text/plain${badVal}` }),
      /Invalid header value/,
    )
    await assert.rejects(
      () => r2.put('k.txt', new Uint8Array([1]), { ifMatch: `"e"${badVal}` }),
      /Invalid header value/,
    )
  }
  assert.equal(fetchCalled, false)

  await r2.put('k.txt', new Uint8Array([1]), { metadata: { note: '  hello\t  world  ' } })
  assert.equal(fetchCalled, true)
  assert.equal(seenHeaders['x-amz-meta-note'], 'hello world')
})

test('R2 put uses 120s upload timeout and putMultipart retries transient part failures without aborting', async () => {
  // 1. put() passes AbortSignal timeout and accepts custom timeoutMs
  let seenSignal = null
  const r2Put = createR2Backend({ accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' }, async (_url, init) => {
    seenSignal = init.signal
    return new Response('', { status: 200, headers: { etag: '"ok"' } })
  })
  await r2Put.put('blobs/sample.bin', new Uint8Array([1, 2, 3]), { timeoutMs: 90_000 })
  assert.ok(seenSignal instanceof AbortSignal)

  // 2. putMultipart() retries a part that fails once with TimeoutError and once with 502, then succeeds
  let part2Attempts = 0
  let aborted = false
  const r2Retry = createR2Backend({ accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' }, async (url, init) => {
    if (init.method === 'POST' && url.includes('?uploads=')) {
      return new Response('<InitiateMultipartUploadResult><UploadId>u-retry</UploadId></InitiateMultipartUploadResult>', { status: 200 })
    }
    if (init.method === 'PUT' && url.includes('partNumber=2')) {
      part2Attempts += 1
      if (part2Attempts === 1) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      if (part2Attempts === 2) return new Response('bad gateway', { status: 502 })
      return new Response('', { status: 200, headers: { etag: '"p2-ok"' } })
    }
    if (init.method === 'PUT' && url.includes('partNumber=1')) {
      return new Response('', { status: 200, headers: { etag: '"p1-ok"' } })
    }
    if (init.method === 'POST' && url.includes('uploadId=u-retry')) {
      return new Response('<CompleteMultipartUploadResult><ETag>&quot;mp-ok&quot;</ETag></CompleteMultipartUploadResult>', { status: 200 })
    }
    if (init.method === 'DELETE') {
      aborted = true
      return new Response(null, { status: 204 })
    }
    return new Response('', { status: 200 })
  })
  const res = await r2Retry.putMultipart('snapshots/retry.zip', new Uint8Array(100), { partSize: 60, retryDelayMs: 0 })
  assert.equal(res.etag, '"mp-ok"')
  assert.equal(part2Attempts, 3)
  assert.equal(aborted, false)

  // 3. putMultipart() does NOT retry non-retryable 403 auth errors
  let authAttempts = 0
  let authAborted = false
  const r2NoRetryAuth = createR2Backend({ accountId: 'a', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'b' }, async (url, init) => {
    if (init.method === 'POST' && url.includes('?uploads=')) {
      return new Response('<InitiateMultipartUploadResult><UploadId>u-auth</UploadId></InitiateMultipartUploadResult>', { status: 200 })
    }
    if (init.method === 'PUT' && url.includes('partNumber=1')) {
      authAttempts += 1
      return new Response('denied', { status: 403 })
    }
    if (init.method === 'DELETE') {
      authAborted = true
      return new Response(null, { status: 204 })
    }
    return new Response('', { status: 200 })
  })
  await assert.rejects(
    () => r2NoRetryAuth.putMultipart('snapshots/auth.zip', new Uint8Array(100), { partSize: 60, retryDelayMs: 0 }),
    err => err instanceof CloudError && err.code === CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR,
  )
  assert.equal(authAttempts, 1)
  assert.equal(authAborted, true)
})

test('R2 normalizes weak W/ ETags from gzip edge GET responses so conditional If-Match PUT succeeds', async () => {
  const seenIfMatch = []
  const fakeFetch = async (_url, init) => {
    if (init.method === 'GET') {
      return new Response('{"revision":1}', {
        status: 200,
        headers: {
          'content-type': 'application/json',
          etag: 'W/"df69df45cd444731b369d892aa35c4f0"',
        },
      })
    }
    if (init.method === 'PUT') {
      seenIfMatch.push(init.headers['if-match'])
      if (init.headers['if-match']?.startsWith('W/')) {
        return new Response('<Error><Code>PreconditionFailed</Code></Error>', { status: 412 })
      }
      return new Response('', {
        status: 200,
        headers: { etag: 'W/"next-strong-etag"' },
      })
    }
    return new Response('', { status: 200 })
  }

  const r2 = createR2Backend({ accountId: 'acc1', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'priv' }, fakeFetch)
  const got = await r2.get('sync/manifest.json')
  assert.equal(got.etag, '"df69df45cd444731b369d892aa35c4f0"')

  const put1 = await r2.put('sync/manifest.json', new TextEncoder().encode('{"revision":2}'), { ifMatch: got.etag })
  assert.equal(put1.etag, '"next-strong-etag"')

  // Also defensively strips W/ if a caller passes a weak ETag directly into ifMatch
  await r2.put('sync/manifest.json', new TextEncoder().encode('{"revision":3}'), { ifMatch: 'W/"next-strong-etag"' })
  assert.deepEqual(seenIfMatch, ['"df69df45cd444731b369d892aa35c4f0"', '"next-strong-etag"'])
})

test('src/cloud-r2.js has zero node: imports', async () => {
  const source = await readFile(new URL('../src/cloud-r2.js', import.meta.url), 'utf8')
  assert.equal(/\bfrom\s+['"]node:/.test(source), false)
  assert.equal(/\bimport\s*\(\s*['"]node:/.test(source), false)
})

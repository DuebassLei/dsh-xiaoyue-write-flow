import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryIdbBackend, createVfs } from './helpers/host-compat/vfs.js'
import {
  BACKEND_OPTIONS,
  createCloudSyncController,
  formFromConfig,
} from '../client/cloud-sync-model.js'
import { createArticle } from '../src/article.js'
import { createDiskVfs } from '../src/backup-disk.js'
import { CLOUD_ERROR_CODES } from '../src/cloud-backend.js'
import { createCloudApi } from '../src/cloud-api.js'
import { readSyncConfig, writeSyncConfig } from '../src/cloud-config.js'
import { runCloudGc } from '../src/cloud-gc.js'
import { GDRIVE_RESUMABLE_CHUNK_GRANULARITY, GDRIVE_SCOPE, createGDriveBackend } from '../src/cloud-gdrive.js'
import {
  buildGDriveAuthUrl,
  createPkcePair,
  ensureDesktopGDriveAccessToken,
  exchangeGDriveCode,
  refreshGDriveToken,
  startDesktopGDriveOAuth,
} from '../src/cloud-gdrive-oauth.js'
import { MANIFEST_FORMAT, MANIFEST_SCHEMA_VERSION, canonicalManifestHash, sha256Hex } from '../src/cloud-manifest.js'
import { syncEncryptedSecrets } from '../src/cloud-secrets.js'
import {
  createCloudSnapshot,
  inspectCloudSnapshot,
  listCloudSnapshots,
  restoreCloudSnapshot,
} from '../src/cloud-snapshots.js'
import { checkCloudUpdates, recoverSyncJournal, runCloudSync } from '../src/cloud-sync.js'
import { route } from '../src/host.js'
import { PREP_EMPTY } from '../src/prep.js'
import { updateSettings } from '../src/settings.js'
import { JsonStore, Store } from '../src/store.js'

const enc = s => new TextEncoder().encode(typeof s === 'string' ? s : JSON.stringify(s, null, 2))
const dec = b => new TextDecoder().decode(b)

function memVfs() {
  return createVfs({ channel: null, backend: createMemoryIdbBackend() })
}

function parseMultipartRelated(contentType, bodyInput) {
  const match = /boundary=([^\s;]+)/i.exec(contentType || '')
  if (!match) throw new Error(`Missing multipart boundary in ${contentType}`)
  const boundary = match[1].replace(/^"|"$/g, '')
  const raw = bodyInput instanceof Uint8Array ? bodyInput : new Uint8Array(bodyInput)
  const boundaryBytes = enc(`--${boundary}`)

  const findBytes = (haystack, needle, from = 0) => {
    outer: for (let i = from; i <= haystack.length - needle.length; i++) {
      for (let j = 0; j < needle.length; j++) {
        if (haystack[i + j] !== needle[j]) continue outer
      }
      return i
    }
    return -1
  }

  const parts = []
  let cursor = findBytes(raw, boundaryBytes, 0)
  while (cursor !== -1) {
    cursor += boundaryBytes.length
    if (raw[cursor] === 45 && raw[cursor + 1] === 45) break // -- closing
    if (raw[cursor] === 13 && raw[cursor + 1] === 10) cursor += 2
    const nextBoundary = findBytes(raw, boundaryBytes, cursor)
    if (nextBoundary === -1) break
    let partEnd = nextBoundary
    if (raw[partEnd - 2] === 13 && raw[partEnd - 1] === 10) partEnd -= 2
    const partSlice = raw.subarray(cursor, partEnd)
    const headerSep = findBytes(partSlice, enc('\r\n\r\n'), 0)
    if (headerSep === -1) throw new Error('Malformed multipart part headers')
    const headerText = dec(partSlice.subarray(0, headerSep))
    const bodyBytes = partSlice.subarray(headerSep + 4)
    parts.push({ headerText, bodyBytes })
    cursor = nextBoundary
  }
  return parts
}

function unescapeDriveQ(val) {
  return val.replace(/\\(.)/g, '$1')
}

function createMockGoogleDriveServer({
  permissionId = 'perm_user_001',
  emailAddress = 'author@example.com',
  displayName = 'Author',
  validTokens = new Set(['valid-token']),
  pageSizeOverride = null,
  onCreateFile = null,
  onPatchFile = null,
  onGetFileMedia = null,
  expectedClientId = 'test-client-id',
  expectedClientSecret = 'test-client-secret',
} = {}) {
  let idSeq = 0
  let timeSeq = Date.now() - 60_000
  let revSeq = 0
  const files = new Map()
  const resumableSessions = new Map()
  const authCodes = new Map()
  const refreshTokens = new Map([['refresh-tok-1', { scope: GDRIVE_SCOPE, clientId: expectedClientId }]])
  const calls = []

  const nextId = (prefix = 'gd') => `${prefix}_${String(++idSeq).padStart(4, '0')}`
  const nextIso = () => new Date((timeSeq += 1000)).toISOString()

  const jsonRes = (status, data, extraHeaders = {}) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8', ...extraHeaders },
    })

  const checkAuth = headers => {
    const auth = headers.get('authorization') || ''
    const m = /^Bearer\s+(.+)$/i.exec(auth)
    if (!m || !validTokens.has(m[1])) return null
    return m[1]
  }

  const publicFileMeta = f => ({
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    parents: [...f.parents],
    size: String(f.bytes.byteLength),
    createdTime: f.createdTime,
    modifiedTime: f.modifiedTime,
    ...(f.mimeType !== 'application/vnd.google-apps.folder' ? { headRevisionId: f.headRevisionId } : {}),
    version: String(f.version),
    ...(f.appProperties ? { appProperties: { ...f.appProperties } } : {}),
    trashed: Boolean(f.trashed),
  })

  const createFileRecord = ({
    id = nextId('file'),
    name,
    mimeType = 'application/octet-stream',
    parents = ['root'],
    bytes = new Uint8Array(0),
    appProperties = undefined,
    createdTime = nextIso(),
  }) => {
    const record = {
      id,
      name,
      mimeType,
      parents: [...parents],
      bytes: Uint8Array.from(bytes),
      createdTime,
      modifiedTime: createdTime,
      headRevisionId: `rev_${++revSeq}`,
      version: 1,
      httpEtag: `"gd-http-${revSeq}"`,
      appProperties: appProperties ? { ...appProperties } : undefined,
      trashed: false,
    }
    files.set(id, record)
    return record
  }

  const matchQuery = (file, q) => {
    if (!q) return true
    if (/\btrashed\s*=\s*false\b/i.test(q) && file.trashed) return false
    const mimeMatch = /mimeType\s*=\s*'((?:\\.|[^'])*)'/i.exec(q)
    if (mimeMatch && file.mimeType !== unescapeDriveQ(mimeMatch[1])) return false
    const nameMatch = /\bname\s*=\s*'((?:\\.|[^'])*)'/i.exec(q)
    if (nameMatch && file.name !== unescapeDriveQ(nameMatch[1])) return false
    const parentMatches = [...q.matchAll(/'((?:\\.|[^'])*)'\s+in\s+parents/gi)]
    for (const pm of parentMatches) {
      const pid = unescapeDriveQ(pm[1])
      if (!file.parents.includes(pid)) return false
    }
    return true
  }

  const fetchImpl = async (input, init = {}) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(rawUrl)
    const method = (init.method || 'GET').toUpperCase()
    const headers = new Headers(init.headers || {})
    calls.push({ method, url: url.toString(), headers: Object.fromEntries(headers) })

    // Google OAuth2 Token endpoint
    if (url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/token' && method === 'POST') {
      const form = new URLSearchParams(typeof init.body === 'string' ? init.body : dec(init.body || new Uint8Array()))
      const grantType = form.get('grant_type')
      if (grantType === 'authorization_code') {
        const code = form.get('code')
        const entry = authCodes.get(code)
        if (!entry) return jsonRes(400, { error: 'invalid_grant' })
        if (entry.clientId !== form.get('client_id')) return jsonRes(401, { error: 'invalid_client' })
        if (entry.clientSecret && entry.clientSecret !== form.get('client_secret')) {
          return jsonRes(401, { error: 'invalid_client' })
        }
        if (entry.redirectUri !== form.get('redirect_uri')) return jsonRes(400, { error: 'redirect_uri_mismatch' })
        const expectedChallenge = createHash('sha256').update(form.get('code_verifier') || '').digest('base64url')
        if (expectedChallenge !== entry.codeChallenge) return jsonRes(400, { error: 'invalid_grant', error_description: 'PKCE mismatch' })
        authCodes.delete(code)
        const accessToken = `access_${nextId('tok')}`
        const refreshToken = `refresh_${nextId('rt')}`
        validTokens.add(accessToken)
        refreshTokens.set(refreshToken, { scope: GDRIVE_SCOPE, clientId: entry.clientId, clientSecret: entry.clientSecret })
        return jsonRes(200, {
          access_token: accessToken,
          refresh_token: refreshToken,
          expires_in: 3600,
          scope: GDRIVE_SCOPE,
          token_type: 'Bearer',
        })
      }
      if (grantType === 'refresh_token') {
        const rt = form.get('refresh_token')
        const entry = refreshTokens.get(rt)
        if (!entry || entry.clientId !== form.get('client_id')) return jsonRes(400, { error: 'invalid_grant' })
        if (entry.clientSecret && entry.clientSecret !== form.get('client_secret')) {
          return jsonRes(401, { error: 'invalid_client' })
        }
        const accessToken = `access_${nextId('tok')}`
        validTokens.add(accessToken)
        return jsonRes(200, {
          access_token: accessToken,
          expires_in: 3600,
          scope: GDRIVE_SCOPE,
          token_type: 'Bearer',
        })
      }
      return jsonRes(400, { error: 'unsupported_grant_type' })
    }

    // Resumable upload chunk PUT (does not require Authorization header)
    if (url.origin === 'https://www.googleapis.com' && url.pathname === '/upload/drive/v3/files' && url.searchParams.get('upload_id') && method === 'PUT') {
      const uploadId = url.searchParams.get('upload_id')
      const session = resumableSessions.get(uploadId)
      if (!session) return jsonRes(404, { error: { code: 404, message: 'Upload session not found' } })
      const rangeHeader = headers.get('content-range') || ''
      const m = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(rangeHeader)
      if (!m) return jsonRes(400, { error: { code: 400, message: `Invalid Content-Range: ${rangeHeader}` } })
      const start = Number(m[1])
      const end = Number(m[2])
      const total = Number(m[3])
      const chunk = init.body instanceof Uint8Array ? init.body : new Uint8Array(init.body || 0)
      if (start !== session.received || chunk.byteLength !== end - start + 1 || total !== session.total) {
        return jsonRes(400, { error: { code: 400, message: 'Chunk range mismatch' } })
      }
      session.chunks.push(Uint8Array.from(chunk))
      session.received = end + 1
      if (session.received < total) {
        return new Response(null, {
          status: 308,
          headers: { range: `bytes=0-${end}` },
        })
      }
      const combined = new Uint8Array(total)
      let off = 0
      for (const c of session.chunks) {
        combined.set(c, off)
        off += c.byteLength
      }
      resumableSessions.delete(uploadId)
      if (session.mode === 'create') {
        const record = createFileRecord({
          name: session.meta.name,
          mimeType: session.contentType,
          parents: session.meta.parents || ['root'],
          bytes: combined,
          appProperties: session.meta.appProperties,
        })
        return jsonRes(200, publicFileMeta(record), { etag: record.httpEtag })
      }
      const existing = files.get(session.fileId)
      if (!existing || existing.trashed) return jsonRes(404, { error: { code: 404, message: 'Not Found' } })
      if (session.ifMatch && existing.httpEtag !== session.ifMatch) {
        return jsonRes(412, { error: { code: 412, message: 'Precondition Failed' } })
      }
      existing.bytes = combined
      existing.modifiedTime = nextIso()
      existing.headRevisionId = `rev_${++revSeq}`
      existing.version += 1
      existing.httpEtag = `"gd-http-${revSeq}"`
      if (session.meta.appProperties) {
        existing.appProperties = { ...(existing.appProperties || {}), ...session.meta.appProperties }
      }
      return jsonRes(200, publicFileMeta(existing), { etag: existing.httpEtag })
    }

    // Authenticated Drive v3 API endpoints
    if (!checkAuth(headers)) {
      return jsonRes(401, { error: { code: 401, message: 'Invalid Credentials' } })
    }

    if (url.pathname === '/drive/v3/about' && method === 'GET') {
      return jsonRes(200, { user: { permissionId, emailAddress, displayName } })
    }

    if (url.pathname === '/drive/v3/files' && method === 'GET') {
      const orderBy = url.searchParams.get('orderBy') || ''
      if (orderBy) {
        const validOrderKeys = new Set([
          'createdTime', 'folder', 'modifiedByMeTime', 'modifiedTime', 'name',
          'name_natural', 'quotaBytesUsed', 'recency', 'sharedWithMeTime', 'starred', 'viewedByMeTime',
        ])
        for (const rawPart of orderBy.split(',')) {
          const tokens = rawPart.trim().split(/\s+/).filter(Boolean)
          if (
            tokens.length === 0
            || tokens.length > 2
            || !validOrderKeys.has(tokens[0])
            || (tokens.length === 2 && tokens[1] !== 'desc')
          ) {
            return jsonRes(400, { error: { code: 400, message: 'Invalid Value' } })
          }
        }
      }
      const q = url.searchParams.get('q') || ''
      const matched = [...files.values()].filter(f => matchQuery(f, q))
      matched.sort((a, b) => (
        a.createdTime < b.createdTime ? -1 : a.createdTime > b.createdTime ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
      ))
      const pageSize = pageSizeOverride ?? Number(url.searchParams.get('pageSize') || 100)
      const token = url.searchParams.get('pageToken')
      const offset = token ? Number(token) : 0
      const slice = matched.slice(offset, offset + pageSize)
      const nextOffset = offset + slice.length
      return jsonRes(200, {
        files: slice.map(publicFileMeta),
        ...(nextOffset < matched.length ? { nextPageToken: String(nextOffset) } : {}),
      })
    }

    if (url.pathname === '/drive/v3/files' && method === 'POST') {
      const body = JSON.parse(typeof init.body === 'string' ? init.body : dec(init.body))
      const record = createFileRecord({
        name: body.name,
        mimeType: body.mimeType || 'application/octet-stream',
        parents: body.parents || ['root'],
        appProperties: body.appProperties,
      })
      return jsonRes(200, publicFileMeta(record), { etag: record.httpEtag })
    }

    if (url.pathname === '/upload/drive/v3/files' && method === 'POST') {
      const uploadType = url.searchParams.get('uploadType')
      if (uploadType === 'resumable') {
        const meta = JSON.parse(typeof init.body === 'string' ? init.body : dec(init.body))
        const uploadId = nextId('up')
        resumableSessions.set(uploadId, {
          mode: 'create',
          meta,
          contentType: headers.get('x-upload-content-type') || 'application/octet-stream',
          total: Number(headers.get('x-upload-content-length') || 0),
          received: 0,
          chunks: [],
        })
        return new Response(null, {
          status: 200,
          headers: { location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${uploadId}` },
        })
      }
      if (uploadType === 'multipart') {
        const parts = parseMultipartRelated(headers.get('content-type'), init.body)
        const meta = JSON.parse(dec(parts[0].bodyBytes))
        const bodyBytes = parts[1].bodyBytes
        if (onCreateFile) await onCreateFile({ meta, bodyBytes, createFileRecord })
        const record = createFileRecord({
          name: meta.name,
          mimeType: meta.mimeType || 'application/octet-stream',
          parents: meta.parents || ['root'],
          bytes: bodyBytes,
          appProperties: meta.appProperties,
        })
        return jsonRes(200, publicFileMeta(record), { etag: record.httpEtag })
      }
    }

    const uploadMatch = /^\/upload\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname)
    if (uploadMatch && method === 'PATCH') {
      const fileId = decodeURIComponent(uploadMatch[1])
      const existing = files.get(fileId)
      if (!existing || existing.trashed) return jsonRes(404, { error: { code: 404, message: 'Not Found' } })
      const ifMatch = headers.get('if-match')
      if (ifMatch && existing.httpEtag !== ifMatch) {
        return jsonRes(412, { error: { code: 412, message: 'Precondition Failed' } })
      }
      const uploadType = url.searchParams.get('uploadType')
      if (uploadType === 'resumable') {
        const meta = JSON.parse(typeof init.body === 'string' ? init.body : dec(init.body))
        const uploadId = nextId('up')
        resumableSessions.set(uploadId, {
          mode: 'update',
          fileId,
          ifMatch,
          meta,
          contentType: headers.get('x-upload-content-type') || existing.mimeType,
          total: Number(headers.get('x-upload-content-length') || 0),
          received: 0,
          chunks: [],
        })
        return new Response(null, {
          status: 200,
          headers: { location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${uploadId}` },
        })
      }
      if (uploadType === 'multipart') {
        const parts = parseMultipartRelated(headers.get('content-type'), init.body)
        const meta = JSON.parse(dec(parts[0].bodyBytes))
        const bodyBytes = parts[1].bodyBytes
        if (onPatchFile) await onPatchFile({ existing, meta, bodyBytes, nextIso: () => nextIso(), bumpRev: () => ++revSeq })
        if (ifMatch && existing.httpEtag !== ifMatch) {
          return jsonRes(412, { error: { code: 412, message: 'Precondition Failed' } })
        }
        existing.bytes = Uint8Array.from(bodyBytes)
        existing.modifiedTime = nextIso()
        existing.headRevisionId = `rev_${++revSeq}`
        existing.version += 1
        existing.httpEtag = `"gd-http-${revSeq}"`
        if (meta.appProperties) {
          existing.appProperties = { ...(existing.appProperties || {}), ...meta.appProperties }
        }
        return jsonRes(200, publicFileMeta(existing), { etag: existing.httpEtag })
      }
    }

    const fileMatch = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname)
    if (fileMatch) {
      const fileId = decodeURIComponent(fileMatch[1])
      const existing = files.get(fileId)
      if (!existing || existing.trashed) return jsonRes(404, { error: { code: 404, message: 'Not Found' } })
      if (method === 'GET') {
        if (url.searchParams.get('alt') === 'media') {
          if (onGetFileMedia) await onGetFileMedia(existing)
          return new Response(Uint8Array.from(existing.bytes), {
            status: 200,
            headers: { 'content-type': existing.mimeType, etag: existing.httpEtag },
          })
        }
        return jsonRes(200, publicFileMeta(existing), { etag: existing.httpEtag })
      }
      if (method === 'DELETE') {
        files.delete(fileId)
        return new Response(null, { status: 204 })
      }
    }

    return jsonRes(404, { error: { code: 404, message: `Unhandled ${method} ${url.pathname}` } })
  }

  return {
    fetchImpl,
    files,
    calls,
    validTokens,
    createFileRecord,
    issueAuthCode({ clientId, clientSecret, redirectUri, codeChallenge }) {
      const code = `code_${nextId('auth')}`
      authCodes.set(code, { clientId, clientSecret, redirectUri, codeChallenge })
      return code
    },
    getFolderByName(name, parentId = 'root') {
      return [...files.values()].find(
        f => !f.trashed && f.mimeType === 'application/vnd.google-apps.folder' && f.name === name && f.parents.includes(parentId),
      ) || null
    },
    setFileModifiedTime(id, iso) {
      const f = files.get(id)
      if (f) f.modifiedTime = iso
    },
  }
}

test('src/cloud-gdrive.js has zero node: imports and strictly uses drive.file scope', () => {
  const src = readFileSync(new URL('../src/cloud-gdrive.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /['"]node:/)
  assert.equal(GDRIVE_SCOPE, 'https://www.googleapis.com/auth/drive.file')
  assert.doesNotMatch(src, /googleapis\.com\/auth\/drive['"`]/)
})

test('createGDriveBackend creates/locates root + 3 fixed folders, deduplicates oldest folder, builds identity, and tests access', async () => {
  const drive = createMockGoogleDriveServer({
    permissionId: 'perm_42',
    emailAddress: 'writer@gmail.com',
  })

  const backend1 = await createGDriveBackend({
    getAccessToken: async () => 'valid-token',
    rootFolderName: 'Xiaoyue Write Flow Sync',
  }, drive.fetchImpl)

  const rootFolder = drive.getFolderByName('Xiaoyue Write Flow Sync', 'root')
  assert.ok(rootFolder)
  assert.ok(drive.getFolderByName('snapshots', rootFolder.id))
  assert.ok(drive.getFolderByName('blobs', rootFolder.id))
  assert.ok(drive.getFolderByName('sync', rootFolder.id))
  assert.equal(backend1.kind, 'gdrive')
  assert.equal(backend1.identity, `gdrive:perm_42:${rootFolder.id}`)

  const testOk = await backend1.test()
  assert.deepEqual(testOk, { ok: true, detail: 'writer@gmail.com' })

  // Re-init reuses exact same folders; even with duplicate folders created concurrently, picks oldest by createdTime,id
  const dupRoot = drive.createFileRecord({
    id: 'gd_zzz_dup_root',
    name: 'Xiaoyue Write Flow Sync',
    mimeType: 'application/vnd.google-apps.folder',
    parents: ['root'],
    createdTime: '2026-12-31T00:00:00.000Z',
  })
  const blobsFolder = drive.getFolderByName('blobs', rootFolder.id)
  drive.createFileRecord({
    id: 'gd_zzz_dup_blobs',
    name: 'blobs',
    mimeType: 'application/vnd.google-apps.folder',
    parents: [rootFolder.id],
    createdTime: '2026-12-31T00:00:01.000Z',
  })

  const backend2 = await createGDriveBackend({
    getAccessToken: async () => 'valid-token',
  }, drive.fetchImpl)
  assert.equal(backend2.identity, `gdrive:perm_42:${rootFolder.id}`)
  assert.notEqual(backend2.identity, `gdrive:perm_42:${dupRoot.id}`)
  await backend2.put('blobs/hello', enc('world'))
  const listed = await backend2.list('blobs/')
  assert.equal(listed.length, 1)
  assert.equal(drive.files.get(listed[0] ? [...drive.files.values()].find(f => f.name === 'hello').parents[0] : '')?.id, blobsFolder.id)
})

test('Google Drive backend supports get/put/list(paginated)/delete, key validation, 401 refresh retry, and error normalization', async () => {
  const drive = createMockGoogleDriveServer({
    validTokens: new Set(['tok-1']),
  })
  let tokenIdx = 0
  const backend = await createGDriveBackend({
    getAccessToken: async ({ forceRefresh } = {}) => {
      if (forceRefresh) {
        drive.validTokens.add('tok-2')
        tokenIdx = 2
        return 'tok-2'
      }
      return tokenIdx === 2 ? 'tok-2' : 'tok-1'
    },
  }, drive.fetchImpl)

  // Invalid keys rejected
  for (const badKey of ['', '../secret', 'blobs/../x', '/blobs/x', 'blobs\\x', 'unknown/a', 'blobs/nested/a', 'blobs/']) {
    await assert.rejects(() => backend.get(badKey))
    await assert.rejects(() => backend.put(badKey, enc('x')))
    await assert.rejects(() => backend.delete(badKey))
  }
  await assert.rejects(() => backend.list('unknown/'))
  await assert.rejects(() => backend.list('../evil'))

  assert.equal(await backend.get('sync/manifest.json'), null)

  // Put & Get & Metadata & Paginated List
  await backend.put('blobs/b_02', enc('two'), { metadata: { kind: 'img' } })
  await backend.put('blobs/b_01', enc('one'))
  await backend.put('blobs/b_03', enc('three'))

  const got = await backend.get('blobs/b_02')
  assert.equal(dec(got.bytes), 'two')
  assert.ok(got.etag)
  assert.deepEqual(got.metadata, { kind: 'img' })

  // Force 401 expiry -> auto-refreshes via getAccessToken({ forceRefresh: true })
  drive.validTokens.delete('tok-1')
  const gotAfterRefresh = await backend.get('blobs/b_01')
  assert.equal(dec(gotAfterRefresh.bytes), 'one')

  // Paginated list (pageSize=1 in mock)
  const pagedDrive = createMockGoogleDriveServer({ pageSizeOverride: 1 })
  const pagedBackend = await createGDriveBackend({ getAccessToken: async () => 'valid-token' }, pagedDrive.fetchImpl)
  await pagedBackend.put('blobs/k3', enc('3'))
  await pagedBackend.put('blobs/k1', enc('1'))
  await pagedBackend.put('blobs/k2', enc('2'))
  const listed = await pagedBackend.list('blobs/')
  assert.deepEqual(listed.map(x => x.key), ['blobs/k1', 'blobs/k2', 'blobs/k3'])

  await pagedBackend.delete('blobs/k2')
  assert.equal(await pagedBackend.get('blobs/k2'), null)
  await pagedBackend.delete('blobs/k2') // idempotent delete

  // Persistent 401 -> CLOUD_AUTH_ERROR
  drive.validTokens.add('tok-3')
  const badAuthBackend = await createGDriveBackend({
    getAccessToken: async () => 'tok-3',
  }, drive.fetchImpl)
  drive.validTokens.clear()
  await assert.rejects(() => badAuthBackend.get('blobs/b_01'), err => err.code === CLOUD_ERROR_CODES.CLOUD_AUTH_ERROR)

  // Body read network error -> CLOUD_NETWORK_ERROR
  const netFailDrive = createMockGoogleDriveServer({
    onGetFileMedia: () => { throw new TypeError('socket hang up') },
  })
  const netBackend = await createGDriveBackend({ getAccessToken: async () => 'valid-token' }, netFailDrive.fetchImpl)
  await netBackend.put('blobs/err', enc('x'))
  await assert.rejects(() => netBackend.get('blobs/err'), err => err.code === CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR)
})

test('Google Drive backend enforces ifNoneMatch duplicate-creation race guard, ifMatch optimistic locking, and 308 Resumable putMultipart', async () => {
  // 1. Concurrent ifNoneMatch duplicate guard
  let injectRace = true
  let syncFolderId = null
  const drive = createMockGoogleDriveServer({
    onCreateFile: async ({ meta, createFileRecord }) => {
      if (injectRace && meta.name === 'manifest.json' && syncFolderId && meta.parents?.includes(syncFolderId)) {
        injectRace = false
        // Concurrent writer won earlier timestamp
        createFileRecord({
          id: 'gd_0000_winner',
          name: 'manifest.json',
          parents: [syncFolderId],
          bytes: enc({ revision: 1, winner: true }),
          appProperties: { syncEtag: 'winner-tag' },
          createdTime: '2020-01-01T00:00:00.000Z',
        })
      }
    },
  })
  const backend = await createGDriveBackend({ getAccessToken: async () => 'valid-token' }, drive.fetchImpl)
  syncFolderId = drive.getFolderByName('sync', drive.getFolderByName('Xiaoyue Write Flow Sync', 'root').id).id

  await assert.rejects(
    () => backend.put('sync/manifest.json', enc({ revision: 1, winner: false }), { ifNoneMatch: '*' }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR && err.status === 412,
  )
  // Canonical winner preserved and losing duplicate deleted
  const manifestMatches = [...drive.files.values()].filter(f => f.name === 'manifest.json' && f.parents.includes(syncFolderId))
  assert.equal(manifestMatches.length, 1)
  assert.equal(manifestMatches[0].id, 'gd_0000_winner')
  assert.equal(JSON.parse(dec((await backend.get('sync/manifest.json')).bytes)).winner, true)

  // Subsequent ifNoneMatch:'*' fails cleanly
  await assert.rejects(
    () => backend.put('sync/manifest.json', enc({ revision: 2 }), { ifNoneMatch: '*' }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR,
  )

  // 2. ifMatch stale etag & missing key & racing overwrite
  const cur = await backend.get('sync/manifest.json')
  await assert.rejects(
    () => backend.put('sync/missing.json', enc({}), { ifMatch: cur.etag }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR,
  )
  await assert.rejects(
    () => backend.put('sync/manifest.json', enc({ revision: 2 }), { ifMatch: 'stale-etag' }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR,
  )
  const updated = await backend.put('sync/manifest.json', enc({ revision: 2 }), { ifMatch: cur.etag })
  assert.notEqual(updated.etag, cur.etag)
  await assert.rejects(
    () => backend.put('sync/manifest.json', enc({ revision: 3 }), { ifMatch: cur.etag }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR,
  )

  // Racing overwrite between GET metadata and PATCH upload -> 412 via If-Match
  let racePatch = true
  const raceDrive = createMockGoogleDriveServer({
    onPatchFile: ({ existing, bumpRev }) => {
      if (racePatch) {
        racePatch = false
        existing.httpEtag = `"gd-http-${bumpRev()}"`
        existing.headRevisionId = `rev_${bumpRev()}`
        existing.version += 1
        existing.appProperties = { syncEtag: 'other-writer' }
      }
    },
  })
  const raceBackend = await createGDriveBackend({ getAccessToken: async () => 'valid-token' }, raceDrive.fetchImpl)
  const r1 = await raceBackend.put('sync/manifest.json', enc({ revision: 1 }), { ifNoneMatch: '*' })
  await assert.rejects(
    () => raceBackend.put('sync/manifest.json', enc({ revision: 2 }), { ifMatch: r1.etag }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR,
  )

  // 3. Resumable Upload (putMultipart) with 308 Resume Incomplete + 256 KiB chunks + onProgress
  const chunkSize = GDRIVE_RESUMABLE_CHUNK_GRANULARITY // 256 KiB
  const totalSize = chunkSize * 2 + 12345
  const bigBytes = new Uint8Array(totalSize)
  for (let i = 0; i < bigBytes.length; i++) bigBytes[i] = i % 251
  const progress = []
  const mpRes = await backend.putMultipart('snapshots/snap1.zip', bigBytes, {
    contentType: 'application/zip',
    partSize: chunkSize,
    onProgress: (sent, total) => progress.push([sent, total]),
  })
  assert.ok(mpRes.etag)
  assert.deepEqual(progress, [
    [chunkSize, totalSize],
    [chunkSize * 2, totalSize],
    [totalSize, totalSize],
  ])
  assert.equal(drive.calls.some(c => c.url.includes('uploadType=resumable')), true)
  const downloaded = await backend.get('snapshots/snap1.zip')
  assert.deepEqual(downloaded.bytes, bigBytes)

  // Multi-chunk unaligned partSize rejected
  await assert.rejects(
    () => backend.putMultipart('snapshots/bad-part.zip', bigBytes, { partSize: 1000 }),
    /262144|256 KiB/,
  )
})

test('Google Drive backend runs end-to-end with cloud-snapshots, 2-device cloud-sync, cloud-secrets, and cloud-gc', async () => {
  const drive = createMockGoogleDriveServer({ emailAddress: 'sync@example.com' })
  const makeBackend = () => createGDriveBackend({ getAccessToken: async () => 'valid-token' }, drive.fetchImpl)

  const devA = memVfs()
  const devB = memVfs()
  const backendA = await makeBackend()
  const backendB = await makeBackend()
  assert.equal(backendA.identity, backendB.identity)

  await devA.mkdir('/workspace/articles/art_1', { recursive: true })
  await devA.writeFile('/workspace/index.json', JSON.stringify({ format: 2, order: ['art_1'], currentId: 'art_1' }))
  await devA.writeFile('/workspace/articles/art_1/article.json', JSON.stringify(createArticle({ id: 'art_1', markdown: '# Drive 同步\n\n第一段。' })))
  await devA.writeFile('/workspace/settings.json', JSON.stringify({ zhuque: { key: 'zq-secret-1' }, brand: { author: '小钥' } }))

  // 1. Snapshots create/list/inspect/restore
  const snap = await createCloudSnapshot({ vfs: devA, backend: backendA, host: 'dsh', deviceId: 'devA', deviceName: 'Mac' })
  const snaps = await listCloudSnapshots(backendB)
  assert.equal(snaps.length, 1)
  const inspected = await inspectCloudSnapshot({ backend: backendB, key: snap.key })
  assert.equal(inspected.fileCount >= 2, true)
  await restoreCloudSnapshot({ vfs: devB, backend: backendB, key: snap.key })
  assert.equal(JSON.parse(await devB.readFile('/workspace/articles/art_1/article.json', 'utf8')).title, 'Drive 同步')

  // 2. Two-device incremental sync + conflict copy
  const syncA = await runCloudSync({ vfs: devA, backend: backendA, host: 'dsh', deviceName: 'DevA' })
  assert.equal(syncA.status, 'synced')
  assert.equal(syncA.revision, 1)

  const syncB1 = await runCloudSync({ vfs: devB, backend: backendB, host: 'dsh', deviceName: 'DevB', firstSyncStrategy: 'pull-overwrite' })
  assert.equal(syncB1.status, 'synced')

  const aObj = JSON.parse(await devA.readFile('/workspace/articles/art_1/article.json', 'utf8'))
  aObj.title = 'A 修改标题'
  aObj.blocks[0].text = 'A 修改正文'
  await devA.writeFile('/workspace/articles/art_1/article.json', JSON.stringify(aObj))
  await runCloudSync({ vfs: devA, backend: backendA, host: 'dsh', deviceName: 'DevA' })

  const bObj = JSON.parse(await devB.readFile('/workspace/articles/art_1/article.json', 'utf8'))
  bObj.title = 'B 修改标题'
  bObj.blocks[0].text = 'B 修改正文'
  await devB.writeFile('/workspace/articles/art_1/article.json', JSON.stringify(bObj))
  const conflictSync = await runCloudSync({ vfs: devB, backend: backendB, host: 'dsh', deviceName: 'DevB' })
  assert.equal(conflictSync.conflictCount, 1)

  // 3. Encrypted secrets sync
  const secA = await syncEncryptedSecrets({ vfs: devA, backend: backendA, passphrase: 'drive-passphrase-88' })
  assert.equal(secA.revision, 1)
  await syncEncryptedSecrets({ vfs: devB, backend: backendB, passphrase: 'drive-passphrase-88' })
  assert.equal(JSON.parse(await devB.readFile('/workspace/settings.json', 'utf8')).zhuque.key, 'zq-secret-1')

  // 4. GC on orphan blob aged > 7 days
  await backendA.put('blobs/0000000000000000000000000000000000000000000000000000000000000000', enc('orphan'))
  const orphanMeta = [...drive.files.values()].find(f => f.name === '0000000000000000000000000000000000000000000000000000000000000000')
  drive.setFileModifiedTime(orphanMeta.id, new Date(Date.now() - 8 * 86400_000).toISOString())
  const gcOut = await runCloudGc({ backend: backendA })
  assert.equal(gcOut.deleted, 1)
})

test('src/cloud-gdrive-oauth.js PKCE, token exchange/refresh, desktop loopback OAuth, and host routes mask tokens & support sync', async t => {
  const drive = createMockGoogleDriveServer({
    emailAddress: 'desktop@example.com',
    expectedClientId: 'desk-client-1',
    expectedClientSecret: 'desk-secret-1',
  })

  // 1. Pure PKCE + URL + exchange + refresh
  const pkce = await createPkcePair()
  assert.ok(pkce.codeVerifier.length >= 43)
  assert.ok(pkce.codeChallenge)
  assert.ok(pkce.state)
  const authUrl = buildGDriveAuthUrl({
    clientId: 'desk-client-1',
    redirectUri: 'http://127.0.0.1:41234/oauth2/callback',
    codeChallenge: pkce.codeChallenge,
    state: pkce.state,
  })
  const parsedAuth = new URL(authUrl)
  assert.equal(parsedAuth.searchParams.get('scope'), GDRIVE_SCOPE)
  assert.equal(parsedAuth.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(parsedAuth.searchParams.get('access_type'), 'offline')

  const code1 = drive.issueAuthCode({
    clientId: 'desk-client-1',
    clientSecret: 'desk-secret-1',
    redirectUri: 'http://127.0.0.1:41234/oauth2/callback',
    codeChallenge: pkce.codeChallenge,
  })
  const tok1 = await exchangeGDriveCode({
    code: code1,
    clientId: 'desk-client-1',
    clientSecret: 'desk-secret-1',
    redirectUri: 'http://127.0.0.1:41234/oauth2/callback',
    codeVerifier: pkce.codeVerifier,
  }, drive.fetchImpl)
  assert.ok(tok1.accessToken)
  assert.ok(tok1.refreshToken)

  const refreshed = await refreshGDriveToken({
    clientId: 'desk-client-1',
    clientSecret: 'desk-secret-1',
    refreshToken: tok1.refreshToken,
  }, drive.fetchImpl)
  assert.ok(refreshed.accessToken)
  assert.notEqual(refreshed.accessToken, tok1.accessToken)

  // 2. Desktop loopback OAuth server + host.js routes
  const root = mkdtempSync(join(tmpdir(), 'ws-gdrive-host-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new Store(root)
  const prepStore = new JsonStore(root, { file: 'prep.json', empty: PREP_EMPTY })
  const insightsStore = new JsonStore(root, { file: 'insights.json', empty: { v: 1 } })
  const deps = {
    ctx: { get: () => null },
    store,
    prepStore,
    insightsStore,
    pipeline: { job: () => null, jobs: new Map() },
    hostLabel: 'dsh',
    fetchImpl: drive.fetchImpl,
  }
  const request = async (path, { method, body } = {}) => {
    const req = {
      url: `/dsh-xiaoyue-write-flow/${path}`,
      method: method ?? (body !== undefined ? 'POST' : 'GET'),
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      async *[Symbol.asyncIterator]() {
        if (body !== undefined) yield Buffer.from(JSON.stringify(body))
      },
    }
    let ended
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v },
      end(v) { ended = JSON.parse(String(v ?? 'null')) },
    }
    await route(deps, req, res)
    return { status: res.statusCode, body: ended }
  }

  const art = createArticle({ id: 'art_gd', markdown: '# Desktop GDrive\n\n测试正文。' })
  await store.update(s => { s.articles.push(art); s.currentId = art.id })
  await updateSettings(root, { brand: { author: '作者' } })

  const started = await request('cloud/gdrive/auth/start', {
    body: { customClientId: 'desk-client-1', customClientSecret: 'desk-secret-1' },
  })
  assert.equal(started.status, 200)
  assert.ok(started.body.authUrl)

  const u = new URL(started.body.authUrl)
  const cbUrl = new URL(u.searchParams.get('redirect_uri'))
  const cbCode = drive.issueAuthCode({
    clientId: 'desk-client-1',
    clientSecret: 'desk-secret-1',
    redirectUri: cbUrl.toString(),
    codeChallenge: u.searchParams.get('code_challenge'),
  })
  cbUrl.searchParams.set('code', cbCode)
  cbUrl.searchParams.set('state', u.searchParams.get('state'))

  const cbRes = await fetch(cbUrl.toString())
  assert.equal(cbRes.status, 200)

  const cfgRes = await request('cloud/config')
  assert.equal(cfgRes.status, 200)
  assert.equal(cfgRes.body.backendKind, 'gdrive')
  assert.equal(cfgRes.body.gdrive.connected, true)
  assert.equal(cfgRes.body.gdrive.accountEmail, 'desktop@example.com')
  assert.equal(cfgRes.body.gdrive.hasCustomClientSecret, true)
  // Sensitive secrets must NEVER leak in GET cloud/config
  assert.equal(cfgRes.body.gdrive.refreshToken, undefined)
  assert.equal(cfgRes.body.gdrive.accessToken, undefined)
  assert.equal(cfgRes.body.gdrive.customClientSecret, undefined)
  assert.equal(JSON.stringify(cfgRes.body).includes('desk-secret-1'), false)

  const diskCfg = JSON.parse(readFileSync(join(root, '.sync-config.json'), 'utf8'))
  assert.ok(diskCfg.gdrive.refreshToken)

  const testRes = await request('cloud/test', { body: {} })
  assert.equal(testRes.status, 200)
  assert.equal(testRes.body.ok, true)

  const syncRes = await request('cloud/sync', { body: {} })
  assert.equal(syncRes.status, 200)
  assert.equal(syncRes.body.status, 'synced')

  const discRes = await request('cloud/gdrive/disconnect', { body: {} })
  assert.equal(discRes.status, 200)
  assert.equal(discRes.body.backendKind, null)
  assert.equal(discRes.body.gdrive.connected, false)
})

test('client/cloud-sync-model.js unlocks Google Drive and skips R2 origin permission prompts for gdrive', async () => {
  const gdOpt = BACKEND_OPTIONS.find(o => o.id === 'gdrive')
  assert.equal(gdOpt.disabled, false)

  const vfs = memVfs()
  const cloudApi = createCloudApi({
    vfs,
    readSettings: async () => ({ r2: {} }),
    host: 'dsh',
    onConnectGDrive: async () => ({
      gdrive: {
        mode: 'official',
        accountEmail: 'u@gmail.com',
        accountSub: 'sub_1',
        rootFolderId: 'rf_1',
      },
    }),
    onDisconnectGDrive: async () => {},
  })

  let permCalled = 0
  let currentConfig = await cloudApi.getConfig()
  let currentForm = formFromConfig(currentConfig)
  const controller = createCloudSyncController({
    cloudApi,
    bridge: { requestHostPermission: () => { permCalled += 1; return Promise.resolve(true) } },
    confirmAction: async () => true,
    setConfig: c => { currentConfig = c },
    setForm: f => { currentForm = f },
  })

  await controller.connectGDrive({ form: { ...currentForm, backendKind: 'gdrive' }, config: currentConfig })
  assert.equal(currentConfig.backendKind, 'gdrive')
  assert.equal(currentConfig.gdrive.connected, true)
  assert.equal(permCalled, 0, 'gdrive 不应触发 R2 域名授权')

  await controller.disconnectGDrive({ config: currentConfig }, { confirmed: true })
  assert.equal(currentConfig.backendKind, null)
})

test('Google Drive backend covers checkCloudUpdates, recoverSyncJournal, post-update syncEtag race, putMultipart CAS, and token refresh in host', async t => {
  // 1. Post-update syncEtag mismatch check (even if HTTP ETag header absent) & putMultipart ifNoneMatch/ifMatch
  let tamperSyncEtag = false
  const raceDrive = createMockGoogleDriveServer({
    onPatchFile: ({ meta }) => {
      if (tamperSyncEtag && meta.appProperties) {
        meta.appProperties.syncEtag = 'hijacked-by-concurrent-writer'
      }
    },
  })
  // Wrap fetchImpl to strip HTTP etag header on GET /drive/v3/files/<id> so post-update syncEtag guard is exercised directly
  const noHttpEtagFetch = async (input, init) => {
    const res = await raceDrive.fetchImpl(input, init)
    const u = new URL(typeof input === 'string' ? input : input.url)
    if (u.pathname.startsWith('/drive/v3/files/') && (init?.method || 'GET').toUpperCase() === 'GET' && !u.searchParams.get('alt')) {
      const text = await res.text()
      return new Response(text, { status: res.status, headers: { 'content-type': 'application/json' } })
    }
    return res
  }
  const raceBackend = await createGDriveBackend({ getAccessToken: async () => 'valid-token' }, noHttpEtagFetch)
  const created = await raceBackend.putMultipart('sync/manifest.json', enc({ revision: 1 }), {
    contentType: 'application/json',
    partSize: GDRIVE_RESUMABLE_CHUNK_GRANULARITY,
    ifNoneMatch: '*',
  })
  await assert.rejects(
    () => raceBackend.putMultipart('sync/manifest.json', enc({ revision: 2 }), {
      contentType: 'application/json',
      partSize: GDRIVE_RESUMABLE_CHUNK_GRANULARITY,
      ifNoneMatch: '*',
    }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR,
  )
  await assert.rejects(
    () => raceBackend.putMultipart('sync/manifest.json', enc({ revision: 2 }), {
      contentType: 'application/json',
      partSize: GDRIVE_RESUMABLE_CHUNK_GRANULARITY,
      ifMatch: 'wrong-etag',
    }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR,
  )
  tamperSyncEtag = true
  await assert.rejects(
    () => raceBackend.put('sync/manifest.json', enc({ revision: 2 }), { ifMatch: created.etag }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR,
  )

  // 2. checkCloudUpdates & recoverSyncJournal over createGDriveBackend
  const drive = createMockGoogleDriveServer({ emailAddress: 'recover@example.com' })
  const devA = memVfs()
  const devB = memVfs()
  const backendA = await createGDriveBackend({ getAccessToken: async () => 'valid-token' }, drive.fetchImpl)
  const backendB = await createGDriveBackend({ getAccessToken: async () => 'valid-token' }, drive.fetchImpl)

  await devA.mkdir('/workspace/articles/art_rec', { recursive: true })
  await devA.writeFile('/workspace/index.json', JSON.stringify({ format: 2, order: ['art_rec'], currentId: 'art_rec' }))
  await devA.writeFile('/workspace/articles/art_rec/article.json', JSON.stringify(createArticle({ id: 'art_rec', markdown: '# 崩溃恢复\n\n第 1 版。' })))
  await runCloudSync({ vfs: devA, backend: backendA, host: 'dsh', deviceName: 'DevA' })

  const checkB = await checkCloudUpdates({ vfs: devB, backend: backendB })
  assert.equal(checkB.hasUpdate, true)
  assert.equal(checkB.remoteRevision, 1)

  const targetManifest = JSON.parse(dec((await backendB.get('sync/manifest.json')).bytes))
  await devB.writeFile('/workspace/.sync-journal.json', JSON.stringify({
    backendIdentity: backendB.identity,
    remoteCommit: false,
    targetRevision: targetManifest.revision,
    targetManifestHash: await canonicalManifestHash(targetManifest),
    targetManifest,
    preApplyLocalHashes: {},
    stage: 'applying_local',
  }))
  const recovered = await recoverSyncJournal({ vfs: devB, backend: backendB, host: 'dsh', deviceName: 'DevB' })
  assert.equal(recovered.recovered, true)
  assert.equal(JSON.parse(await devB.readFile('/workspace/articles/art_rec/article.json', 'utf8')).title, '崩溃恢复')

  // 3. Desktop OAuth state mismatch
  const oauthDrive = createMockGoogleDriveServer({
    expectedClientId: 'desk-client-2',
    expectedClientSecret: 'desk-secret-2',
    emailAddress: 'refresh@example.com',
  })
  const session = await startDesktopGDriveOAuth({
    clientId: 'desk-client-2',
    clientSecret: 'desk-secret-2',
    redirectTimeoutMs: 5000,
    fetchImpl: oauthDrive.fetchImpl,
  })
  t.after(() => session.close())
  const cbUrl = new URL(session.redirectUri)
  cbUrl.searchParams.set('code', 'fake-code')
  cbUrl.searchParams.set('state', 'wrong-state')
  const badCb = await fetch(cbUrl.toString())
  assert.equal(badCb.status, 400)
  const completed = await session.waitForCompletion
  assert.equal(completed.ok, false)
})

test('Fix Round 1 (1 & 2): real node:http + real globalThis.fetch handles 308 Resume Incomplete, partial Range, Location update, and rejects missing Range', async t => {
  const drive = createMockGoogleDriveServer({ emailAddress: 'http308@example.com' })
  let omitRangeOn308 = false
  let usePartialRangeOnce = true
  const seenPutRanges = []
  let uploadedBytes = null
  const totalExpected = GDRIVE_RESUMABLE_CHUNK_GRANULARITY * 2 + 5000
  const payload = new Uint8Array(totalExpected)
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 7) % 251

  let serverPort = 0
  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const bodyBuf = Buffer.concat(chunks)
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${serverPort}`)

    if (reqUrl.pathname === '/upload/drive/v3/files' && req.method === 'POST' && reqUrl.searchParams.get('uploadType') === 'resumable') {
      uploadedBytes = Buffer.alloc(totalExpected)
      res.writeHead(200, {
        location: `http://127.0.0.1:${serverPort}/resumable-session/s1`,
      })
      res.end()
      return
    }

    if (reqUrl.pathname.startsWith('/resumable-session/') && req.method === 'PUT') {
      const cr = String(req.headers['content-range'] || '')
      seenPutRanges.push({ path: reqUrl.pathname, contentRange: cr })
      const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(cr)
      const start = Number(m[1])
      const end = Number(m[2])
      const total = Number(m[3])

      if (omitRangeOn308) {
        res.writeHead(308)
        res.end()
        return
      }

      if (usePartialRangeOnce && start === 0) {
        usePartialRangeOnce = false
        const partialEnd = 131071 // Server persisted only first 128 KiB of the 256 KiB chunk
        bodyBuf.copy(uploadedBytes, start, 0, partialEnd + 1)
        res.writeHead(308, {
          range: `bytes=0-${partialEnd}`,
          location: `http://127.0.0.1:${serverPort}/resumable-session/s2`,
        })
        res.end()
        return
      }

      bodyBuf.copy(uploadedBytes, start, 0, end - start + 1)
      if (end + 1 < total) {
        res.writeHead(308, { range: `bytes=0-${end}` })
        res.end()
        return
      }

      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({
        id: 'gd_real_308_file',
        name: 'real308.zip',
        size: String(total),
        createdTime: new Date().toISOString(),
        modifiedTime: new Date().toISOString(),
        headRevisionId: 'rev_real_1',
        version: '1',
        appProperties: { syncEtag: 'real-308-etag' },
      }))
      return
    }

    // Forward metadata / folder setup calls to mock Drive fetchImpl and pipe real HTTP response back
    const upstreamUrl = `https://www.googleapis.com${reqUrl.pathname}${reqUrl.search}`
    const upstreamRes = await drive.fetchImpl(upstreamUrl, {
      method: req.method,
      headers: req.headers,
      ...(req.method !== 'GET' && req.method !== 'HEAD' ? { body: bodyBuf } : {}),
    })
    const outBuf = Buffer.from(await upstreamRes.arrayBuffer())
    const outHeaders = {}
    upstreamRes.headers.forEach((v, k) => { outHeaders[k] = v })
    res.writeHead(upstreamRes.status, outHeaders)
    res.end(outBuf)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  serverPort = server.address().port
  t.after(() => new Promise(r => server.close(r)))

  // Use REAL globalThis.fetch (Node undici) against the real node:http server!
  const wireFetch = (input, init) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const rewritten = raw.replace('https://www.googleapis.com', `http://127.0.0.1:${serverPort}`)
    return globalThis.fetch(rewritten, init)
  }

  const backend = await createGDriveBackend({ getAccessToken: async () => 'valid-token' }, wireFetch)
  const progress = []
  const putRes = await backend.putMultipart('snapshots/real308.zip', payload, {
    contentType: 'application/zip',
    partSize: GDRIVE_RESUMABLE_CHUNK_GRANULARITY,
    onProgress: (sent, total) => progress.push([sent, total]),
  })
  assert.ok(putRes.etag)
  assert.deepEqual(Buffer.from(uploadedBytes), Buffer.from(payload))
  assert.deepEqual(seenPutRanges, [
    { path: '/resumable-session/s1', contentRange: `bytes 0-262143/${totalExpected}` },
    { path: '/resumable-session/s2', contentRange: `bytes 131072-393215/${totalExpected}` },
    { path: '/resumable-session/s2', contentRange: `bytes 393216-${totalExpected - 1}/${totalExpected}` },
  ])
  assert.deepEqual(progress, [
    [131072, totalExpected],
    [393216, totalExpected],
    [totalExpected, totalExpected],
  ])

  // Missing Range header on 308 throws CLOUD_NETWORK_ERROR instead of advancing blindly
  omitRangeOn308 = true
  await assert.rejects(
    () => backend.putMultipart('snapshots/real308-missing-range.zip', payload, {
      contentType: 'application/zip',
      partSize: GDRIVE_RESUMABLE_CHUNK_GRANULARITY,
    }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR && /Range/.test(err.message),
  )
})

test('Fix Round 1 (3): post-update GET verification catches concurrent overwrite even if PATCH returned stale syncEtag or ignored If-Match', async () => {
  const drive = createMockGoogleDriveServer({ emailAddress: 'postget@example.com' })
  let tamperNextGet = false
  let getMetaCount = 0
  const wrappedFetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input.url)
    const method = (init?.method || 'GET').toUpperCase()
    const res = await drive.fetchImpl(input, init)
    if (u.pathname.startsWith('/drive/v3/files/') && method === 'GET' && !u.searchParams.get('alt')) {
      getMetaCount += 1
      if (tamperNextGet) {
        tamperNextGet = false
        const body = await res.json()
        body.appProperties = { syncEtag: 'overwritten-right-after-patch' }
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
      }
    }
    return res
  }
  const backend = await createGDriveBackend({ getAccessToken: async () => 'valid-token' }, wrappedFetch)
  const r1 = await backend.put('sync/manifest.json', enc({ revision: 1 }), { ifNoneMatch: '*' })

  // Next update passes pre-check GET, executes PATCH, then post-update GET sees overwritten syncEtag -> throws 412!
  const originalImpl = wrappedFetch
  let armed = true
  const twoPhaseFetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input.url)
    const method = (init?.method || 'GET').toUpperCase()
    if (armed && u.pathname.startsWith('/upload/drive/v3/files/') && method === 'PATCH') {
      armed = false
      tamperNextGet = true
    }
    return originalImpl(input, init)
  }
  const backend2 = await createGDriveBackend({ getAccessToken: async () => 'valid-token' }, twoPhaseFetch)
  getMetaCount = 0
  await assert.rejects(
    () => backend2.put('sync/manifest.json', enc({ revision: 2 }), { ifMatch: r1.etag }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_CONFLICT_ERROR && err.status === 412,
  )
  assert.ok(getMetaCount >= 2, 'must perform both pre-check GET and post-update GET')
})

test('Fix Round 1 (4 & 6): desktop OAuth callback error stops polling immediately and cross-account re-auth never carries over old refreshToken', async t => {
  const drive = createMockGoogleDriveServer({
    permissionId: 'perm_acct_a',
    emailAddress: 'a@example.com',
    expectedClientId: 'desk-client-fix',
    expectedClientSecret: 'desk-secret-fix',
  })
  const root = mkdtempSync(join(tmpdir(), 'ws-gdrive-fix-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new Store(root)
  const prepStore = new JsonStore(root, { file: 'prep.json', empty: PREP_EMPTY })
  const insightsStore = new JsonStore(root, { file: 'insights.json', empty: { v: 1 } })
  let currentSub = 'perm_acct_a'
  let currentEmail = 'a@example.com'
  let omitRefreshOnce = false

  const customFetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input.url)
    const res = await drive.fetchImpl(input, init)
    if (u.pathname === '/drive/v3/about') {
      const data = await res.json()
      data.user.permissionId = currentSub
      data.user.emailAddress = currentEmail
      return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (u.origin === 'https://oauth2.googleapis.com' && u.pathname === '/token' && omitRefreshOnce) {
      omitRefreshOnce = false
      const data = await res.json()
      delete data.refresh_token
      return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return res
  }

  const deps = {
    ctx: { get: () => null },
    store,
    prepStore,
    insightsStore,
    pipeline: { job: () => null, jobs: new Map() },
    hostLabel: 'dsh',
    fetchImpl: customFetch,
  }
  const request = async (path, { method, body } = {}) => {
    const req = {
      url: `/dsh-xiaoyue-write-flow/${path}`,
      method: method ?? (body !== undefined ? 'POST' : 'GET'),
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      async *[Symbol.asyncIterator]() {
        if (body !== undefined) yield Buffer.from(JSON.stringify(body))
      },
    }
    let ended
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v },
      end(v) { ended = JSON.parse(String(v ?? 'null')) },
    }
    await route(deps, req, res)
    return { status: res.statusCode, body: ended }
  }

  // 1. Callback error surfaces immediately via gdriveAuthStatus and stops controller polling
  const toasts = []
  let syncErr = ''
  let authState = { waiting: false }
  const desktopApi = {
    getConfig: async () => (await request('cloud/config')).body,
    startGDriveAuth: async payload => (await request('cloud/gdrive/auth/start', { body: payload })).body,
  }
  const ctrl = createCloudSyncController({
    cloudApi: desktopApi,
    toast: (msg, err) => toasts.push({ msg, err: Boolean(err) }),
    setSyncError: msg => { syncErr = msg },
    setGDriveAuthState: s => { authState = s },
  })

  const startedErr = await ctrl.connectGDrive({
    form: { gdriveCustomClientId: 'desk-client-fix', gdriveCustomClientSecret: 'desk-secret-fix' },
    config: {},
  })
  assert.ok(startedErr.authUrl)
  assert.equal(authState.waiting, true)

  const errCb = new URL(new URL(startedErr.authUrl).searchParams.get('redirect_uri'))
  errCb.searchParams.set('error', 'access_denied')
  const cbFailRes = await fetch(errCb.toString())
  assert.equal(cbFailRes.status, 400)

  const cfgDuringErr = await desktopApi.getConfig()
  assert.equal(cfgDuringErr.gdriveAuthStatus.state, 'error')
  assert.match(cfgDuringErr.gdriveAuthStatus.error, /access_denied/)

  // Wait up to 2.5s for the 1.5s polling loop to observe state==='error' and stop immediately
  const deadline = Date.now() + 2500
  while (authState !== null && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 100))
  }
  assert.equal(authState, null, 'polling must stop immediately on gdriveAuthStatus error')
  assert.match(syncErr, /access_denied/)
  assert.equal(toasts.some(x => x.err && /access_denied/.test(x.msg)), true)

  // 2. Connect Account A -> receives refresh_A
  const s1 = await request('cloud/gdrive/auth/start', {
    body: { customClientId: 'desk-client-fix', customClientSecret: 'desk-secret-fix' },
  })
  const u1 = new URL(s1.body.authUrl)
  const cb1 = new URL(u1.searchParams.get('redirect_uri'))
  cb1.searchParams.set('code', drive.issueAuthCode({
    clientId: 'desk-client-fix',
    clientSecret: 'desk-secret-fix',
    redirectUri: cb1.toString(),
    codeChallenge: u1.searchParams.get('code_challenge'),
  }))
  cb1.searchParams.set('state', u1.searchParams.get('state'))
  assert.equal((await fetch(cb1.toString())).status, 200)
  const diskA = JSON.parse(readFileSync(join(root, '.sync-config.json'), 'utf8'))
  assert.equal(diskA.gdrive.accountSub, 'perm_acct_a')
  assert.ok(diskA.gdrive.refreshToken)

  // 3. Re-auth as Account B without refresh_token in token response -> must NOT carry over Account A's refreshToken!
  currentSub = 'perm_acct_b'
  currentEmail = 'b@example.com'
  omitRefreshOnce = true
  const s2 = await request('cloud/gdrive/auth/start', {
    body: { customClientId: 'desk-client-fix', customClientSecret: 'desk-secret-fix' },
  })
  const u2 = new URL(s2.body.authUrl)
  const cb2 = new URL(u2.searchParams.get('redirect_uri'))
  cb2.searchParams.set('code', drive.issueAuthCode({
    clientId: 'desk-client-fix',
    clientSecret: 'desk-secret-fix',
    redirectUri: cb2.toString(),
    codeChallenge: u2.searchParams.get('code_challenge'),
  }))
  cb2.searchParams.set('state', u2.searchParams.get('state'))
  assert.equal((await fetch(cb2.toString())).status, 200)
  const diskB = JSON.parse(readFileSync(join(root, '.sync-config.json'), 'utf8'))
  assert.equal(diskB.gdrive.accountSub, 'perm_acct_b')
  assert.equal(diskB.gdrive.refreshToken, '')
})

test('atomic .sync-config.json has zero ENOENT gap under concurrent write and token refresh', async t => {
  const root = mkdtempSync(join(tmpdir(), 'ws-sync-cfg-race-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const diskVfs = createDiskVfs(root)
  const raceDrive = createMockGoogleDriveServer({
    expectedClientId: 'test-client-id',
    expectedClientSecret: '',
  })
  await writeSyncConfig(diskVfs, {
    backendKind: 'gdrive',
    encryptSecrets: false,
    gdrive: {
      mode: 'custom',
      customClientId: 'test-client-id',
      accountSub: 'sub_race',
      accountEmail: 'race@example.com',
      rootFolderId: 'rf_race',
      refreshToken: 'refresh-tok-1',
      accessToken: 'expired-tok',
      accessTokenExpiresAt: 1,
    },
  })

  let stopReading = false
  let readCount = 0
  const readerPromise = (async () => {
    while (!stopReading) {
      const cfg = await readSyncConfig(diskVfs)
      assert.ok(cfg && cfg.backendKind === 'gdrive', 'readSyncConfig must NEVER observe ENOENT gap or null during atomic replace')
      readCount += 1
    }
  })()

  try {
    await Promise.all([
      ensureDesktopGDriveAccessToken(root, { forceRefresh: true, fetchImpl: raceDrive.fetchImpl }),
      writeSyncConfig(diskVfs, {
        backendKind: 'gdrive',
        encryptSecrets: true,
        gdrive: {
          mode: 'custom',
          customClientId: 'test-client-id',
          accountSub: 'sub_race',
          accountEmail: 'race@example.com',
          rootFolderId: 'rf_race',
          refreshToken: 'refresh-tok-1',
          accessToken: 'expired-tok',
          accessTokenExpiresAt: 1,
        },
      }),
      ensureDesktopGDriveAccessToken(root, { forceRefresh: true, fetchImpl: raceDrive.fetchImpl }),
    ])
  } finally {
    stopReading = true
    await readerPromise.catch(() => {})
  }
  await readerPromise
  assert.ok(readCount > 0)
  const finalDiskCfg = await readSyncConfig(diskVfs)
  assert.equal(finalDiskCfg.backendKind, 'gdrive')
})

test('createGDriveBackend putMultipart over real HTTP 308 server, opaqueredirect/status 0 guard, and sync-config lock prevents token/saveConfig race', async t => {
  // 1. createGDriveBackend putMultipart over real HTTP 308 server
  const drive = createMockGoogleDriveServer({ emailAddress: 'gdrive308@example.com' })
  const totalBytes = GDRIVE_RESUMABLE_CHUNK_GRANULARITY + 123
  const uploadPayload = new Uint8Array(totalBytes)
  for (let i = 0; i < uploadPayload.length; i++) uploadPayload[i] = (i * 11) % 253
  let receivedBuf = Buffer.alloc(totalBytes)
  let serverPort = 0
  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const bodyBuf = Buffer.concat(chunks)
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${serverPort}`)
    if (reqUrl.pathname === '/upload/drive/v3/files' && req.method === 'POST' && reqUrl.searchParams.get('uploadType') === 'resumable') {
      res.writeHead(200, { location: `http://127.0.0.1:${serverPort}/resumable/s1` })
      res.end()
      return
    }
    if (reqUrl.pathname === '/resumable/s1' && req.method === 'PUT') {
      const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(req.headers['content-range'] || ''))
      const start = Number(m[1])
      const end = Number(m[2])
      const total = Number(m[3])
      bodyBuf.copy(receivedBuf, start, 0, end - start + 1)
      if (end + 1 < total) {
        res.writeHead(308, { range: `bytes=0-${end}` })
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({
        id: 'gd_gdrive_308',
        name: 'gdrive308.zip',
        size: String(total),
        headRevisionId: 'rev1',
        version: '1',
        appProperties: { syncEtag: 'gdrive-308-etag' },
      }))
      return
    }
    const upstreamRes = await drive.fetchImpl(`https://www.googleapis.com${reqUrl.pathname}${reqUrl.search}`, {
      method: req.method,
      headers: req.headers,
      ...(req.method !== 'GET' && req.method !== 'HEAD' ? { body: bodyBuf } : {}),
    })
    const outBuf = Buffer.from(await upstreamRes.arrayBuffer())
    const outHeaders = {}
    upstreamRes.headers.forEach((v, k) => { outHeaders[k] = v })
    res.writeHead(upstreamRes.status, outHeaders)
    res.end(outBuf)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  serverPort = server.address().port
  t.after(() => new Promise(r => server.close(r)))

  const backendHttp = await createGDriveBackend({ getAccessToken: async () => 'valid-token' }, (input, init) => {
    const raw = typeof input === 'string' ? input : input.url
    return globalThis.fetch(raw.replace('https://www.googleapis.com', `http://127.0.0.1:${serverPort}`), init)
  })
  const mpRes = await backendHttp.putMultipart('snapshots/gdrive308.zip', uploadPayload, {
    partSize: GDRIVE_RESUMABLE_CHUNK_GRANULARITY,
  })
  assert.ok(mpRes.etag)
  assert.deepEqual(receivedBuf, Buffer.from(uploadPayload))

  // 1c. opaqueredirect / status 0 on PUT chunk throws clear CLOUD_NETWORK_ERROR (502)
  const opaqueFetch = async (input, init) => {
    const raw = typeof input === 'string' ? input : input.url
    if (init?.method === 'PUT' && raw.includes('upload_id=')) {
      return { type: 'opaqueredirect', status: 0, ok: false, headers: new Headers(), body: { cancel: async () => {} } }
    }
    return drive.fetchImpl(input, init)
  }
  const backendOpaque = await createGDriveBackend({ getAccessToken: async () => 'valid-token' }, opaqueFetch)
  await assert.rejects(
    () => backendOpaque.putMultipart('snapshots/opaque.zip', uploadPayload, {
      partSize: GDRIVE_RESUMABLE_CHUNK_GRANULARITY,
    }),
    err => err.code === CLOUD_ERROR_CODES.CLOUD_NETWORK_ERROR && err.status === 502 && /opaqueredirect|重定向/.test(err.message),
  )

  // 2. Desktop saveConfig + ensureDesktopGDriveAccessToken coordinate under shared sync-config lock
  const diskRoot = mkdtempSync(join(tmpdir(), 'ws-sync-cfg-lock-'))
  t.after(() => rmSync(diskRoot, { recursive: true, force: true }))
  const diskVfs = createDiskVfs(diskRoot)
  await writeSyncConfig(diskVfs, {
    backendKind: 'gdrive',
    encryptSecrets: false,
    gdrive: {
      mode: 'custom',
      customClientId: 'test-client-id',
      accountSub: 'sub_lock_race',
      accountEmail: 'race@example.com',
      rootFolderId: 'rf_lock',
      rootFolderName: 'InitialFolder',
      refreshToken: 'rt-base',
      accessToken: 'at-expired',
      accessTokenExpiresAt: 1,
    },
  })
  let releaseTokenEndpoint
  let tokenEndpointEntered
  const tokenEnteredPromise = new Promise(r => { tokenEndpointEntered = r })
  const slowDrive = createMockGoogleDriveServer({ expectedClientId: 'test-client-id', expectedClientSecret: '' })
  const slowTokenFetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input.url)
    if (u.origin === 'https://oauth2.googleapis.com' && u.pathname === '/token') {
      tokenEndpointEntered()
      await new Promise(r => { releaseTokenEndpoint = r })
      return new Response(JSON.stringify({
        access_token: 'at-fresh-from-lock',
        refresh_token: 'rt-rotated-under-lock',
        expires_in: 3600,
        scope: GDRIVE_SCOPE,
        token_type: 'Bearer',
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return slowDrive.fetchImpl(input, init)
  }
  const cloudApi = createCloudApi({ vfs: diskVfs, readSettings: async () => ({}), host: 'dsh' })
  const refreshPromise = ensureDesktopGDriveAccessToken(diskRoot, { forceRefresh: true, fetchImpl: slowTokenFetch })
  await tokenEnteredPromise
  const savePromise = cloudApi.saveConfig({
    backendKind: 'gdrive',
    encryptSecrets: true,
    gdrive: { rootFolderName: 'UpdatedFolder' },
  })
  await new Promise(r => setTimeout(r, 25))
  releaseTokenEndpoint()
  const [freshTok, savedPublic] = await Promise.all([refreshPromise, savePromise])
  assert.equal(freshTok, 'at-fresh-from-lock')
  assert.equal(savedPublic.encryptSecrets, true)
  assert.equal(savedPublic.gdrive.rootFolderName, 'UpdatedFolder')
  const finalLockedCfg = await readSyncConfig(diskVfs)
  assert.equal(finalLockedCfg.encryptSecrets, true)
  assert.equal(finalLockedCfg.gdrive.rootFolderName, 'UpdatedFolder')
  assert.equal(finalLockedCfg.gdrive.accessToken, 'at-fresh-from-lock')
  assert.equal(finalLockedCfg.gdrive.refreshToken, 'rt-rotated-under-lock')
})

test('renameWithRetry: retries transient Windows EPERM/EACCES/EBUSY and fails fast on non-retryable errors', async () => {
  const { renameWithRetry } = await import('../src/fs-json.js')
  let attempts = 0
  await renameWithRetry('a.tmp', 'a.json', {
    retry: true,
    renameImpl: async () => {
      attempts += 1
      if (attempts === 1) throw Object.assign(new Error('eperm'), { code: 'EPERM' })
      if (attempts === 2) throw Object.assign(new Error('ebusy'), { code: 'EBUSY' })
    },
  })
  assert.equal(attempts, 3)

  let enoentAttempts = 0
  await assert.rejects(
    renameWithRetry('missing.tmp', 'a.json', {
      retry: true,
      renameImpl: async () => {
        enoentAttempts += 1
        throw Object.assign(new Error('missing'), { code: 'ENOENT' })
      },
    }),
    { code: 'ENOENT' },
  )
  assert.equal(enoentAttempts, 1)
})



import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { BACKUP_LIMITS } from '../src/backup.js'
import {
  MANIFEST_FORMAT,
  MANIFEST_SCHEMA_VERSION,
  canonicalManifestHash,
  validateRemoteManifest,
} from '../src/cloud-manifest.js'
import { planThreeWayMerge } from '../src/cloud-merge.js'

const hexSha = text => createHash('sha256').update(typeof text === 'string' ? text : Buffer.from(text)).digest('hex')
const jsonMeta = obj => {
  const str = JSON.stringify(obj)
  return { sha256: hexSha(str), size: Buffer.byteLength(str) }
}

const VALID_SHA = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const SHA_C = 'c'.repeat(64)
const SHA_D = 'd'.repeat(64)

function baseValidManifest(overrides = {}) {
  return {
    format: MANIFEST_FORMAT,
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    revision: 1,
    updatedAt: '2026-12-11T10:00:00.000Z',
    updatedBy: { deviceId: 'dev_1', deviceName: 'Mac', host: 'dsh' },
    files: {
      'index.json': { sha256: VALID_SHA, size: 128 },
    },
    tombstones: {},
    ...overrides,
  }
}

test('src/cloud-manifest.js and src/cloud-merge.js have zero node: imports', () => {
  for (const rel of ['../src/cloud-manifest.js', '../src/cloud-merge.js']) {
    const code = readFileSync(new URL(rel, import.meta.url), 'utf8')
    assert.equal(/['"]node:/.test(code), false, `${rel} must not import node: modules`)
  }
})

test('validateRemoteManifest rejects unsafe paths, blacklisted files, invalid hashes, and quota violations', () => {
  assert.doesNotThrow(() => validateRemoteManifest(baseValidManifest({
    files: {
      'index.json': { sha256: VALID_SHA, size: 10 },
      'settings.json': { sha256: SHA_B, size: 20 },
      'articles/a1/article.json': { sha256: SHA_C, size: 30 },
    },
  })))

  // Structural errors
  for (const badManifest of [
    null,
    [],
    baseValidManifest({ format: 'wrong' }),
    baseValidManifest({ schemaVersion: 2 }),
    baseValidManifest({ revision: 0 }),
    baseValidManifest({ revision: -1 }),
    baseValidManifest({ revision: 1.5 }),
    baseValidManifest({ files: null }),
    baseValidManifest({ tombstones: 'bad' }),
  ]) {
    assert.throws(() => validateRemoteManifest(badManifest), err => err.status === 400)
  }

  // Traversal & malformed paths in files AND tombstones
  const badPaths = [
    '../evil.json',
    'articles/../evil.json',
    '/abs/path',
    'a\\b.json',
    'a//b.json',
    './a.json',
    'a/./b.json',
    'articles/a1/',
    'bad\x00file.json',
    'bad\nfile.json',
  ]
  for (const p of badPaths) {
    assert.throws(
      () => validateRemoteManifest(baseValidManifest({ files: { [p]: { sha256: VALID_SHA, size: 10 } } })),
      err => err.status === 400,
      `expected rejection for file path ${JSON.stringify(p)}`,
    )
    assert.throws(
      () => validateRemoteManifest(baseValidManifest({ tombstones: { [p]: { deletedAt: '2026-12-11T00:00:00Z', revision: 1 } } })),
      err => err.status === 400,
      `expected rejection for tombstone path ${JSON.stringify(p)}`,
    )
  }

  // Blacklisted host-local, sidecar, and SECRET_FILES paths
  const blocked = [
    '.sync-config.json',
    '.sync-state.json',
    '.sync-journal.json',
    '.sync-base/prep.json',
    '.sync-staging/blobs/abc',
    '.sync-journal.json.bak',
    '.jobs/active.json',
    '.restore-staging/index.json',
    '.DS_Store',
    'articles/a1/.DS_Store',
    'prep.json.bak',
    'prep.json.tmp',
    'index.json.lock',
    'index.json.corrupt-123',
    'chatgpt-sub-auth.json',
  ]
  for (const p of blocked) {
    assert.throws(
      () => validateRemoteManifest(baseValidManifest({ files: { [p]: { sha256: VALID_SHA, size: 10 } } })),
      err => err.status === 400,
      `expected blacklist rejection for ${p}`,
    )
    assert.throws(
      () => validateRemoteManifest(baseValidManifest({ tombstones: { [p]: { deletedAt: '2026-12-11T00:00:00Z', revision: 1 } } })),
      err => err.status === 400,
      `expected tombstone blacklist rejection for ${p}`,
    )
  }

  // Invalid sha256
  for (const badSha of ['', 'A'.repeat(64), 'a'.repeat(63), 'g'.repeat(64), 123]) {
    assert.throws(
      () => validateRemoteManifest(baseValidManifest({ files: { 'index.json': { sha256: badSha, size: 10 } } })),
      err => err.status === 400,
    )
  }
  // File size > 64 MB and invalid sizes
  assert.throws(
    () => validateRemoteManifest(baseValidManifest({
      files: { 'images/big.png': { sha256: VALID_SHA, size: BACKUP_LIMITS.maxFileBytes + 1 } },
    })),
    err => err.status === 400,
  )
  assert.throws(
    () => validateRemoteManifest(baseValidManifest({
      files: { 'images/neg.png': { sha256: VALID_SHA, size: -1 } },
    })),
    err => err.status === 400,
  )

  // Total bytes > maxTotalBytes
  const perFile = BACKUP_LIMITS.maxFileBytes
  const count = Math.floor(BACKUP_LIMITS.maxTotalBytes / perFile) + 1
  const manyFiles = {}
  for (let i = 0; i < count; i++) {
    manyFiles[`images/f_${i}.png`] = { sha256: VALID_SHA, size: perFile }
  }
  assert.throws(
    () => validateRemoteManifest(baseValidManifest({ files: manyFiles })),
    err => err.status === 400,
  )

  // Entry count > maxEntries
  const overEntries = {}
  for (let i = 0; i <= BACKUP_LIMITS.maxEntries; i++) {
    overEntries[`notes/n_${i}.txt`] = { sha256: VALID_SHA, size: 1 }
  }
  assert.throws(
    () => validateRemoteManifest(baseValidManifest({ files: overEntries })),
    err => err.status === 400,
  )
})

test('canonicalManifestHash is order-independent and round-trip stable', async () => {
  const m1 = {
    format: MANIFEST_FORMAT,
    schemaVersion: 1,
    revision: 5,
    updatedBy: { host: 'dsh', deviceName: 'Book', deviceId: 'dev_a' },
    files: {
      'z.json': { size: 20, sha256: SHA_B },
      'a.json': { sha256: VALID_SHA, size: 10 },
    },
    tombstones: {},
    providers: undefined,
  }
  const m2 = {
    tombstones: {},
    files: {
      'a.json': { size: 10, sha256: VALID_SHA },
      'z.json': { sha256: SHA_B, size: 20 },
    },
    updatedBy: { deviceId: 'dev_a', deviceName: 'Book', host: 'dsh' },
    revision: 5,
    schemaVersion: 1,
    format: MANIFEST_FORMAT,
  }
  const h1 = await canonicalManifestHash(m1)
  const h2 = await canonicalManifestHash(m2)
  const h3 = await canonicalManifestHash(JSON.parse(JSON.stringify(m1)))
  assert.match(h1, /^[0-9a-f]{64}$/)
  assert.equal(h1, h2)
  assert.equal(h1, h3)

  const hModified = await canonicalManifestHash({ ...m2, revision: 6 })
  assert.notEqual(h1, hModified)
})

test('auto-merges disjoint field changes via readBaseJson across prep.json, images/index.json, and insights.json without conflicts', async () => {
  const u1 = '11111111-1111-4111-8111-111111111111'
  const basePrep = {
    v: 1,
    bags: [{
      id: 'bag_1',
      title: 'A',
      type: 'topic',
      targetDate: null,
      brief: { partner: 'Orig', sellingPoints: 'x', mustInclude: ['m1'], taboo: [], rawText: '' },
      updatedAt: '2026-12-11T08:00:00.000Z',
    }],
    notes: [{ id: 'note_1', text: 'n1', pinned: false, included: true, bagId: 'bag_1', updatedAt: '2026-12-11T08:00:00.000Z' }],
  }
  const localPrep = {
    v: 1,
    bags: [{
      id: 'bag_1',
      title: 'B',
      type: 'topic',
      targetDate: null,
      brief: { partner: 'Orig', sellingPoints: 'x', mustInclude: ['m1'], taboo: [], rawText: '' },
      updatedAt: '2026-12-11T09:00:00.000Z',
    }],
    notes: [{ id: 'note_1', text: 'n1-local', pinned: false, included: true, bagId: 'bag_1', updatedAt: '2026-12-11T09:00:00.000Z' }],
  }
  const remotePrep = {
    v: 1,
    bags: [{
      id: 'bag_1',
      title: 'A',
      type: 'sponsored',
      targetDate: null,
      brief: { partner: 'Orig', sellingPoints: 'y', mustInclude: ['m1'], taboo: [], rawText: '' },
      updatedAt: '2026-12-11T09:05:00.000Z',
    }],
    notes: [{ id: 'note_1', text: 'n1', pinned: true, included: true, bagId: 'bag_1', updatedAt: '2026-12-11T09:05:00.000Z' }],
  }

  const baseImgIdx = {
    v: 1,
    assets: [{
      id: u1, format: 'png', width: 100, height: 100, bytes: 10, origin: 'generate',
      title: 'Title A', prompt: 'x', provider: 'p', model: 'm', parentRef: null,
      chainKey: `asset:${u1}`, annotations: null, baseAssetId: null,
      bindings: [{ target: 'cover', articleId: 'a1' }, { target: 'inline', articleId: 'a2' }],
      createdAt: '2026-12-11T08:00:00.000Z',
    }],
  }
  const localImgIdx = {
    v: 1,
    assets: [{
      ...baseImgIdx.assets[0],
      title: 'Title B',
      bindings: [{ target: 'cover', articleId: 'a1' }, { target: 'bag', bagId: 'bag_1' }],
    }],
  }
  const remoteImgIdx = {
    v: 1,
    assets: [{
      ...baseImgIdx.assets[0],
      prompt: 'y',
      annotations: [{ x: 1, y: 2, text: 'fix' }],
      bindings: [{ target: 'cover', articleId: 'a1' }, { target: 'inline', articleId: 'a2' }, { target: 'apply', articleId: 'a3' }],
    }],
  }

  const baseInsights = {
    v: 1,
    tendency: null,
    growth: null,
    matches: { '2026-12-01|T1': 'a1' },
    hooks: { '2026-12-01|T1': 'A' },
    details: [{ key: 'd1', title: 'T1', metrics: [{ label: '阅读', value: 100 }], topic: 'old', articleKey: null }],
    experiments: [{ id: 'exp_1', sourceKey: 'd1', action: '改标题', draftId: null, result: null }],
  }
  const localInsights = {
    lessons: { l1: { text: '短句' } },
    v: 1,
    tendency: { fileName: 't.xlsx', daily: [{ date: '2026-12-01', reads: 10 }] },
    growth: null,
    matches: { '2026-12-01|T1': 'a1', '2026-12-02|T2': 'a2' },
    hooks: { '2026-12-01|T1': 'A' },
    details: [{ key: 'd1', title: 'T1', metrics: [{ label: '阅读', value: 100 }], topic: 'AI', articleKey: null }],
    experiments: [{ id: 'exp_1', sourceKey: 'd1', action: '改首段', draftId: null, result: null }],
  }
  const remoteInsights = {
    lessons: { l2: { text: '前置结果' } },
    v: 1,
    tendency: null,
    growth: { fileName: 'g.xlsx', daily: [{ date: '2026-12-01', net: 5 }] },
    matches: { '2026-12-01|T1': 'a1' },
    hooks: { '2026-12-01|T1': 'B' },
    details: [{ key: 'd1', title: 'T1', metrics: [{ label: '阅读', value: 250 }], topic: 'old', articleKey: '2026-12-01|T1' }],
    experiments: [{ id: 'exp_1', sourceKey: 'd1', action: '改标题', draftId: null, result: 'repeat' }],
  }

  const baseDocs = { 'prep.json': basePrep, 'images/index.json': baseImgIdx, 'insights.json': baseInsights }
  const localDocs = { 'prep.json': localPrep, 'images/index.json': localImgIdx, 'insights.json': localInsights }
  const remoteDocs = { 'prep.json': remotePrep, 'images/index.json': remoteImgIdx, 'insights.json': remoteInsights }

  const plan = await planThreeWayMerge({
    baseFiles: {
      'prep.json': jsonMeta(basePrep),
      'images/index.json': jsonMeta(baseImgIdx),
      'images/11111111-1111-4111-8111-111111111111.png': { sha256: VALID_SHA, size: 10 },
      'insights.json': jsonMeta(baseInsights),
    },
    localFiles: {
      'prep.json': jsonMeta(localPrep),
      'images/index.json': jsonMeta(localImgIdx),
      'images/11111111-1111-4111-8111-111111111111.png': { sha256: VALID_SHA, size: 10 },
      'insights.json': jsonMeta(localInsights),
    },
    remoteFiles: {
      'prep.json': jsonMeta(remotePrep),
      'images/index.json': jsonMeta(remoteImgIdx),
      'images/11111111-1111-4111-8111-111111111111.png': { sha256: VALID_SHA, size: 10 },
      'insights.json': jsonMeta(remoteInsights),
    },
    readBaseJson: async p => baseDocs[p] ?? null,
    readLocalJson: async p => localDocs[p] ?? null,
    readRemoteJson: async p => remoteDocs[p] ?? null,
    deviceShortId: 'devA',
    deviceName: 'Mac',
    now: new Date('2026-12-11T10:20:00.000Z'),
  })

  assert.equal(plan.summary.conflictCount, 0)
  assert.deepEqual(plan.pendingConflicts, [])

  const mergedPrep = plan.mergedJson.get('prep.json')
  assert.equal(mergedPrep.bags.length, 1)
  assert.equal(mergedPrep.bags[0].title, 'B')
  assert.equal(mergedPrep.bags[0].type, 'sponsored')
  assert.equal(mergedPrep.bags[0].brief.sellingPoints, 'y')
  assert.equal(mergedPrep.notes.length, 1)
  assert.equal(mergedPrep.notes[0].text, 'n1-local')
  assert.equal(mergedPrep.notes[0].pinned, true)

  const mergedImg = plan.mergedJson.get('images/index.json')
  assert.equal(mergedImg.assets.length, 1)
  assert.equal(mergedImg.assets[0].title, 'Title B')
  assert.equal(mergedImg.assets[0].prompt, 'y')
  assert.deepEqual(mergedImg.assets[0].annotations, [{ x: 1, y: 2, text: 'fix' }])
  assert.deepEqual(
    mergedImg.assets[0].bindings.map(b => `${b.target}:${b.articleId ?? b.bagId}`).sort(),
    ['apply:a3', 'bag:bag_1', 'cover:a1'],
  )

  const mergedIns = plan.mergedJson.get('insights.json')
  assert.deepEqual(mergedIns.tendency, localInsights.tendency)
  assert.deepEqual(mergedIns.lessons, { ...localInsights.lessons, ...remoteInsights.lessons })
  assert.deepEqual(mergedIns.growth, remoteInsights.growth)
  assert.deepEqual(mergedIns.matches, { '2026-12-01|T1': 'a1', '2026-12-02|T2': 'a2' })
  assert.deepEqual(mergedIns.hooks, { '2026-12-01|T1': 'B' })
  assert.deepEqual(mergedIns.details[0], {
    key: 'd1',
    title: 'T1',
    metrics: [{ label: '阅读', value: 250 }],
    topic: 'AI',
    articleKey: '2026-12-01|T1',
  })
  assert.deepEqual(mergedIns.experiments, [
    { id: 'exp_1', sourceKey: 'd1', action: '改首段', draftId: null, result: 'repeat' },
  ])
  assert.equal(plan.push.includes('prep.json'), true)
  assert.equal(plan.push.includes('images/index.json'), true)
  assert.equal(plan.push.includes('insights.json'), true)
})

test('article entity delete-vs-modify preserves full remote article, history, covers, and inline-images', async () => {
  const coverId = '11111111-1111-4111-8111-111111111111'
  const diagId = '22222222-2222-4222-8222-222222222222'
  const articleObj = {
    id: 'a1',
    title: '完整稿件',
    blocks: [{ id: 'b1', text: '正文' }],
    cover: { id: coverId },
    coverRuns: [{ id: 'r1', format: 'png', images: [{ id: coverId }] }],
    inlineDiagrams: [{ id: 'd1', anchorId: 'b1', assetId: diagId, format: 'png', history: [] }],
  }
  const baseIndex = { format: 2, order: ['a1'], currentId: 'a1' }
  const localIndex = { format: 2, order: [], currentId: null }
  const remoteIndex = { format: 2, order: ['a1'], currentId: 'a1' }
  const baseHistory = [{ label: 'v1' }]
  const remoteHistory = [{ label: 'v1' }, { label: 'v2' }]

  const baseFiles = {
    'index.json': jsonMeta(baseIndex),
    'articles/a1/article.json': jsonMeta(articleObj),
    'articles/a1/history.json': jsonMeta(baseHistory),
    [`covers/${coverId}.png`]: { sha256: VALID_SHA, size: 100 },
    [`inline-images/${diagId}.png`]: { sha256: SHA_B, size: 200 },
  }
  const localFiles = {
    'index.json': jsonMeta(localIndex),
  }
  const remoteFiles = {
    'index.json': jsonMeta(remoteIndex),
    'articles/a1/article.json': jsonMeta(articleObj),
    'articles/a1/history.json': jsonMeta(remoteHistory),
    [`covers/${coverId}.png`]: { sha256: VALID_SHA, size: 100 },
    [`inline-images/${diagId}.png`]: { sha256: SHA_B, size: 200 },
  }

  const plan = await planThreeWayMerge({
    baseFiles,
    localFiles,
    remoteFiles,
    readBaseJson: async p => (p === 'index.json' ? baseIndex : null),
    readLocalJson: async p => (p === 'index.json' ? localIndex : null),
    readRemoteJson: async p => {
      if (p === 'index.json') return remoteIndex
      if (p === 'articles/a1/article.json') return articleObj
      if (p === 'articles/a1/history.json') return remoteHistory
      return null
    },
    deviceShortId: 'devA',
    now: new Date('2026-12-11T10:20:00.000Z'),
  })

  assert.deepEqual(plan.pushDelete, [])
  assert.deepEqual(
    plan.pull.map(x => x.path).sort(),
    [
      'articles/a1/article.json',
      'articles/a1/history.json',
      `covers/${coverId}.png`,
      `inline-images/${diagId}.png`,
      'index.json',
    ].sort(),
  )
  assert.deepEqual(plan.survivingArticleIds, ['a1'])
  assert.deepEqual(plan.mergedJson.get('index.json'), { format: 2, order: ['a1'], currentId: 'a1' })
})

test('article entity modify-vs-delete revives local entity and clears remote tombstones', async () => {
  const coverId = '11111111-1111-4111-8111-111111111111'
  const articleObj = {
    id: 'a1',
    title: '本地修改稿件',
    blocks: [{ id: 'b1', text: '正文' }],
    cover: { id: coverId },
    coverRuns: [{ id: 'r1', format: 'png', images: [{ id: coverId }] }],
    inlineDiagrams: [],
  }
  const baseIndex = { format: 2, order: ['a1'], currentId: 'a1' }
  const localIndex = { format: 2, order: ['a1'], currentId: 'a1' }
  const remoteIndex = { format: 2, order: [], currentId: null }

  const plan = await planThreeWayMerge({
    baseFiles: {
      'index.json': jsonMeta(baseIndex),
      'articles/a1/article.json': jsonMeta(articleObj),
      'articles/a1/history.json': jsonMeta([]),
      [`covers/${coverId}.png`]: { sha256: VALID_SHA, size: 100 },
    },
    localFiles: {
      'index.json': jsonMeta(localIndex),
      'articles/a1/article.json': jsonMeta(articleObj),
      'articles/a1/history.json': jsonMeta([{ label: 'local edit' }]),
      [`covers/${coverId}.png`]: { sha256: VALID_SHA, size: 100 },
    },
    remoteFiles: {
      'index.json': jsonMeta(remoteIndex),
    },
    remoteTombstones: {
      'articles/a1/article.json': { deletedAt: '2026-12-11T09:00:00Z', revision: 2 },
      'articles/a1/history.json': { deletedAt: '2026-12-11T09:00:00Z', revision: 2 },
      [`covers/${coverId}.png`]: { deletedAt: '2026-12-11T09:00:00Z', revision: 2 },
    },
    readBaseJson: async p => (p === 'index.json' ? baseIndex : null),
    readLocalJson: async p => {
      if (p === 'index.json') return localIndex
      if (p === 'articles/a1/article.json') return articleObj
      return null
    },
    readRemoteJson: async p => (p === 'index.json' ? remoteIndex : null),
    deviceShortId: 'devA',
    now: new Date('2026-12-11T10:20:00.000Z'),
  })

  assert.deepEqual(plan.pullDelete, [])
  assert.deepEqual(plan.push.sort(), [
    'articles/a1/article.json',
    'articles/a1/history.json',
    `covers/${coverId}.png`,
    'index.json',
  ].sort())
  assert.deepEqual(plan.revivedTombstones.sort(), [
    'articles/a1/article.json',
    'articles/a1/history.json',
    `covers/${coverId}.png`,
  ].sort())
  assert.deepEqual(plan.mergedJson.get('index.json'), { format: 2, order: ['a1'], currentId: 'a1' })
})

test('article entity conflict keeps remote at original path and emits pendingConflicts entry', async () => {
  const coverLocal = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const coverRemote = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const baseArticle = { id: 'a1', title: 'Base', blocks: [{ id: 'b1', text: 'init' }], cover: null, coverRuns: [], inlineDiagrams: [] }
  const localArticle = {
    id: 'a1', title: 'LocalTitle', blocks: [{ id: 'b1', text: 'local text' }],
    cover: { id: coverLocal }, coverRuns: [{ id: 'r1', format: 'png', images: [{ id: coverLocal }] }], inlineDiagrams: [],
  }
  const remoteArticle = {
    id: 'a1', title: 'RemoteTitle', blocks: [{ id: 'b1', text: 'remote text' }],
    cover: { id: coverRemote }, coverRuns: [{ id: 'r2', format: 'png', images: [{ id: coverRemote }] }], inlineDiagrams: [],
  }
  const baseIdx = { format: 2, order: ['a1'], currentId: 'a1' }

  const plan = await planThreeWayMerge({
    baseFiles: {
      'index.json': jsonMeta(baseIdx),
      'articles/a1/article.json': jsonMeta(baseArticle),
      'articles/a1/history.json': jsonMeta([]),
    },
    localFiles: {
      'index.json': jsonMeta(baseIdx),
      'articles/a1/article.json': jsonMeta(localArticle),
      'articles/a1/history.json': jsonMeta([]),
      [`covers/${coverLocal}.png`]: { sha256: VALID_SHA, size: 50 },
    },
    remoteFiles: {
      'index.json': jsonMeta(baseIdx),
      'articles/a1/article.json': jsonMeta(remoteArticle),
      'articles/a1/history.json': jsonMeta([]),
      [`covers/${coverRemote}.png`]: { sha256: SHA_B, size: 60 },
    },
    readBaseJson: async p => (p === 'index.json' ? baseIdx : null),
    readLocalJson: async p => (p === 'index.json' ? baseIdx : p === 'articles/a1/article.json' ? localArticle : []),
    readRemoteJson: async p => (p === 'index.json' ? baseIdx : p === 'articles/a1/article.json' ? remoteArticle : []),
    deviceShortId: 'devA',
    deviceName: 'MacBook',
    now: new Date('2026-12-11T10:20:00.000Z'),
  })

  assert.equal(plan.pendingConflicts.length, 1)
  const conflict = plan.pendingConflicts[0]
  assert.equal(conflict.kind, 'article')
  assert.equal(conflict.articleId, 'a1')
  assert.equal(conflict.localArticle.title, 'LocalTitle')
  assert.match(conflict.titleSuffix, /冲突副本.*MacBook/)
  assert.deepEqual(plan.pull.map(x => x.path).sort(), ['articles/a1/article.json', `covers/${coverRemote}.png`].sort())
  assert.deepEqual(plan.pullDelete, [`covers/${coverLocal}.png`])
})

test('library entity handles delete-vs-modify survival and creates new UUID conflict copy with chainKey and image file descriptor', async () => {
  const uSurvive = '11111111-1111-4111-8111-111111111111'
  const uRoot = '22222222-2222-4222-8222-222222222222'
  const uChild = '33333333-3333-4333-8333-333333333333'
  const newUuid1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const newUuid2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const uuids = [newUuid1, newUuid2]

  const baseIdx = {
    v: 1,
    assets: [
      { id: uSurvive, format: 'png', title: 'S', annotations: null, parentRef: null, chainKey: `asset:${uSurvive}`, baseAssetId: null, bindings: [] },
      { id: uRoot, format: 'png', title: 'RootImg', annotations: null, parentRef: null, chainKey: `asset:${uRoot}`, baseAssetId: null, bindings: [] },
      { id: uChild, format: 'jpeg', title: 'ChildImg', annotations: null, parentRef: { kind: 'cover', articleId: 'a1', imageId: 'c1' }, chainKey: 'cover:a1:c1', baseAssetId: null, bindings: [] },
    ],
  }
  // Local deleted uSurvive (and images/uSurvive.png), modified uRoot & uChild annotations
  const localIdx = {
    v: 1,
    assets: [
      { ...baseIdx.assets[1], annotations: [{ text: 'local-root' }] },
      { ...baseIdx.assets[2], annotations: [{ text: 'local-child' }] },
    ],
  }
  // Remote kept uSurvive & modified its annotations, modified uRoot & uChild annotations differently
  const remoteIdx = {
    v: 1,
    assets: [
      { ...baseIdx.assets[0], annotations: [{ text: 'remote-survive' }] },
      { ...baseIdx.assets[1], annotations: [{ text: 'remote-root' }] },
      { ...baseIdx.assets[2], annotations: [{ text: 'remote-child' }] },
    ],
  }

  const plan = await planThreeWayMerge({
    baseFiles: {
      'images/index.json': jsonMeta(baseIdx),
      [`images/${uSurvive}.png`]: { sha256: VALID_SHA, size: 10 },
      [`images/${uRoot}.png`]: { sha256: SHA_B, size: 20 },
      [`images/${uChild}.jpeg`]: { sha256: SHA_C, size: 30 },
    },
    localFiles: {
      'images/index.json': jsonMeta(localIdx),
      [`images/${uRoot}.png`]: { sha256: SHA_B, size: 20 },
      [`images/${uChild}.jpeg`]: { sha256: SHA_C, size: 30 },
    },
    remoteFiles: {
      'images/index.json': jsonMeta(remoteIdx),
      [`images/${uSurvive}.png`]: { sha256: VALID_SHA, size: 10 },
      [`images/${uRoot}.png`]: { sha256: SHA_B, size: 20 },
      [`images/${uChild}.jpeg`]: { sha256: SHA_C, size: 30 },
    },
    readBaseJson: async p => (p === 'images/index.json' ? baseIdx : null),
    readLocalJson: async p => (p === 'images/index.json' ? localIdx : null),
    readRemoteJson: async p => (p === 'images/index.json' ? remoteIdx : null),
    deviceShortId: 'devA',
    now: new Date('2026-12-11T10:20:00.000Z'),
    newUuid: () => uuids.shift(),
  })

  // uSurvive survived and its image is pulled instead of deleted
  assert.deepEqual(plan.pushDelete, [])
  assert.deepEqual(plan.pull, [{ path: `images/${uSurvive}.png`, sha256: VALID_SHA, size: 10 }])

  const merged = plan.mergedJson.get('images/index.json')
  assert.equal(merged.assets.length, 5)
  assert.ok(merged.assets.find(a => a.id === uSurvive))
  assert.deepEqual(merged.assets.find(a => a.id === uRoot).annotations, [{ text: 'remote-root' }])
  assert.deepEqual(merged.assets.find(a => a.id === uChild).annotations, [{ text: 'remote-child' }])

  const rootCopy = merged.assets.find(a => a.id === newUuid1)
  assert.equal(rootCopy.chainKey, `asset:${newUuid1}`)
  assert.match(rootCopy.title, /RootImg.*冲突副本/)
  assert.deepEqual(rootCopy.annotations, [{ text: 'local-root' }])

  const childCopy = merged.assets.find(a => a.id === newUuid2)
  assert.equal(childCopy.chainKey, 'cover:a1:c1')
  assert.deepEqual(childCopy.parentRef, { kind: 'cover', articleId: 'a1', imageId: 'c1' })
  assert.match(childCopy.title, /ChildImg.*冲突副本/)

  const libConflicts = plan.pendingConflicts.filter(c => c.kind === 'library-asset')
  assert.equal(libConflicts.length, 2)
  assert.deepEqual(
    libConflicts.map(c => ({ source: c.sourceRelPath, target: c.targetRelPath })),
    [
      { source: `images/${uRoot}.png`, target: `images/${newUuid1}.png` },
      { source: `images/${uChild}.jpeg`, target: `images/${newUuid2}.jpeg` },
    ],
  )
})

test('4 shared JSONs real schema: index.json, prep.json (+ prep-assets survival), and insights.json conflicts', async () => {
  const prepImg1 = '11111111-1111-4111-8111-111111111111'
  const prepImg2 = '22222222-2222-4222-8222-222222222222'
  const expCopyUuid = '33333333-3333-4333-8333-333333333333'

  const baseIndex = { format: 2, order: ['a1', 'a2', 'a_del'], currentId: 'a_del', deleting: ['a_tmp'] }
  const localIndex = { format: 2, order: ['a_local', 'a1', 'a2'], currentId: 'a_del', deleting: ['a_del'] }
  const remoteIndex = { format: 2, order: ['a2', 'a_remote', 'a1'], currentId: 'a_remote' }

  const basePrep = {
    v: 1,
    bags: [{ id: 'bag1', title: '选题1', type: 'topic', brief: { partner: '', sellingPoints: 's0', mustInclude: [], taboo: [], rawText: '' } }],
    notes: [{ id: 'note1', text: '配图', kind: 'image', image: { assetId: prepImg1, ext: 'png', mimeType: 'image/png', bytes: 10 }, bagId: 'bag1' }],
  }
  const localPrep = {
    v: 1,
    bags: [
      { id: 'bag1', title: '本地选题', type: 'topic', brief: { partner: '', sellingPoints: 's0', mustInclude: [], taboo: [], rawText: '' } },
      { id: 'bag_local', title: '本地新增袋', type: 'topic', brief: { partner: '', sellingPoints: '', mustInclude: [], taboo: [], rawText: '' } },
    ],
    notes: [], // Local deleted note1 and prep-assets/prepImg1.png
  }
  const remotePrep = {
    v: 1,
    bags: [
      { id: 'bag1', title: '远端选题', type: 'topic', brief: { partner: '', sellingPoints: 's0', mustInclude: [], taboo: [], rawText: '' } },
      { id: 'bag_remote', title: '远端新增袋', type: 'topic', brief: { partner: '', sellingPoints: '', mustInclude: [], taboo: [], rawText: '' } },
    ],
    notes: [
      { id: 'note1', text: '远端改了配图备注', kind: 'image', image: { assetId: prepImg1, ext: 'png', mimeType: 'image/png', bytes: 10 }, bagId: 'bag1' },
      { id: 'note_remote', text: '看 prep-assets/' + prepImg2 + '.png', kind: 'text', image: null, bagId: 'bag_remote' },
    ],
  }

  const baseInsights = {
    v: 1,
    tendency: null,
    growth: null,
    matches: { '2026-12-01|T': 'a1' },
    hooks: { '2026-12-01|T': 'A' },
    details: [],
    experiments: [{ id: 'exp1', sourceKey: 'k1', action: '初始动作', draftId: null, result: null }],
  }
  const localInsights = {
    v: 1,
    tendency: null,
    growth: null,
    matches: { '2026-12-01|T': 'a_local' },
    hooks: { '2026-12-01|T': 'C' },
    details: [],
    experiments: [{ id: 'exp1', sourceKey: 'k1', action: '本地动作', draftId: null, result: 'repeat' }],
  }
  const remoteInsights = {
    v: 1,
    tendency: null,
    growth: null,
    matches: { '2026-12-01|T': 'a_remote' },
    hooks: { '2026-12-01|T': 'B' },
    details: [],
    experiments: [{ id: 'exp1', sourceKey: 'k1', action: '远端动作', draftId: null, result: 'stop' }],
  }

  const articleStub = id => ({ id, title: id, blocks: [], cover: null, coverRuns: [], inlineDiagrams: [] })
  const baseDocs = { 'index.json': baseIndex, 'prep.json': basePrep, 'insights.json': baseInsights }
  const localDocs = {
    'index.json': localIndex,
    'prep.json': localPrep,
    'insights.json': localInsights,
    'articles/a1/article.json': articleStub('a1'),
    'articles/a2/article.json': articleStub('a2'),
    'articles/a_local/article.json': articleStub('a_local'),
  }
  const remoteDocs = {
    'index.json': remoteIndex,
    'prep.json': remotePrep,
    'insights.json': remoteInsights,
    'articles/a1/article.json': articleStub('a1'),
    'articles/a2/article.json': articleStub('a2'),
    'articles/a_remote/article.json': articleStub('a_remote'),
  }

  let seq = 0
  const plan = await planThreeWayMerge({
    baseFiles: {
      'index.json': jsonMeta(baseIndex),
      'articles/a1/article.json': jsonMeta(articleStub('a1')),
      'articles/a2/article.json': jsonMeta(articleStub('a2')),
      'articles/a_del/article.json': jsonMeta(articleStub('a_del')),
      'prep.json': jsonMeta(basePrep),
      [`prep-assets/${prepImg1}.png`]: { sha256: VALID_SHA, size: 11 },
      'insights.json': jsonMeta(baseInsights),
    },
    localFiles: {
      'index.json': jsonMeta(localIndex),
      'articles/a1/article.json': jsonMeta(articleStub('a1')),
      'articles/a2/article.json': jsonMeta(articleStub('a2')),
      'articles/a_local/article.json': jsonMeta(articleStub('a_local')),
      'prep.json': jsonMeta(localPrep),
      'insights.json': jsonMeta(localInsights),
    },
    remoteFiles: {
      'index.json': jsonMeta(remoteIndex),
      'articles/a1/article.json': jsonMeta(articleStub('a1')),
      'articles/a2/article.json': jsonMeta(articleStub('a2')),
      'articles/a_remote/article.json': jsonMeta(articleStub('a_remote')),
      'prep.json': jsonMeta(remotePrep),
      [`prep-assets/${prepImg1}.png`]: { sha256: VALID_SHA, size: 11 },
      [`prep-assets/${prepImg2}.png`]: { sha256: SHA_B, size: 22 },
      'insights.json': jsonMeta(remoteInsights),
    },
    readBaseJson: async p => baseDocs[p] ?? null,
    readLocalJson: async p => localDocs[p] ?? null,
    readRemoteJson: async p => remoteDocs[p] ?? null,
    deviceShortId: 'devA',
    now: new Date('2026-12-11T10:20:00.000Z'),
    newUuid: () => expCopyUuid,
    newId: prefix => `${prefix}_copy_${++seq}`,
  })

  // index.json checks
  const mergedIndex = plan.mergedJson.get('index.json')
  assert.equal('deleting' in mergedIndex, false)
  assert.deepEqual(mergedIndex.order, ['a_local', 'a2', 'a_remote', 'a1'])
  // local currentId 'a_del' was deleted, so fallback to order[0]
  assert.equal(mergedIndex.currentId, 'a_local')

  // Also test index.json keeps local currentId when it survived
  const idxKeepPlan = await planThreeWayMerge({
    baseFiles: { 'index.json': jsonMeta({ format: 2, order: ['a1', 'a2'], currentId: 'a1' }), 'articles/a1/article.json': jsonMeta(articleStub('a1')), 'articles/a2/article.json': jsonMeta(articleStub('a2')) },
    localFiles: { 'index.json': jsonMeta({ format: 2, order: ['a1', 'a2'], currentId: 'a1' }), 'articles/a1/article.json': jsonMeta(articleStub('a1')), 'articles/a2/article.json': jsonMeta(articleStub('a2')) },
    remoteFiles: { 'index.json': jsonMeta({ format: 2, order: ['a1', 'a2'], currentId: 'a2' }), 'articles/a1/article.json': jsonMeta(articleStub('a1')), 'articles/a2/article.json': jsonMeta(articleStub('a2')) },
    readBaseJson: async () => ({ format: 2, order: ['a1', 'a2'], currentId: 'a1' }),
    readLocalJson: async p => (p === 'index.json' ? { format: 2, order: ['a1', 'a2'], currentId: 'a1' } : articleStub('a1')),
    readRemoteJson: async p => (p === 'index.json' ? { format: 2, order: ['a1', 'a2'], currentId: 'a2' } : articleStub('a1')),
    deviceShortId: 'devA',
  })
  assert.equal(idxKeepPlan.mergedJson.get('index.json').currentId, 'a1')

  // prep.json + prep-assets survival checks
  const mergedPrep = plan.mergedJson.get('prep.json')
  assert.ok(mergedPrep.bags.find(b => b.id === 'bag_local'))
  assert.ok(mergedPrep.bags.find(b => b.id === 'bag_remote'))
  assert.equal(mergedPrep.bags.find(b => b.id === 'bag1').title, '远端选题')
  const bagCopy = mergedPrep.bags.find(b => b.id.startsWith('bag_copy_'))
  assert.ok(bagCopy)
  assert.match(bagCopy.title, /^【冲突副本】本地选题$/)
  assert.ok(mergedPrep.notes.find(n => n.id === 'note1'))
  assert.ok(mergedPrep.notes.find(n => n.id === 'note_remote'))
  assert.equal(plan.pushDelete.includes(`prep-assets/${prepImg1}.png`), false)
  assert.ok(plan.pull.find(x => x.path === `prep-assets/${prepImg1}.png`))
  assert.ok(plan.pull.find(x => x.path === `prep-assets/${prepImg2}.png`))

  // insights.json checks
  const mergedInsights = plan.mergedJson.get('insights.json')
  assert.deepEqual(mergedInsights.matches, { '2026-12-01|T': 'a_remote' })
  assert.deepEqual(mergedInsights.hooks, { '2026-12-01|T': 'B' })
  assert.equal(mergedInsights.experiments.length, 2)
  assert.equal(mergedInsights.experiments[0].action, '远端动作')
  assert.deepEqual(mergedInsights.experiments[1], {
    id: expCopyUuid,
    sourceKey: 'k1',
    action: '本地动作',
    draftId: null,
    result: 'repeat',
  })
  const conflictFile = 'insights.conflict-devA-20261211-1020.json'
  assert.deepEqual(plan.mergedJson.get(conflictFile), localInsights)
  assert.equal(plan.push.includes(conflictFile), true)
})

test('ordinary file conflicts create conflict copies without silent overwrite, revive vs tombstones, and planThreeWayMerge never mutates workspace', async () => {
  const plan = await planThreeWayMerge({
    baseFiles: {
      'skills/voice.md': { sha256: VALID_SHA, size: 10 },
      'skills/revived.md': { sha256: SHA_B, size: 12 },
      'skills/del-vs-mod.md': { sha256: SHA_C, size: 14 },
    },
    localFiles: {
      'skills/voice.md': { sha256: SHA_B, size: 15 },
      'skills/revived.md': { sha256: SHA_D, size: 22 },
      'skills/local-only-with-tombstone.md': { sha256: VALID_SHA, size: 9 },
    },
    remoteFiles: {
      'skills/voice.md': { sha256: SHA_C, size: 18 },
      'skills/del-vs-mod.md': { sha256: SHA_D, size: 25 },
    },
    remoteTombstones: {
      'skills/revived.md': { deletedAt: '2026-12-11T09:00:00Z', revision: 3 },
      'skills/local-only-with-tombstone.md': { deletedAt: '2026-12-11T09:00:00Z', revision: 3 },
    },
    readBaseJson: async () => { throw new Error('should not read json for markdown files') },
    readLocalJson: async () => { throw new Error('should not read json for markdown files') },
    readRemoteJson: async () => { throw new Error('should not read json for markdown files') },
    deviceShortId: 'devB',
    now: new Date('2026-12-11T10:20:00.000Z'),
  })

  assert.deepEqual(
    plan.pull.sort((a, b) => a.path.localeCompare(b.path)),
    [
      { path: 'skills/del-vs-mod.md', sha256: SHA_D, size: 25 },
      { path: 'skills/voice.md', sha256: SHA_C, size: 18 },
    ],
  )
  assert.deepEqual(plan.push.sort(), [
    'skills/local-only-with-tombstone.md',
    'skills/revived.md',
  ])
  assert.deepEqual(plan.revivedTombstones.sort(), [
    'skills/local-only-with-tombstone.md',
    'skills/revived.md',
  ])
  assert.deepEqual(plan.pushDelete, [])
  assert.deepEqual(plan.pullDelete, [])
  assert.deepEqual(plan.pendingConflicts, [{
    kind: 'file',
    sourceRelPath: 'skills/voice.md',
    conflictRelPath: 'skills/voice.conflict-devB-20261211-1020.md',
  }])
})

test('extra edge cases: shared article cover survives deletion of one article, binary library image conflict, and insights details import conflict', async () => {
  const sharedCover = '11111111-1111-4111-8111-111111111111'
  const prepImg = '22222222-2222-4222-8222-222222222222'
  const libAssetId = '33333333-3333-4333-8333-333333333333'
  const libCopyId = '44444444-4444-4444-8444-444444444444'

  const art1 = {
    id: 'a1', title: 'A1', blocks: [], cover: { id: sharedCover },
    coverRuns: [{ id: 'r1', format: 'png', images: [{ id: sharedCover }] }], inlineDiagrams: [],
  }
  const art2 = {
    id: 'a2', title: 'A2', blocks: [{ id: 'b1', text: `![图](prep-assets/${prepImg}.png)` }],
    cover: { id: sharedCover }, coverRuns: [{ id: 'r2', format: 'png', images: [{ id: sharedCover }] }], inlineDiagrams: [],
  }
  const baseIdx = { format: 2, order: ['a1', 'a2'], currentId: 'a1' }
  const localIdx = { format: 2, order: ['a2'], currentId: 'a2' }
  const remoteIdx = { format: 2, order: ['a1', 'a2'], currentId: 'a1' }

  const baseLib = { v: 1, assets: [{ id: libAssetId, format: 'png', title: 'Pic', parentRef: null, chainKey: `asset:${libAssetId}`, baseAssetId: null, bindings: [] }] }
  const baseIns = { v: 1, tendency: null, growth: null, matches: {}, hooks: {}, details: [{ key: 'k1', title: 'T', metrics: [{ label: '阅读', value: 10 }], topic: 'old', articleKey: null }], experiments: [] }
  const localIns = { v: 1, tendency: null, growth: null, matches: {}, hooks: {}, details: [{ key: 'k1', title: 'T', metrics: [{ label: '阅读', value: 50 }], topic: 'old', articleKey: null }], experiments: [] }
  const remoteIns = { v: 1, tendency: null, growth: null, matches: {}, hooks: {}, details: [{ key: 'k1', title: 'T', metrics: [{ label: '阅读', value: 99 }], topic: 'old', articleKey: null }], experiments: [] }

  const plan = await planThreeWayMerge({
    baseFiles: {
      'index.json': jsonMeta(baseIdx),
      'articles/a1/article.json': jsonMeta(art1),
      'articles/a2/article.json': jsonMeta(art2),
      [`covers/${sharedCover}.png`]: { sha256: VALID_SHA, size: 10 },
      [`prep-assets/${prepImg}.png`]: { sha256: SHA_B, size: 20 },
      'images/index.json': jsonMeta(baseLib),
      [`images/${libAssetId}.png`]: { sha256: VALID_SHA, size: 30 },
      'insights.json': jsonMeta(baseIns),
    },
    localFiles: {
      'index.json': jsonMeta(localIdx),
      'articles/a2/article.json': jsonMeta(art2),
      [`covers/${sharedCover}.png`]: { sha256: VALID_SHA, size: 10 },
      // local deleted prep-assets/prepImg.png while a2 still references it
      'images/index.json': jsonMeta(baseLib),
      [`images/${libAssetId}.png`]: { sha256: SHA_B, size: 31 },
      'insights.json': jsonMeta(localIns),
    },
    remoteFiles: {
      'index.json': jsonMeta(remoteIdx),
      'articles/a1/article.json': jsonMeta(art1),
      'articles/a2/article.json': jsonMeta(art2),
      [`covers/${sharedCover}.png`]: { sha256: VALID_SHA, size: 10 },
      [`prep-assets/${prepImg}.png`]: { sha256: SHA_B, size: 20 },
      'images/index.json': jsonMeta(baseLib),
      [`images/${libAssetId}.png`]: { sha256: SHA_C, size: 32 },
      'insights.json': jsonMeta(remoteIns),
    },
    readBaseJson: async p => ({ 'index.json': baseIdx, 'images/index.json': baseLib, 'insights.json': baseIns }[p] ?? null),
    readLocalJson: async p => ({ 'index.json': localIdx, 'articles/a2/article.json': art2, 'images/index.json': baseLib, 'insights.json': localIns }[p] ?? null),
    readRemoteJson: async p => ({ 'index.json': remoteIdx, 'articles/a1/article.json': art1, 'articles/a2/article.json': art2, 'images/index.json': baseLib, 'insights.json': remoteIns }[p] ?? null),
    deviceShortId: 'devC',
    now: new Date('2026-12-11T10:20:00.000Z'),
    newUuid: () => libCopyId,
  })

  // a1 deleted locally & unchanged remotely -> pushDelete articles/a1/article.json, but NOT sharedCover!
  assert.deepEqual(plan.pushDelete, ['articles/a1/article.json'])
  assert.equal(plan.pushDelete.includes(`covers/${sharedCover}.png`), false)
  // prep-assets referenced by surviving article a2 is restored via pull
  assert.ok(plan.pull.find(x => x.path === `prep-assets/${prepImg}.png`))
  // binary-only conflict on images/<libAssetId>.png creates library conflict copy
  assert.ok(plan.pull.find(x => x.path === `images/${libAssetId}.png`))
  assert.ok(plan.pendingConflicts.find(c => c.kind === 'library-asset' && c.newAssetId === libCopyId))
  // details import conflict saves insights.conflict-devC-20261211-1020.json
  assert.deepEqual(plan.mergedJson.get('insights.conflict-devC-20261211-1020.json'), localIns)
  assert.equal(plan.push.includes('insights.conflict-devC-20261211-1020.json'), true)
})

test('conflicted local article protects its embedded prep-assets from pullDelete and keeps/pushes/revives them', async () => {
  const prepImgBlock = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const prepImgHist = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const baseArticle = { id: 'a1', title: 'Base', blocks: [{ id: 'b1', text: 'base' }], cover: null, coverRuns: [], inlineDiagrams: [] }
  const localArticle = {
    id: 'a1',
    title: 'Local Conflict',
    blocks: [{ id: 'b1', text: `![插图](prep-assets/${prepImgBlock}.png)` }],
    cover: null,
    coverRuns: [],
    inlineDiagrams: [],
  }
  const localHistory = [{ label: 'old', blocks: [{ id: 'b0', text: `/dsh-xiaoyue-write-flow/prep/assets?id=${prepImgHist}&ext=webp` }] }]
  const remoteArticle = {
    id: 'a1',
    title: 'Remote Conflict',
    blocks: [{ id: 'b1', text: 'remote text without prep asset' }],
    cover: null,
    coverRuns: [],
    inlineDiagrams: [],
  }
  const baseIdx = { format: 2, order: ['a1'], currentId: 'a1' }
  const basePrep = {
    v: 1,
    bags: [],
    notes: [
      { id: 'n1', text: 'img1', kind: 'image', image: { assetId: prepImgBlock, ext: 'png', mimeType: 'image/png', bytes: 10 }, bagId: null },
      { id: 'n2', text: 'img2', kind: 'image', image: { assetId: prepImgHist, ext: 'webp', mimeType: 'image/webp', bytes: 12 }, bagId: null },
    ],
  }
  const emptyPrep = { v: 1, bags: [], notes: [] }

  const plan = await planThreeWayMerge({
    baseFiles: {
      'index.json': jsonMeta(baseIdx),
      'articles/a1/article.json': jsonMeta(baseArticle),
      'articles/a1/history.json': jsonMeta([]),
      'prep.json': jsonMeta(basePrep),
      [`prep-assets/${prepImgBlock}.png`]: { sha256: VALID_SHA, size: 10 },
      [`prep-assets/${prepImgHist}.webp`]: { sha256: SHA_B, size: 12 },
    },
    localFiles: {
      'index.json': jsonMeta(baseIdx),
      'articles/a1/article.json': jsonMeta(localArticle),
      'articles/a1/history.json': jsonMeta(localHistory),
      'prep.json': jsonMeta(basePrep),
      [`prep-assets/${prepImgBlock}.png`]: { sha256: VALID_SHA, size: 10 },
      [`prep-assets/${prepImgHist}.webp`]: { sha256: SHA_B, size: 12 },
    },
    remoteFiles: {
      'index.json': jsonMeta(baseIdx),
      'articles/a1/article.json': jsonMeta(remoteArticle),
      'articles/a1/history.json': jsonMeta([]),
      'prep.json': jsonMeta(emptyPrep), // Remote deleted notes + prep-assets
    },
    remoteTombstones: {
      [`prep-assets/${prepImgBlock}.png`]: { deletedAt: '2026-12-11T09:00:00Z', revision: 2 },
      [`prep-assets/${prepImgHist}.webp`]: { deletedAt: '2026-12-11T09:00:00Z', revision: 2 },
    },
    readBaseJson: async p => ({ 'index.json': baseIdx, 'prep.json': basePrep }[p] ?? null),
    readLocalJson: async p => ({
      'index.json': baseIdx,
      'articles/a1/article.json': localArticle,
      'articles/a1/history.json': localHistory,
      'prep.json': basePrep,
    }[p] ?? null),
    readRemoteJson: async p => ({
      'index.json': baseIdx,
      'articles/a1/article.json': remoteArticle,
      'articles/a1/history.json': [],
      'prep.json': emptyPrep,
    }[p] ?? null),
    deviceShortId: 'devA',
    deviceName: 'Mac',
    now: new Date('2026-12-11T10:20:00.000Z'),
  })

  assert.equal(plan.pullDelete.includes(`prep-assets/${prepImgBlock}.png`), false)
  assert.equal(plan.pullDelete.includes(`prep-assets/${prepImgHist}.webp`), false)
  assert.equal(plan.push.includes(`prep-assets/${prepImgBlock}.png`), true)
  assert.equal(plan.push.includes(`prep-assets/${prepImgHist}.webp`), true)
  assert.equal(plan.revivedTombstones.includes(`prep-assets/${prepImgBlock}.png`), true)
  assert.equal(plan.revivedTombstones.includes(`prep-assets/${prepImgHist}.webp`), true)
  assert.ok(plan.pendingConflicts.find(c => c.kind === 'article' && c.articleId === 'a1'))
})

test('settings.json conflict pulls remote, emits sanitized conflict copy in mergedJson without raw file conflict, and fails closed if unparseable', async () => {
  const baseSettings = {
    theme: 'classic',
    zhuque: { endpoint: 'https://zq.local' },
    mp: { appId: 'wx_app' },
    r2: { accountId: 'acc1', accessKeyId: 'ak1', bucket: 'img-pub' },
  }
  const localSettingsWithSecrets = {
    theme: 'local-theme',
    zhuque: { key: 'sk-zhuque-secret', endpoint: 'https://zq.local' },
    mp: { appId: 'wx_app', appSecret: 'mp-super-secret' },
    r2: { accountId: 'acc1', accessKeyId: 'ak1', secretAccessKey: 'r2-super-secret', bucket: 'img-pub' },
    image: { custom: { key: 'img-provider-secret', baseUrl: 'https://img.example.com' } },
  }
  const remoteSanitizedSettings = {
    theme: 'remote-theme',
    zhuque: { endpoint: 'https://zq.remote' },
    mp: { appId: 'wx_app' },
    r2: { accountId: 'acc1', accessKeyId: 'ak1', bucket: 'img-pub' },
  }

  const plan = await planThreeWayMerge({
    baseFiles: { 'settings.json': jsonMeta(baseSettings) },
    localFiles: { 'settings.json': { sha256: SHA_B, size: 200 } },
    remoteFiles: { 'settings.json': jsonMeta(remoteSanitizedSettings) },
    readLocalJson: async p => (p === 'settings.json' ? localSettingsWithSecrets : null),
    deviceShortId: 'devA',
    now: new Date('2026-12-11T10:20:00.000Z'),
  })

  // Remote settings.json is pulled
  assert.equal(plan.pull.some(x => x.path === 'settings.json'), true)
  // No raw kind: 'file' descriptor for settings.json
  assert.equal(plan.pendingConflicts.some(c => c.kind === 'file' && c.sourceRelPath === 'settings.json'), false)

  // Sanitized conflict copy is in mergedJson + push
  const conflictPath = 'settings.conflict-devA-20261211-1020.json'
  assert.equal(plan.push.includes(conflictPath), true)
  const conflictDoc = plan.mergedJson.get(conflictPath)
  assert.ok(conflictDoc)
  assert.equal(conflictDoc.theme, 'local-theme')
  assert.equal(conflictDoc.zhuque?.key, undefined)
  assert.equal(conflictDoc.zhuque?.endpoint, 'https://zq.local')
  assert.equal(conflictDoc.mp?.appSecret, undefined)
  assert.equal(conflictDoc.mp?.appId, 'wx_app')
  assert.equal(conflictDoc.r2?.secretAccessKey, undefined)
  assert.equal(conflictDoc.r2?.accessKeyId, 'ak1')
  assert.equal(conflictDoc.image?.custom?.key, undefined)
  assert.equal(conflictDoc.image?.custom?.baseUrl, 'https://img.example.com')

  const serialized = JSON.stringify(conflictDoc)
  assert.equal(serialized.includes('sk-zhuque-secret'), false)
  assert.equal(serialized.includes('mp-super-secret'), false)
  assert.equal(serialized.includes('r2-super-secret'), false)
  assert.equal(serialized.includes('img-provider-secret'), false)
  assert.ok(plan.summary.conflicts.some(c => c.conflictPath === conflictPath))

  // Also test first-sync (base = null) conflict on settings.json & fail-closed if readLocalJson returns non-object
  await assert.rejects(
    () => planThreeWayMerge({
      baseFiles: {},
      localFiles: { 'settings.json': { sha256: SHA_B, size: 10 } },
      remoteFiles: { 'settings.json': jsonMeta(remoteSanitizedSettings) },
      readLocalJson: async () => null,
      deviceShortId: 'devA',
      now: new Date('2026-12-11T10:20:00.000Z'),
    }),
    err => err.status === 400,
  )
})

test('Task 2 review growth collections merge by stable id, prefer delete on lessons/evidence conflict, and guard draftId vs adoption', async () => {
  const { growthKeys } = await import('../src/review-growth/sync.js')
  const makeBase = extra => ({
    v: 1, tendency: null, growth: null, matches: {}, hooks: {}, details: [], experiments: [],
    ...extra,
  })

  // 1. 循环六个集合：两端新增不同 ID、同 ID 不同内容冲突、单端删除、无新字段旧文档不输出空键
  for (const key of growthKeys) {
    const base = makeBase({ [key]: { keep: { v: 1 }, delLocal: { v: 1 }, bothEdit: { v: 1 } }, lessonImports: { m0: true } })
    const local = makeBase({ [key]: { keep: { v: 1 }, bothEdit: { v: 'local' }, addLocal: { v: 2 } }, lessonImports: { m0: true, mL: true } })
    const remote = makeBase({ [key]: { keep: { v: 1 }, delLocal: { v: 1 }, bothEdit: { v: 'remote' }, addRemote: { v: 3 } }, lessonImports: { m0: true, mR: true } })
    const plan = await planThreeWayMerge({
      baseFiles: { 'insights.json': jsonMeta(base) },
      localFiles: { 'insights.json': jsonMeta(local) },
      remoteFiles: { 'insights.json': jsonMeta(remote) },
      readBaseJson: async () => base,
      readLocalJson: async () => local,
      readRemoteJson: async () => remote,
      deviceShortId: 'devA',
      now: new Date('2026-12-14T10:00:00.000Z'),
    })
    const merged = plan.mergedJson.get('insights.json')
    assert.deepEqual(merged[key].keep, { v: 1 })
    assert.deepEqual(merged[key].addLocal, { v: 2 })
    assert.deepEqual(merged[key].addRemote, { v: 3 })
    assert.equal(Object.hasOwn(merged[key], 'delLocal'), false)
    assert.deepEqual(merged[key].bothEdit, { v: 'remote' })
    assert.deepEqual(merged.lessonImports, { m0: true, mL: true, mR: true })
    assert.ok(plan.mergedJson.has('insights.conflict-devA-20261214-1000.json'))
    for (const other of growthKeys) {
      if (other !== key) assert.equal(Object.hasOwn(merged, other), false)
    }
  }

  // 2. lessons 与 reviewEvidence 删除 vs 修改双向对称：活动集合保持删除，另一端修改留在冲突副本
  for (const dictKey of ['lessons', 'reviewEvidence']) {
    const base = makeBase({ [dictKey]: { x1: { text: '原句' }, x2: { text: '原句二' } } })
    // x1: 本地删 + 远端改；x2: 远端删 + 本地改
    const local = makeBase({ [dictKey]: { x2: { text: '本地修改二' } } })
    const remote = makeBase({ [dictKey]: { x1: { text: '远端修改一' } } })
    const plan = await planThreeWayMerge({
      baseFiles: { 'insights.json': jsonMeta(base) },
      localFiles: { 'insights.json': jsonMeta(local) },
      remoteFiles: { 'insights.json': jsonMeta(remote) },
      readBaseJson: async () => base,
      readLocalJson: async () => local,
      readRemoteJson: async () => remote,
      deviceShortId: 'devA',
      now: new Date('2026-12-14T10:05:00.000Z'),
    })
    const merged = plan.mergedJson.get('insights.json')
    assert.deepEqual(merged[dictKey], {}, `${dictKey} active dict must keep both deleted`)
    const conflictDoc = plan.mergedJson.get('insights.conflict-devA-20261214-1005.json')
    assert.deepEqual(conflictDoc[dictKey].x1, { text: '远端修改一' })
    assert.deepEqual(conflictDoc[dictKey].x2, { text: '本地修改二' })
  }

  // 3. experiments：一端改实际采用、另一端改目标稿 -> 禁止把旧采用套到新稿上（拆成冲突副本）
  const baseExp = makeBase({
    experiments: [{ id: 'e1', sourceKey: 'd1', action: '提前实测', draftId: 'draft_old', adoption: 'pending', actual: '', result: null, extraFromFuture: 42 }],
  })
  const localExp = makeBase({
    experiments: [{ id: 'e1', sourceKey: 'd1', action: '提前实测', draftId: 'draft_old', adoption: 'used', actual: '第二段加截图', result: null, extraFromFuture: 42 }],
  })
  const remoteExp = makeBase({
    experiments: [{ id: 'e1', sourceKey: 'd1', action: '提前实测', draftId: 'draft_new', adoption: 'pending', actual: '', result: null, extraFromFuture: 42 }],
  })
  const expPlan = await planThreeWayMerge({
    baseFiles: { 'insights.json': jsonMeta(baseExp) },
    localFiles: { 'insights.json': jsonMeta(localExp) },
    remoteFiles: { 'insights.json': jsonMeta(remoteExp) },
    readBaseJson: async () => baseExp,
    readLocalJson: async () => localExp,
    readRemoteJson: async () => remoteExp,
    deviceShortId: 'devA',
    newUuid: () => 'e1_copy',
    now: new Date('2026-12-14T10:10:00.000Z'),
  })
  const mergedExps = expPlan.mergedJson.get('insights.json').experiments
  assert.equal(mergedExps.length, 2)
  assert.equal(mergedExps[0].draftId, 'draft_new')
  assert.equal(mergedExps[0].adoption, 'pending')
  assert.equal(mergedExps[0].extraFromFuture, 42)
  assert.equal(mergedExps[1].id, 'e1_copy')
  assert.equal(mergedExps[1].draftId, 'draft_old')
  assert.equal(mergedExps[1].adoption, 'used')
})

test('Task 10 并发判断分叉保留两条 reviewDecisions 并标记 decisionConflict', async () => {
  const base = {
    v: 1, tendency: null, growth: null, matches: {}, hooks: {}, details: [],
    experiments: [{ id: 'e1', action: '先放截图', draftId: 'd1', adoption: 'used', result: null, activeDecisionId: null, revision: 2 }],
    reviewDecisions: {},
  }
  const local = {
    ...base,
    experiments: [{ ...base.experiments[0], result: 'repeat', activeDecisionId: 'dec_L', revision: 3 }],
    reviewDecisions: { dec_L: { id: 'dec_L', experimentId: 'e1', result: 'repeat', reason: '本机觉得值得再试' } },
  }
  const remote = {
    ...base,
    experiments: [{ ...base.experiments[0], result: 'stop', activeDecisionId: 'dec_R', revision: 3 }],
    reviewDecisions: { dec_R: { id: 'dec_R', experimentId: 'e1', result: 'stop', reason: '远端觉得到此为止' } },
  }
  const plan = await planThreeWayMerge({
    baseFiles: { 'insights.json': jsonMeta(base) },
    localFiles: { 'insights.json': jsonMeta(local) },
    remoteFiles: { 'insights.json': jsonMeta(remote) },
    readBaseJson: async () => base,
    readLocalJson: async () => local,
    readRemoteJson: async () => remote,
    deviceShortId: 'devA',
    now: new Date('2026-12-14T11:00:00.000Z'),
  })
  const merged = plan.mergedJson.get('insights.json')
  assert.ok(merged.reviewDecisions.dec_L)
  assert.ok(merged.reviewDecisions.dec_R)
  assert.equal(merged.experiments.length, 1)
  assert.equal(merged.experiments[0].decisionConflict, true)
  assert.deepEqual(merged.experiments[0].conflictingDecisionIds, ['dec_R', 'dec_L'])
  assert.equal(plan.summary.conflicts.some(c => c.kind === 'insights-decision-fork'), true)
})

test('两端离线收藏同一原句仅 savedAt 不同时自动合并并保留较早时间，不产生冲突副本', async () => {
  const base = { v: 1, tendency: null, growth: null, matches: {}, hooks: {}, details: [], experiments: [], lessons: {} }
  const sameLesson = { id: 'les_same', key: 'k1', title: '旧文', text: '讲效果紧跟实测数字', part: '正文', quote: '216 条消息' }
  const local = { ...base, lessons: { les_same: { ...sameLesson, savedAt: '2026-12-14T10:05:00.000Z' } } }
  const remote = { ...base, lessons: { les_same: { ...sameLesson, savedAt: '2026-12-14T10:01:00.000Z' } } }
  const plan = await planThreeWayMerge({
    baseFiles: { 'insights.json': jsonMeta(base) },
    localFiles: { 'insights.json': jsonMeta(local) },
    remoteFiles: { 'insights.json': jsonMeta(remote) },
    readBaseJson: async () => base,
    readLocalJson: async () => local,
    readRemoteJson: async () => remote,
    deviceShortId: 'devA',
    now: new Date('2026-12-14T11:10:00.000Z'),
  })
  const merged = plan.mergedJson.get('insights.json')
  assert.equal(merged.lessons.les_same.savedAt, '2026-12-14T10:01:00.000Z')
  assert.equal(plan.summary.conflictCount, 0)
  assert.equal([...plan.mergedJson.keys()].some(p => p.includes('conflict')), false)

  // 若语义字段本身不同（如 note 不同），仍按冲突处理
  const localDiff = { ...base, lessons: { les_same: { ...sameLesson, note: '本机备注', savedAt: '2026-12-14T10:05:00.000Z' } } }
  const remoteDiff = { ...base, lessons: { les_same: { ...sameLesson, note: '远端备注', savedAt: '2026-12-14T10:01:00.000Z' } } }
  const diffPlan = await planThreeWayMerge({
    baseFiles: { 'insights.json': jsonMeta(base) },
    localFiles: { 'insights.json': jsonMeta(localDiff) },
    remoteFiles: { 'insights.json': jsonMeta(remoteDiff) },
    readBaseJson: async () => base,
    readLocalJson: async () => localDiff,
    readRemoteJson: async () => remoteDiff,
    deviceShortId: 'devA',
    now: new Date('2026-12-14T11:10:00.000Z'),
  })
  assert.ok(diffPlan.summary.conflictCount > 0)
})

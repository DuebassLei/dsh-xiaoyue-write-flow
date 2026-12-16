import assert from 'node:assert/strict'
import test from 'node:test'
import {
  computeCoverProgressPercent,
  findActiveCoverRun,
  formatElapsed,
  normalizeCoverJob,
  resolveCoverProgress,
  resolveLocalElapsedOrigin,
} from '../client/cover-progress-model.js'

test('normalizeCoverJob handles active job, optimistic pending submit, and idle', () => {
  assert.equal(normalizeCoverJob(null, null), null)

  const optimistic = normalizeCoverJob(null, 'cover/generate')
  assert.equal(optimistic.stage, 'prompt')
  assert.equal(optimistic.isSubmitting, true)
  assert.equal(optimistic.count, 1)
  assert.equal(optimistic.index, 1)

  const active = normalizeCoverJob({ id: 'run-1', stage: 'generating', count: 3, index: 2 })
  assert.equal(active.id, 'run-1')
  assert.equal(active.stage, 'generating')
  assert.equal(active.count, 3)
  assert.equal(active.index, 2)
  assert.equal(active.isSubmitting, false)

  const clamped = normalizeCoverJob({ id: 'run-2', stage: 'unknown', count: 0, index: 5 })
  assert.equal(clamped.stage, 'generating')
  assert.equal(clamped.count, 1)
  assert.equal(clamped.index, 1)
})

test('formatElapsed formats milliseconds as MM:SS and clamps negatives', () => {
  assert.equal(formatElapsed(-5000), '00:00')
  assert.equal(formatElapsed(0), '00:00')
  assert.equal(formatElapsed(8500), '00:08')
  assert.equal(formatElapsed(65000), '01:05')
  assert.equal(formatElapsed(605000), '10:05')
  assert.equal(formatElapsed(Number.NaN), '00:00')
})

test('resolveLocalElapsedOrigin anchors locally and carries submitting timestamp to assigned job id', () => {
  const seen = new Map()
  const t0 = 1_700_000_000_000

  assert.equal(resolveLocalElapsedOrigin(null, true, t0, seen), t0)
  assert.equal(resolveLocalElapsedOrigin(null, true, t0 + 1500, seen), t0)
  // Server assigns real job id: carries over the local submit start time without jumping
  assert.equal(resolveLocalElapsedOrigin('run-42', true, t0 + 2500, seen), t0)
  assert.equal(resolveLocalElapsedOrigin('run-42', true, t0 + 8000, seen), t0)

  // Idle clears submitting key, new job gets fresh local origin
  assert.equal(resolveLocalElapsedOrigin(null, false, t0 + 9000, seen), null)
  assert.equal(resolveLocalElapsedOrigin('run-43', true, t0 + 12000, seen), t0 + 12000)
})

test('computeCoverProgressPercent advances monotonically across stages and batch index', () => {
  const pPrompt = computeCoverProgressPercent('prompt', 1, 2)
  const pGen1 = computeCoverProgressPercent('generating', 1, 2)
  const pGen2 = computeCoverProgressPercent('generating', 2, 2)
  const pSave2 = computeCoverProgressPercent('saving', 2, 2)

  assert.ok(pPrompt < pGen1)
  assert.ok(pGen1 < pGen2)
  assert.ok(pGen2 < pSave2)
  assert.ok(pSave2 <= 96)
})

test('resolveCoverProgress maps stages, run metadata, specs, and batch frame states', () => {
  const runs = [
    {
      id: 'run-old',
      status: 'succeeded',
      style: 'classic',
      createdAt: '2026-12-09T10:00:00.000Z',
      images: [{ id: 'img-old' }],
    },
    {
      id: 'run-live',
      status: 'running',
      style: 'editorial',
      resolution: '2k',
      format: 'webp',
      createdAt: '2026-12-10T01:30:00.000Z',
      images: [{ id: 'img-1' }],
    },
  ]

  const result = resolveCoverProgress(
    { id: 'run-live', stage: 'generating', count: 3, index: 2 },
    { runs },
  )

  assert.ok(result)
  assert.equal(result.stageNumber, '02')
  assert.equal(result.totalStages, '03')
  assert.equal(result.currentStage.id, 'generating')
  assert.deepEqual(
    result.steps.map(s => [s.id, s.state]),
    [
      ['prompt', 'done'],
      ['generating', 'active'],
      ['saving', 'pending'],
    ],
  )
  assert.equal(result.styleLabel, '新锐科技编辑')
  assert.deepEqual(result.specTags, ['2K', 'WEBP'])
  assert.equal(result.startedAtMs, Date.parse('2026-12-10T01:30:00.000Z'))
  assert.equal(result.statusLine, '正在生成封面…（2/3）')
  assert.equal(result.detail, '正在显影第 2 / 3 张印样')
  assert.deepEqual(result.frames, [
    { number: 1, state: 'done' },
    { number: 2, state: 'active' },
    { number: 3, state: 'pending' },
  ])
})

test('findActiveCoverRun prevents cross-batch leakage on id mismatch or stale running entries', () => {
  const nowMs = Date.parse('2026-12-10T02:00:00.000Z')
  const staleRun = {
    id: 'r-stale',
    status: 'running',
    styleName: '旧批次风格',
    createdAt: '2026-12-10T01:58:00.000Z',
    images: [],
  }
  const freshRun = {
    id: 'r-fresh',
    status: 'running',
    styleName: '水墨留白',
    createdAt: '2026-12-10T01:59:55.000Z',
    images: [],
  }
  const freshWithImages = {
    id: 'r-has-img',
    status: 'running',
    styleName: '已有成图',
    createdAt: '2026-12-10T01:59:57.000Z',
    images: [{ id: 'img-1' }],
  }

  // Exact id mismatch must NOT fall back to a different running run
  assert.equal(findActiveCoverRun([staleRun, freshRun], { id: 'r-new', stage: 'prompt' }, nowMs), null)

  // Optimistic job (id: null) ignores stale running runs (>15s old) and runs that already have images during prompt
  assert.equal(findActiveCoverRun([staleRun], { id: null, stage: 'prompt' }, nowMs), null)
  assert.equal(findActiveCoverRun([freshWithImages], { id: null, stage: 'prompt' }, nowMs), null)
  assert.equal(findActiveCoverRun([staleRun, freshRun], { id: null, stage: 'prompt' }, nowMs)?.id, 'r-fresh')

  const remote = resolveCoverProgress(
    { id: 'remote-1', stage: 'saving', count: 1, index: 1, remote: true, host: 'dsh' },
    { runs: [] },
  )
  assert.equal(remote.frames.length, 0)
  assert.deepEqual(remote.specTags, ['远程 · dsh'])
  assert.equal(remote.statusLine, '正在裁切并保存…')
  assert.deepEqual(
    remote.steps.map(s => s.state),
    ['done', 'done', 'active'],
  )
})

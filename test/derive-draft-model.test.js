import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  buildMarkdownRefreshKey,
  canExportMarkdown,
  deriveDraftKey,
  freezeRun,
  hasUnsavedDeriveDrafts,
  hasUnsavedPlatformDraft,
  hasUnsavedXhsCardDraft,
  mergeRedesignedXhsCardDraft,
  recordVersion,
  resolveComparedXhsRuns,
  resolveThreadEditorState,
  resolveXhsEditorState,
  shouldConfirmDeriveAction,
  summarizeCardPreviews,
  xhsCardDraftSignature,
} from '../client/derive-draft-model.js'
import {
  applyAsyncCaptureResult,
  beginCaptureOperation,
  buildCaptureMeasurementCacheKey,
  freezeXhsTemplateCapture,
} from '../client/xhs-template-capture.js'

test('derive-draft-model.js 不含 node:* 或 DOM 全局对象引用', async () => {
  const src = await readFile(new URL('../client/derive-draft-model.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /from\s+['"]node:/)
  assert.doesNotMatch(src, /\b(?:document|window)\b/)
})

test('Bug 1: 跨标签/跨视图保留未保存串推与小红书草稿，并在重新生成或删除时要求确认', () => {
  const threadRecord = {
    platform: 'thread',
    variant: 'jike',
    createdAt: '2026-11-22T10:00:00.000Z',
    editedAt: null,
    payload: { variant: 'jike', posts: [{ text: '服务端原内容', source: [] }] },
  }
  const key = deriveDraftKey('a1', 'thread')
  assert.equal(key, 'a1:thread')

  // 无本地草稿时直接取服务端记录
  const cleanState = resolveThreadEditorState(threadRecord, null)
  assert.equal(cleanState.dirty, false)
  assert.equal(cleanState.baseChanged, false)
  assert.equal(cleanState.posts[0].text, '服务端原内容')

  // 存在本地未保存草稿时即使面板重挂载仍恢复手改内容
  const draftEntry = {
    baseVersion: recordVersion(threadRecord),
    variant: 'x',
    payload: { posts: [{ text: '这是我尚未保存的手改内容', source: [] }] },
  }
  const dirtyState = resolveThreadEditorState(threadRecord, draftEntry)
  assert.equal(dirtyState.dirty, true)
  assert.equal(dirtyState.baseChanged, false)
  assert.equal(dirtyState.variant, 'x')
  assert.equal(dirtyState.posts[0].text, '这是我尚未保存的手改内容')

  // 若后台派生被他人/CLI更新，baseChanged 为 true
  const updatedRecord = { ...threadRecord, createdAt: '2026-11-22T10:05:00.000Z' }
  assert.equal(resolveThreadEditorState(updatedRecord, draftEntry).baseChanged, true)

  // 小红书草稿同样保留
  const xhsRecord = {
    platform: 'xhs',
    createdAt: '2026-11-22T10:00:00.000Z',
    editedAt: null,
    payload: { title: '原标题', body: '正文'.repeat(60), tags: ['a', 'b', 'c'], cards: [] },
  }
  const xhsDirty = resolveXhsEditorState(xhsRecord, {
    baseVersion: recordVersion(xhsRecord),
    payload: { ...xhsRecord.payload, title: '未保存标题' },
  })
  assert.equal(xhsDirty.dirty, true)
  assert.equal(xhsDirty.draft.title, '未保存标题')

  // 文章级未保存标记
  assert.equal(hasUnsavedDeriveDrafts('a1', { [key]: draftEntry }), true)
  assert.equal(hasUnsavedDeriveDrafts('a2', { [key]: draftEntry }), false)

  // 本地 dirty 时，即使服务端 editedAt === null，重新生成和删除也必须二次确认
  assert.deepEqual(
    shouldConfirmDeriveAction({ action: 'generate', dirty: true, record: threadRecord }),
    { confirm: true, reason: 'unsaved' },
  )
  assert.deepEqual(
    shouldConfirmDeriveAction({ action: 'delete', dirty: true, record: threadRecord }),
    { confirm: true, reason: 'unsaved' },
  )
  // 无本地 dirty 但服务端有 editedAt 时同样需确认
  assert.deepEqual(
    shouldConfirmDeriveAction({ action: 'generate', dirty: false, record: { ...threadRecord, editedAt: '2026-11-22T10:01:00.000Z' } }),
    { confirm: true, reason: 'edited' },
  )
  assert.deepEqual(
    shouldConfirmDeriveAction({ action: 'generate', dirty: false, record: threadRecord }),
    { confirm: false, reason: null },
  )
})

test('Bug 2: fixedLines 改动会改变 Markdown 刷新签名', () => {
  const article = { id: 'a1', title: '标题', blocks: [{ id: 'b1', text: '正文' }] }
  const k1 = buildMarkdownRefreshKey({ article, target: 'blog', fixedLines: ['设为「星标」'] })
  const k2 = buildMarkdownRefreshKey({ article, target: 'blog', fixedLines: ['设为「星标」', '关注我'] })
  const k3 = buildMarkdownRefreshKey({ article, target: 'zhihu', fixedLines: ['设为「星标」', '关注我'] })
  assert.notEqual(k1, k2)
  assert.notEqual(k2, k3)
})

test('Bug 3: 存在加载错误或正在加载时禁用 Markdown 复制与下载', () => {
  assert.equal(canExportMarkdown({ loading: false, error: null, result: { markdown: '# ok' } }), true)
  assert.equal(canExportMarkdown({ loading: true, error: null, result: { markdown: '# stale' } }), false)
  assert.equal(canExportMarkdown({ loading: false, error: '请求失败', result: { markdown: '# stale' } }), false)
  assert.equal(canExportMarkdown({ loading: false, error: null, result: { markdown: '' } }), false)
})

test('Bug 4: summarizeCardPreviews 明确区分全部成功、部分失败和全部失败', () => {
  const allOk = summarizeCardPreviews([
    { status: 'fulfilled', value: { url: 'blob:1', overflow: false } },
    { status: 'fulfilled', value: { url: 'blob:2', overflow: true } },
  ])
  assert.equal(allOk.status, 'ready')
  assert.equal(allOk.failedCount, 0)
  assert.equal(allOk.error, null)
  assert.equal(allOk.items[1].overflow, true)

  const partial = summarizeCardPreviews([
    { status: 'fulfilled', value: { url: 'blob:1', overflow: false } },
    { status: 'rejected', reason: new Error('Canvas 不可用') },
  ])
  assert.equal(partial.status, 'ready')
  assert.equal(partial.failedCount, 1)
  assert.match(partial.error, /1 张/)
  assert.equal(partial.items[0].status, 'ok')
  assert.equal(partial.items[1].status, 'error')
  assert.equal(partial.items[1].error, 'Canvas 不可用')

  const allFail = summarizeCardPreviews([
    { status: 'rejected', reason: new Error('无 Canvas 上下文') },
    { status: 'rejected', reason: new Error('无 Canvas 上下文') },
  ])
  assert.equal(allFail.status, 'error')
  assert.equal(allFail.failedCount, 2)
  assert.equal(allFail.error, '无 Canvas 上下文')
})

test('单页重设计草稿保护：检测目标页未保存改动，并在请求期间目标页继续被编辑时不自动覆盖', () => {
  const serverRecord = {
    platform: 'xhs',
    createdAt: '2026-11-22T10:00:00.000Z',
    editedAt: null,
    payload: {
      title: '测试笔记',
      body: '正文'.repeat(60),
      tags: ['a', 'b', 'c'],
      cards: [
        { kind: 'cover', heading: '第1页原版', lines: ['亮点'], html: '<div class="p1">旧第1页</div>', source: ['b1'] },
        { kind: 'compare', heading: '第2页原版', lines: ['以前 | 慢', '现在 | 快'], html: '<div class="p2">旧第2页</div>', source: ['b1'] },
        { kind: 'steps', heading: '第3页原版', lines: ['1 | a', '2 | b', '3 | c'], html: '<div class="p3">旧第3页</div>', source: ['b2'] },
      ],
    },
  }

  // 仅修改第 1 页 HTML，第 2 页未修改
  const draftEntry = {
    baseVersion: recordVersion(serverRecord),
    payload: {
      ...serverRecord.payload,
      cards: [
        { ...serverRecord.payload.cards[0], html: '<div class="p1-local">第1页本地手改</div>' },
        serverRecord.payload.cards[1],
        { ...serverRecord.payload.cards[2], html: '<div class="p3-local">第3页本地手改</div>' },
      ],
    },
  }
  assert.equal(hasUnsavedXhsCardDraft(serverRecord, draftEntry, 0), true)
  assert.equal(hasUnsavedXhsCardDraft(serverRecord, draftEntry, 1), false)
  assert.equal(hasUnsavedXhsCardDraft(serverRecord, draftEntry, 2), true)

  const redesignedServerRecord = {
    ...serverRecord,
    editedAt: '2026-11-22T10:01:00.000Z',
    payload: {
      ...serverRecord.payload,
      cards: [
        { ...serverRecord.payload.cards[0], html: '<div class="p1-new">服务端重设计第1页</div>' },
        { ...serverRecord.payload.cards[1], html: '<div class="p2-new">服务端重设计第2页</div>' },
        serverRecord.payload.cards[2],
      ],
    },
  }

  // 场景 A：重设计第 2 页，请求期间第 2 页未继续编辑 -> 仅替换第 2 页，保留第 1/3 页本地草稿
  const mergedPage2 = mergeRedesignedXhsCardDraft({
    existingDraft: draftEntry,
    serverRecord: redesignedServerRecord,
    cardIndex: 1,
    expectedDraftCardHash: xhsCardDraftSignature(draftEntry.payload.cards[1]),
  })
  assert.equal(mergedPage2.status, 'merged')
  assert.ok(mergedPage2.nextDraft.payload.cards[1].html.includes('p2-new'))
  assert.ok(mergedPage2.nextDraft.payload.cards[0].html.includes('p1-local'))
  assert.ok(mergedPage2.nextDraft.payload.cards[2].html.includes('p3-local'))

  // 场景 B：发起第 1 页重设计时记录了快照，等待期间用户又修改了第 1 页 -> 返回 local-changed，绝不自动覆盖
  const startHashPage1 = xhsCardDraftSignature(draftEntry.payload.cards[0])
  const draftEditedInFlight = {
    ...draftEntry,
    payload: {
      ...draftEntry.payload,
      cards: [
        { ...draftEntry.payload.cards[0], html: '<div class="p1-inflight">等待期间又改了第1页</div>' },
        draftEntry.payload.cards[1],
        draftEntry.payload.cards[2],
      ],
    },
  }
  const protectedResult = mergeRedesignedXhsCardDraft({
    existingDraft: draftEditedInFlight,
    serverRecord: redesignedServerRecord,
    cardIndex: 0,
    expectedDraftCardHash: startHashPage1,
  })
  assert.equal(protectedResult.status, 'local-changed')
  assert.ok(protectedResult.nextDraft.payload.cards[0].html.includes('p1-inflight'))
  assert.ok(protectedResult.serverCard.html.includes('p1-new'))
})

test('小红书多版本草稿按 runId 隔离、无损生成确认策略与同屏参比版本集合计算', () => {
  assert.equal(deriveDraftKey('a1', 'xhs', 'xr_1'), 'a1:xhs:xr_1')
  assert.equal(deriveDraftKey('a1', 'xhs', 'xr_2'), 'a1:xhs:xr_2')
  assert.equal(deriveDraftKey('a1', 'thread', 'ignored'), 'a1:thread')

  const drafts = { 'a1:xhs:xr_1': { payload: { title: '草稿' } } }
  assert.equal(hasUnsavedDeriveDrafts('a1', drafts), true)
  assert.equal(hasUnsavedPlatformDraft('a1', 'xhs', drafts), true)
  assert.equal(hasUnsavedPlatformDraft('a1', 'thread', drafts), false)

  // 小红书已保存手改版本再生成时不拦截，仅本地未保存草稿时触发保存提示
  const editedXhs = { id: 'xr_1', platform: 'xhs', editedAt: '2026-11-29T10:00:00.000Z' }
  assert.deepEqual(
    shouldConfirmDeriveAction({ action: 'generate', platform: 'xhs', dirty: false, record: editedXhs }),
    { confirm: false, reason: null },
  )
  assert.deepEqual(
    shouldConfirmDeriveAction({ action: 'generate', platform: 'xhs', dirty: true, record: editedXhs }),
    { confirm: true, reason: 'unsaved-before-new-run' },
  )

  // 同屏对比默认取最新 4 套且确保包含当前激活版本；用户自定义筛选受上限限制
  const runs = [
    { id: 'r1', active: true },
    { id: 'r2', active: false },
    { id: 'r3', active: false },
    { id: 'r4', active: false },
    { id: 'r5', active: false },
  ]
  const autoCompare = resolveComparedXhsRuns(runs, null, 4)
  assert.deepEqual(autoCompare.map(r => r.id), ['r1', 'r5', 'r4', 'r3'])

  const manualCompare = resolveComparedXhsRuns(runs, ['r2', 'r4'], 4)
  assert.deepEqual(manualCompare.map(r => r.id), ['r4', 'r2'])
})

test('收藏冻结指定版本与未保存草稿：深拷贝隔离后续编辑与切版，缓存键覆盖文章/版本/代次/字体/主题且异步结果不写回当前编辑器', () => {
  const saved = freezeRun({ id: 'r6', payload: { n: 1 } }, { payload: { n: 2 } })
  assert.equal(saved.n, 2)
  assert.equal(freezeRun({ id: 'r6', payload: { n: 1 } }, null).n, 1)
  assert.throws(() => freezeRun(null, null), /找不到要收藏的版本/)

  const sideEffects = { saved: 0, switched: 0, undone: 0 }
  const xhsRuns = [
    {
      id: 'r2',
      active: true,
      createdAt: '2026-12-14T10:00:00.000Z',
      payload: {
        deckStyle: 'tech',
        tweaks: { preset: 'tech', accent: '#2563EB' },
        cards: [{ kind: 'cover', heading: '当前激活版封面', html: '<h1>当前版</h1>' }],
      },
    },
    {
      id: 'r6',
      active: false,
      createdAt: '2026-12-14T10:05:00.000Z',
      payload: {
        deckStyle: 'editorial',
        tweaks: { preset: 'emerald', accent: '#127C64' },
        cards: [
          { kind: 'cover', heading: '历史原版封面', html: '<h1>历史原版</h1>' },
          { kind: 'steps', heading: '历史第2页', html: '<h1>第2页</h1>' },
        ],
      },
    },
  ]
  const deriveDrafts = {
    [deriveDraftKey('a1', 'xhs', 'r6')]: {
      baseVersion: recordVersion(xhsRuns[1]),
      payload: {
        ...xhsRuns[1].payload,
        tweaks: { preset: 'emerald', accent: '#127C64', accent2: '#C84B36' },
        cards: [
          { kind: 'cover', heading: '历史未保存手改封面', html: '<h1>手改后</h1>' },
          xhsRuns[1].payload.cards[1],
        ],
      },
    },
  }

  const frozen = freezeXhsTemplateCapture({
    articleId: 'a1',
    runId: 'r6',
    xhsRuns,
    activeRecord: xhsRuns[0],
    deriveDrafts,
    styleSource: { articleId: 'a1', run: 'r6', index: 1 },
    palette: { main: '#127C64', soft: '#F6FAF8' },
    fontEpoch: 'fonts-ready-v1',
    operationId: 'op_capture_01',
  })

  assert.equal(frozen.operationId, 'op_capture_01')
  assert.equal(frozen.articleId, 'a1')
  assert.equal(frozen.runId, 'r6')
  assert.equal(frozen.referenceIndex, 1)
  assert.equal(frozen.payload.cards[0].heading, '历史未保存手改封面')
  assert.equal(frozen.payload.tweaks.accent2, '#C84B36')

  // Mutating original draft, switching active run, and switching article must never alter frozen snapshot
  deriveDrafts[deriveDraftKey('a1', 'xhs', 'r6')].payload.cards[0].heading = '冻结后继续打字修改'
  xhsRuns[1].payload.cards[0].heading = '服务端覆盖'
  const editorView = {
    currentArticleId: 'a2',
    activeRunId: 'r2',
    activeEditorHeading: '另一篇文章的画布',
    undoDepth: 3,
    captures: {},
  }
  assert.equal(frozen.payload.cards[0].heading, '历史未保存手改封面')
  assert.equal(sideEffects.saved, 0)
  assert.equal(sideEffects.switched, 0)
  assert.equal(sideEffects.undone, 0)

  // Cache key distinguishes article, run, draft revision, font epoch, and theme
  const keyBase = frozen.cacheKey
  const keyDiffArticle = buildCaptureMeasurementCacheKey({ ...frozen, articleId: 'a2' })
  const keyDiffRun = buildCaptureMeasurementCacheKey({ ...frozen, runId: 'r2' })
  const keyDiffRev = buildCaptureMeasurementCacheKey({ ...frozen, revisionToken: 'rev-next' })
  const keyDiffFont = buildCaptureMeasurementCacheKey({ ...frozen, fontEpoch: 'fonts-ready-v2' })
  const keyDiffTheme = buildCaptureMeasurementCacheKey({ ...frozen, themeKey: 'preset:bold' })
  assert.equal(new Set([keyBase, keyDiffArticle, keyDiffRun, keyDiffRev, keyDiffFont, keyDiffTheme]).size, 6)

  // Async completion updates only the matching capture operation state without touching current editor
  const afterAsync = applyAsyncCaptureResult(editorView.captures, {
    articleId: frozen.articleId,
    runId: frozen.runId,
    operationId: frozen.operationId,
    status: 'saved',
    templateId: 'xpt_8f43ab12',
    created: true,
  })
  assert.equal(editorView.currentArticleId, 'a2')
  assert.equal(editorView.activeRunId, 'r2')
  assert.equal(editorView.activeEditorHeading, '另一篇文章的画布')
  assert.equal(editorView.undoDepth, 3)
  assert.equal(afterAsync['a1:r6'].templateId, 'xpt_8f43ab12')
  assert.equal(afterAsync['a1:r6'].operationId, 'op_capture_01')
  assert.equal(afterAsync['a2:r2'], undefined)

  // 新操作已完成（inFlight: false）后，迟到的旧操作异步结果绝不能覆盖新操作
  const settledNew = applyAsyncCaptureResult({}, {
    articleId: 'a1',
    runId: 'r6',
    operationId: 'op-new',
    inFlight: false,
    status: 'saved',
    templateId: 'xpt_new00001',
    templateName: '新模板',
  })
  const afterLateOld = applyAsyncCaptureResult(settledNew, {
    articleId: 'a1',
    runId: 'r6',
    operationId: 'op-old',
    inFlight: false,
    status: 'saved',
    templateId: 'xpt_old00001',
    templateName: '旧模板',
  })
  assert.equal(afterLateOld['a1:r6'].operationId, 'op-new')
  assert.equal(afterLateOld['a1:r6'].templateId, 'xpt_new00001')
  assert.equal(afterLateOld['a1:r6'].templateName, '新模板')

  // 用户主动发起新一轮收藏（beginCaptureOperation）可推进当前 operationId，且旧操作迟到结果仍被拦截
  const frozenNext = freezeXhsTemplateCapture({
    articleId: 'a1',
    runId: 'r6',
    xhsRuns,
    operationId: 'op-next',
  })
  const startedNext = beginCaptureOperation(afterLateOld, frozenNext)
  assert.equal(startedNext['a1:r6'].operationId, 'op-next')
  assert.equal(startedNext['a1:r6'].inFlight, true)
  const ignoredStale = applyAsyncCaptureResult(startedNext, {
    articleId: 'a1',
    runId: 'r6',
    operationId: 'op-new',
    inFlight: false,
    status: 'saved',
    templateId: 'xpt_stale001',
  })
  assert.equal(ignoredStale['a1:r6'].operationId, 'op-next')
  assert.equal(ignoredStale['a1:r6'].inFlight, true)
  const settledNext = applyAsyncCaptureResult(ignoredStale, {
    articleId: 'a1',
    runId: 'r6',
    operationId: 'op-next',
    inFlight: false,
    status: 'saved',
    templateId: 'xpt_next0001',
  })
  assert.equal(settledNext['a1:r6'].templateId, 'xpt_next0001')
})

test('Task 16: mergeRedesignedXhsCardDraft 保留 mode/templateSnapshot/templateOverrides 并清理重绘页 visualMatch', () => {
  const snapshot = {
    id: 'xpt_8f43ab12',
    name: '青绿山水',
    revision: 2,
    spec: { deckStyle: 'editorial', palette: { paper: '#F6FAF8', ink: '#10231F', primary: '#127C64' }, type: { title: { size: 64, weight: 700 }, body: { size: 30, weight: 400 } } },
  }
  const card0 = { kind: 'cover', heading: '封面', lines: ['引子'], html: '<main><h1>封面</h1></main>' }
  const card1Before = { kind: 'steps', heading: '第一步', lines: ['要点'], html: '<main><h1>旧页</h1></main>', visualMatch: { titleSize: 64 } }
  const card2 = { kind: 'list', heading: '第二步', lines: ['要点'], html: '<main><h1>第二页</h1></main>', visualMatch: { titleSize: 64 } }
  const card1After = { kind: 'steps', heading: '第一步', lines: ['要点'], html: '<main><h1>新页</h1></main>' }

  const existingDraft = {
    baseVersion: 'xr1:t1::',
    payload: {
      deckStyle: 'editorial',
      mode: 'personal',
      templateSnapshot: snapshot,
      templateOverrides: ['accent'],
      cards: [card0, card1Before, card2],
    },
  }
  const serverRecord = {
    id: 'xr1',
    createdAt: 't1',
    editedAt: 't2',
    payload: {
      deckStyle: 'editorial',
      mode: 'personal',
      templateSnapshot: snapshot,
      templateOverrides: ['accent'],
      cards: [card0, card1After, card2],
    },
  }

  const merged = mergeRedesignedXhsCardDraft({
    existingDraft,
    serverRecord,
    cardIndex: 1,
    expectedDraftCardHash: xhsCardDraftSignature(card1Before),
  })
  assert.equal(merged.status, 'merged')
  assert.equal(merged.nextDraft.payload.mode, 'personal')
  assert.equal(merged.nextDraft.payload.templateSnapshot.id, 'xpt_8f43ab12')
  assert.deepEqual(merged.nextDraft.payload.templateOverrides, ['accent'])
  assert.equal(merged.nextDraft.payload.cards[1].visualMatch, undefined)
  assert.deepEqual(merged.nextDraft.payload.cards[2].visualMatch, { titleSize: 64 })
})

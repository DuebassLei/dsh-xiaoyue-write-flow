// src/newspic-routes.js
// /wechat-studio/newspic/* 独立贴图路由模块，从 host.js 分流挂载，避免继续膨胀 host.js。
import { DERIVE_LIMITS, validateXhsPrompt } from './derive-shared.js'
import { NEWSPIC_ASSET_LIMITS } from './newspic-assets.js'
import { BrandStore } from './newspic-brand.js'
import {
  clearWorkSchedule,
  listAllWorkSchedules,
  markWorkPublished,
  setWorkSchedule,
} from './newspic-delivery.js'
import { cancelRenderJob, retryFailedPages, startRenderJob } from './newspic-jobs.js'
import { releaseCancelledPlanning, startGenerateJob } from './newspic-generate.js'
import { freezeGenerationChoices, restyleWork } from './newspic-choices.js'
import { applyOutlineRevision, planWorkOutline, undoOutlineRevision } from './newspic-plan.js'
import {
  archiveNewspicWork,
  buildLegacyOutlineCandidate,
  copyNewspicWork,
  createNewspicWork,
  deleteNewspicRun,
  deleteNewspicWork,
  getNewspicStore,
  getWork,
  listWorks,
  loadNewspicAsset,
  restoreNewspicWork,
  saveNewspicRun,
  saveNewspicWork,
  selectNewspicRun,
  hydrateNewspicInput,
  importLibraryAsset,
  uploadNewspicAsset,
} from './newspic-service.js'

export function isNewspicPath(path) {
  return path === 'newspic' || path.startsWith('newspic/')
}

// 大纲只能走 newspic/outline/revise（锁定页校验、冻结快照保护），这里不收
const CLIENT_EDITABLE_PATCH_KEYS = ['title', 'titleEdited', 'input', 'coverPreview']

function pickClientWorkPatch(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out = {}
  for (const key of CLIENT_EDITABLE_PATCH_KEYS) {
    if (Object.hasOwn(raw, key) && raw[key] !== undefined) out[key] = raw[key]
  }
  return out
}

async function handleNewspic(deps, req, res, path, url, helpers) {
  const { store } = deps
  const newspicStore = getNewspicStore(deps)
  const dataRoot = newspicStore.root ?? store.root

  if (req.method === 'GET') {
    if (path === 'newspic/list') {
      const q = url.searchParams
      const result = await listWorks({
        store,
        newspicStore,
        includeArchived: q.get('includeArchived') === '1' || q.get('includeArchived') === 'true',
        onlyArchived: q.get('onlyArchived') === '1' || q.get('onlyArchived') === 'true',
        sourceKind: q.get('sourceKind') || null,
        sourceId: q.get('sourceId') || null,
        status: q.get('status') || null,
        query: q.get('q') || '',
        sortBy: q.get('sortBy') || 'updatedAt',
        offset: Number(q.get('offset') || 0),
        limit: Number(q.get('limit') || 100),
      })
      return helpers.json(res, 200, result)
    }

    if (path === 'newspic/get') {
      const q = url.searchParams
      const workId = q.get('id') || q.get('workId') || ''
      const includeRuns = q.get('includeRuns') === '1' || q.get('includeRuns') === 'true'
      const runId = q.get('runId') || null
      const result = await getWork({ newspicStore, store, workId, includeRuns, runId })
      return helpers.json(res, 200, { ...result, pushJob: helpers.pushJobOf?.(result.work?.id ?? workId) ?? null })
    }

    if (path === 'newspic/assets') {
      const hash = String(url.searchParams.get('hash') ?? '').trim().toLowerCase()
      const asset = await loadNewspicAsset({ root: dataRoot, hash })
      res.setHeader('content-type', asset.mimeType)
      res.setHeader('cache-control', 'private, max-age=31536000, immutable')
      res.setHeader('x-content-type-options', 'nosniff')
      res.writeHead(200)
      return res.end(asset.buffer)
    }

    if (path === 'newspic/brands') {
      const brandStore = new BrandStore(dataRoot)
      return helpers.json(res, 200, await brandStore.list())
    }

    if (path === 'newspic/schedules') {
      return helpers.json(res, 200, { items: await listAllWorkSchedules(newspicStore) })
    }

    return helpers.json(res, 404, { error: '未知的贴图接口' })
  }

  if (req.method !== 'POST') {
    return helpers.json(res, 405, { error: '方法不支持' })
  }

  if (path === 'newspic/assets') {
    const buffer = await helpers.readBuffer(req, NEWSPIC_ASSET_LIMITS.maxBytes)
    const filename = url.searchParams.get('name') || req.headers?.['x-file-name'] || 'upload'
    const declaredMime = req.headers?.['content-type'] || ''
    const saved = await uploadNewspicAsset({ root: dataRoot, buffer, filename, declaredMime })
    return helpers.json(res, 200, { ok: true, asset: saved })
  }

  const body = await helpers.readJson(req)

  switch (path) {
    case 'newspic/assets/from-library':
      return helpers.json(res, 200, {
        ok: true,
        asset: await importLibraryAsset({ store, root: dataRoot, assetId: body.assetId }),
      })

    case 'newspic/create':
      return helpers.json(res, 200, await createNewspicWork({
        newspicStore,
        store,
        title: body.title,
        source: body.source ?? null,
        input: body.input ?? null,
        outline: body.outline ?? null,
      }))

    case 'newspic/save':
      return helpers.json(res, 200, await saveNewspicWork({
        newspicStore,
        store,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
        patch: pickClientWorkPatch(body.patch && typeof body.patch === 'object' ? body.patch : body),
      }))

    case 'newspic/archive':
      return helpers.json(res, 200, await archiveNewspicWork({
        newspicStore,
        store,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
      }))

    case 'newspic/restore':
      return helpers.json(res, 200, await restoreNewspicWork({
        newspicStore,
        store,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
      }))

    case 'newspic/copy':
      return helpers.json(res, 200, await copyNewspicWork({
        newspicStore,
        store,
        workId: body.workId || body.id,
        title: body.title,
      }))

    case 'newspic/delete':
      return helpers.json(res, 200, await deleteNewspicWork({
        newspicStore,
        store,
        workId: body.workId || body.id,
      }))

    case 'newspic/run/save':
      return helpers.json(res, 200, await saveNewspicRun({
        newspicStore,
        store,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
        run: body.run,
        setActive: body.setActive !== false,
      }))

    case 'newspic/run/select':
      return helpers.json(res, 200, await selectNewspicRun({
        newspicStore,
        store,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
        runId: body.runId,
      }))

    case 'newspic/run/delete':
      return helpers.json(res, 200, await deleteNewspicRun({
        newspicStore,
        store,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
        runId: body.runId,
      }))

    case 'newspic/outline/candidate':
      return helpers.json(res, 200, await buildLegacyOutlineCandidate({
        newspicStore,
        store,
        workId: body.workId || body.id,
        runId: body.runId ?? null,
      }))

    case 'newspic/plan':
      return helpers.json(res, 200, await planWorkOutline({
        newspicStore,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
        mode: body.mode || 'direct',
        requestId: body.requestId ?? null,
        sourceText: body.sourceText ?? '',
        callPlanner: deps.planNewspicOutline,
        freezeChoices: work => freezeGenerationChoices(newspicStore.root, work.input),
        hydrateInput: (work, sourceText) => hydrateNewspicInput({ store, work, sourceText }),
      }))

    case 'newspic/generate': {
      const { jobId, work } = await startGenerateJob({
        root: dataRoot,
        newspicStore,
        workId: body.workId || body.id,
        expectedRev: body.expectedRev,
        requestId: body.requestId ?? null,
        sourceText: body.sourceText ?? '',
        callPlanner: deps.planNewspicOutline,
        renderPage: deps.renderNewspicPage,
        freezeChoices: w => freezeGenerationChoices(newspicStore.root, w.input),
        hydrateInput: (w, sourceText) => hydrateNewspicInput({ store, work: w, sourceText }),
        concurrency: body.concurrency ?? 2,
        host: deps.hostLabel || 'dsh',
        ownerId: deps.ownerId ?? null,
      })
      return helpers.json(res, 200, { jobId, work })
    }

    // 旧版迁移作品：按某个版本的图卡整理出大纲，作品进入「待确认大纲」；已有大纲的作品不允许被覆盖
    case 'newspic/outline/from-run': {
      const workId = body.workId || body.id
      const { candidate } = await buildLegacyOutlineCandidate({ newspicStore, store, workId, runId: body.runId ?? null })
      const work = await newspicStore.save(workId, {
        expectedRev: body.expectedRev,
        mutate(draft) {
          if (draft.outline?.pages?.length) {
            throw Object.assign(new Error('该作品已有大纲，请直接编辑大纲'), { status: 409 })
          }
          draft.outline = applyOutlineRevision({ currentOutline: null, nextOutline: candidate }).outline
          draft.outlineUndo = null
          draft.status = 'awaiting-review'
        },
      })
      return helpers.json(res, 200, { work, outline: work.outline })
    }

    case 'newspic/outline/revise': {
      const workId = body.workId || body.id
      const work = await newspicStore.save(workId, {
        expectedRev: body.expectedRev,
        mutate(draft) {
          const revised = applyOutlineRevision({
            currentOutline: draft.outline,
            nextOutline: body.outline,
          })
          draft.outline = revised.outline
          draft.outlineUndo = revised.undoSnapshot
        },
      })
      return helpers.json(res, 200, { work, outline: work.outline })
    }

    case 'newspic/outline/undo': {
      const workId = body.workId || body.id
      const work = await newspicStore.save(workId, {
        expectedRev: body.expectedRev,
        mutate(draft) {
          const undone = undoOutlineRevision({
            currentOutline: draft.outline,
            undoSnapshot: draft.outlineUndo,
          })
          draft.outline = undone.outline
          draft.outlineUndo = null
        },
      })
      return helpers.json(res, 200, { work, outline: work.outline })
    }

    case 'newspic/render': {
      // 换风格只用于整套重新生成：按页重绘以该版本自己的大纲快照为准
      const style = body.style && typeof body.style === 'object' ? body.style : null
      if (style && body.targetPageIds) throw Object.assign(new Error('按页重绘不能换风格'), { status: 400 })
      return helpers.json(res, 200, await startRenderJob({
        root: dataRoot,
        newspicStore,
        workId: body.workId || body.id,
        runId: body.runId ?? null,
        targetPageIds: body.targetPageIds ?? null,
        cardPrompt: validateXhsPrompt(typeof body.cardPrompt === 'string' ? body.cardPrompt : '', {
          maxChars: DERIVE_LIMITS.xhs.cardPrompt,
          label: '单页重绘想法',
          status: 400,
        }),
        renderPage: deps.renderNewspicPage,
        concurrency: body.concurrency ?? 2,
        host: deps.hostLabel || 'dsh',
        ownerId: deps.ownerId ?? null,
        restyle: style ? () => restyleWork(newspicStore, body.workId || body.id, style) : null,
        // 默认后台跑、立即返回任务 ID；脚本或测试要等结果时传 wait: true
        background: body.wait !== true,
      }))
    }

    case 'newspic/retry':
      return helpers.json(res, 200, await retryFailedPages({
        root: dataRoot,
        newspicStore,
        workId: body.workId || body.id,
        renderPage: deps.renderNewspicPage,
        concurrency: body.concurrency ?? 2,
        host: deps.hostLabel || 'dsh',
        ownerId: deps.ownerId ?? null,
        background: body.wait !== true,
      }))

    case 'newspic/cancel': {
      const workId = body.workId || body.id
      const result = await cancelRenderJob({ newspicStore, workId })
      // 策划中取消：租约立即放掉，不等模型返回（旧流程已按任务 id 自查中止）
      const job = result.cancelled ? await newspicStore.readJob(workId) : null
      if (job?.phase === 'planning') releaseCancelledPlanning(workId, job.id)
      return helpers.json(res, 200, result)
    }

    case 'newspic/brands/save': {
      const brandStore = new BrandStore(dataRoot)
      const profile = await brandStore.saveProfile(body)
      return helpers.json(res, 200, { profile, ...(await brandStore.list()) })
    }

    case 'newspic/brands/delete': {
      const brandStore = new BrandStore(dataRoot)
      await brandStore.deleteProfile(body.id)
      return helpers.json(res, 200, { ok: true, ...(await brandStore.list()) })
    }

    case 'newspic/schedule/set':
      return helpers.json(res, 200, {
        work: await setWorkSchedule({
          newspicStore,
          workId: body.workId || body.id,
          expectedRev: body.expectedRev,
          runId: body.runId,
          appId: body.appId,
          at: body.at,
        }),
      })

    case 'newspic/schedule/clear':
      return helpers.json(res, 200, {
        work: await clearWorkSchedule({
          newspicStore,
          workId: body.workId || body.id,
          expectedRev: body.expectedRev,
          runId: body.runId,
          appId: body.appId,
        }),
      })

    case 'newspic/publish':
      return helpers.json(res, 200, {
        work: await markWorkPublished({
          newspicStore,
          workId: body.workId || body.id,
          expectedRev: body.expectedRev,
          runId: body.runId,
          appId: body.appId,
          at: body.at,
        }),
      })

    default:
      return helpers.json(res, 404, { error: '未知的贴图接口' })
  }
}

export async function routeNewspic(deps, req, res, path, url, helpers) {
  try {
    return await handleNewspic(deps, req, res, path, url, helpers)
  } catch (err) {
    const status = err?.status || 500
    const payload = {
      error: err?.message || '贴图操作失败',
      ...(err?.code ? { code: err.code } : {}),
      ...(err?.latest ? { latest: err.latest } : {}),
    }
    return helpers.json(res, status, payload)
  }
}

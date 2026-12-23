// dsh-xiaoyue-write-flow host 半片：/dsh-xiaoyue-write-flow/* 接口。
import { join } from 'node:path'

import { callModel, setModelOverride, setModelSlotOverrides } from './ai.js'

import { removeOrphanInlineImages } from './inline-assets.js'

import { isLibraryPath, routeLibrary } from './library-routes.js'
import { isKnowledgePath, routeKnowledge } from './knowledge-routes.js'
import { isStudioPath, routeStudio } from './studio-routes.js'
import { isArticlePath, routeArticle } from './article-routes.js'
import { isBackupPath, routeBackup } from './backup-routes.js'
import { clearGDriveAuthSession, isCloudPath, routeCloud } from './cloud-routes.js'
import { isCoverPath, routeCover } from './cover-routes.js'
import { isDerivePath, routeDerive } from './derive-routes.js'
import { isInlineDiagramPath, routeInlineDiagram } from './inline-diagram-routes.js'
import { isInsightsPath, routeInsights } from './insights-routes.js'
import { isPrepPath, routePrep } from './prep-routes.js'
import { routeRead } from './read-routes.js'
import { isSettingsPath, routeSettings } from './settings-routes.js'
import { isStylePath, routeStyle } from './style-routes.js'
import { isWechatPath, routeWechat } from './wechat-routes.js'
import { isNewspicPath, routeNewspic } from './newspic-routes.js'
import { NewspicStore } from './newspic-store.js'
import { createDefaultPageRenderer, reconcileInterruptedWorkJobs } from './newspic-jobs.js'
import { createDefaultOutlinePlanner } from './newspic-plan.js'

import { recoverStudioJobs } from './studio-store.js'

import { resetReviewCache } from './article-review.js'

import { INSIGHTS_EMPTY } from './insights.js'

import { createJobOwner, disposeJobOwner, hasAnyActiveJobLeaseSync } from './job-lease.js'
import { Pipeline } from './pipeline.js'

import { PREP_EMPTY, reconcilePrep, removeOrphanPrepAssets } from './prep.js'

import { disposeChatGPTSubLogin } from './chatgpt-sub.js'

import { readSettings } from './settings.js'

import { JsonStore, Store } from './store.js'
import { createVersionChecker } from './version.js'

import { disposeDesktopGDriveOAuth } from './cloud-gdrive-oauth.js'

import { MAX_ANALYZE_JSON, MAX_JSON, json, readBuffer, readJson } from './http-utils.js'
import { VERSION } from './plugin-meta.js'
import { getPrepStore } from './prep-view.js'
import { flushPendingAssetCleanup } from './asset-cleanup.js'
import { COVER_STYLE_TEST_JOB_TTL_MS, INLINE_STYLE_TEST_JOB_TTL_MS, MAX_COVER_STYLE_TEST_JOB_HISTORY, MAX_INLINE_STYLE_TEST_JOB_HISTORY, pruneCoverStyleTestJobs, pruneInlineStyleTestJobs } from './test-jobs.js'

import { activeCoverJob, activeDiagramJob } from './active-jobs.js'
import { activeNewspicJob, NEWSPIC_WORK_LEASE } from './wechat-jobs.js'
import { minimaxTimeoutHint } from './job-errors.js'

import { createSelectionController } from './selection.js'
import { snapshotState } from './snapshot-view.js'

export { COVER_STYLE_TEST_JOB_TTL_MS, INLINE_STYLE_TEST_JOB_TTL_MS, MAX_COVER_STYLE_TEST_JOB_HISTORY, MAX_INLINE_STYLE_TEST_JOB_HISTORY, minimaxTimeoutHint, pruneCoverStyleTestJobs, pruneInlineStyleTestJobs }
export { name } from './plugin-meta.js'

export async function route(deps, req, res) {
  const { ctx, store, pipeline, selection = null, ownerId = null } = deps
  const prepStore = getPrepStore(deps)
  const url = new URL(req.url, 'http://local')
  const path = url.pathname.replace(/^.*\/dsh-xiaoyue-write-flow\/?/, '')
  const snap = () => snapshotState(ctx, store, pipeline, prepStore, { selection, ownerId, newspicStore: deps.newspicStore ?? null })
  const ok = async () => json(res, 200, await snap())
  const get = req.method === 'GET'
  const patch = req.method === 'PATCH'
  if (!get && req.method !== 'POST' && !patch) return json(res, 405, { error: '不支持的请求方法' })
  if (patch && path !== 'prep/notes/update' && path !== 'prep/bags/update') {
    return json(res, 405, { error: '不支持的请求方法' })
  }

  if (isLibraryPath(path)) {
    return routeLibrary({ ...deps, prepStore }, req, res, path, url, {
      json, readBuffer, readJson,
      guards: {
        isCoverBusy: articleId => Boolean(activeCoverJob(store, articleId, ownerId)),
        isDiagramBusy: articleId => Boolean(activeDiagramJob(store, articleId, ownerId)),
      },
    })
  }

  if (isKnowledgePath(path)) {
    return routeKnowledge(deps, req, res, path, url, { json, readBuffer, readJson })
  }

  if (isStudioPath(path)) {
    return routeStudio({ ...deps, env: process.env }, req, res, path, url, {
      json, readBuffer, readJson,
      guards: {
        isCoverBusy: articleId => Boolean(activeCoverJob(store, articleId, ownerId)),
        isDiagramBusy: articleId => Boolean(activeDiagramJob(store, articleId, ownerId)),
      },
    })
  }

  // 其余接口按领域拆到各自的 route 模块；helpers 只保留请求级上下文，领域函数由各模块直接 import。
  const helpers = {
    json, snap, ok, prepStore, readBuffer, readJson,
    // 作品推草稿的任务和文章一样记在内存表里，键是作品 ID；作品详情带上它，画布才能显示推送进度
    pushJobOf: workId => activeNewspicJob(store, workId, ownerId, NEWSPIC_WORK_LEASE),
    readBody: () => readJson(
      req,
      path === 'cover-styles/analyze' || path === 'cover-styles/test-generate' || path === 'cover-styles/save' ||
      path === 'inline-styles/analyze' || path === 'inline-styles/test-generate' || path === 'inline-styles/save'
        ? MAX_ANALYZE_JSON
        : MAX_JSON,
    ),
  }

  if (isBackupPath(path) && req.method === 'POST') return routeBackup(deps, req, res, path, url, helpers)
  if (isCloudPath(path)) return routeCloud(deps, req, res, path, url, helpers)
  if (isNewspicPath(path)) return routeNewspic(deps, req, res, path, url, helpers)
  if (get) return routeRead(deps, req, res, path, url, helpers)
  if (isInlineDiagramPath(path)) return routeInlineDiagram(deps, req, res, path, url, helpers)
  if (isInsightsPath(path)) return routeInsights(deps, req, res, path, url, helpers)
  if (isArticlePath(path)) return routeArticle(deps, req, res, path, url, helpers)
  if (isCoverPath(path)) return routeCover(deps, req, res, path, url, helpers)
  if (isStylePath(path)) return routeStyle(deps, req, res, path, url, helpers)
  if (isPrepPath(path)) return routePrep(deps, req, res, path, url, helpers)
  if (isDerivePath(path)) return routeDerive(deps, req, res, path, url, helpers)
  if (isWechatPath(path)) return routeWechat(deps, req, res, path, url, helpers)
  if (isSettingsPath(path)) return routeSettings(deps, req, res, path, url, helpers)
  return json(res, 404, { error: '没有这个接口' })
}

/**
 * 把 Node IncomingMessage 整理成 DSH 0.2.3+ `connection.admit` 期望的请求事实：
 * headers、socket 和绝对 url（原生的 req.url 只有路径，和宿主 webserver/authorize 对齐）。
 */
export function admissionFacts(req) {
  const headers = req?.headers ?? {}
  const host = headers.host ?? 'localhost'
  const scheme = req?.socket?.encrypted === true ? 'https' : 'http'
  let url
  try {
    url = new URL(req?.url ?? '/', `${scheme}://${host}`).href
  } catch {
    url = `${scheme}://localhost/`
  }
  return { method: req?.method ?? 'GET', headers, socket: req?.socket, url }
}

function validRejectionStatus(status) {
  return Number.isInteger(status) && status >= 400 && status <= 599 ? status : 403
}

function isAuthorizedPeer(peer) {
  if (!peer || typeof peer !== 'object') return false
  if (peer.signal?.aborted === true) return false
  return peer.principal?.kind === 'owner'
}

/**
 * Web 服务不会替插件路由鉴权，每个请求都要自己过一遍 Host/Origin 和登录凭证检查。
 * 兼容 DSH 0.2.2+ 的 `connection.admit` 和旧版 DSH 的 `connection.requestRejection`。
 * 新版 Connection 分支仅在取得有效的 owner 会话身份时放行；空判定、无权身份、服务缺失或鉴权异常一律拒绝。
 */
export function requestRejection(ctx, req) {
  let connection
  try {
    connection = ctx?.get?.('connection')
  } catch {
    return 403
  }
  if (typeof connection?.admit === 'function') {
    try {
      const answer = connection.admit(admissionFacts(req))
      if (!answer || typeof answer !== 'object') return 403
      if ('rejection' in answer && answer.rejection !== undefined) {
        return validRejectionStatus(answer.rejection)
      }
      if (isAuthorizedPeer(answer.peer)) return undefined
      return 403
    } catch {
      return 403
    }
  }
  if (typeof connection?.requestRejection === 'function') {
    try {
      const status = connection.requestRejection({ headers: req?.headers ?? {} })
      if (status === undefined || status === null) return undefined
      return validRejectionStatus(status)
    } catch {
      return 403
    }
  }
  return 403
}

export function createHandler(ctx, {
  store = new Store(),
  prepStore = new JsonStore(store.root, { file: 'prep.json', empty: PREP_EMPTY }),
  fetchImpl = fetch,
  getAuthCtx,
  isolateSelection = false,
  selectionFile = null,
  isolateModel = false,
  hostLabel = 'dsh',
  saveDownload = null,
  createCloudBackend = null,
  newspicStore = new NewspicStore(store.root),
  callModelFn = callModel,
} = {}) {
  const ownerId = createJobOwner()
  const selection = createSelectionController({ isolateSelection, selectionFile })
  const pipeline = new Pipeline({ ctx, store, skillsDir: join(store.root, 'skills'), fetchImpl, hostLabel, ownerId })
  const insightsStore = new JsonStore(store.root, { file: 'insights.json', empty: INSIGHTS_EMPTY })
  const versionChecker = createVersionChecker({ currentVersion: VERSION, fetchImpl })
  const planNewspicOutline = createDefaultOutlinePlanner({ ctx, callModelFn })
  const renderNewspicPage = createDefaultPageRenderer({ ctx, root: store.root, callModelFn })
  const deps = { ctx, store, prepStore, newspicStore, pipeline, insightsStore, versionChecker, fetchImpl, selection, ownerId, hostLabel, isolateModel, saveDownload, createCloudBackend, planNewspicOutline, renderNewspicPage, callModelFn }
  const startupReady = (async () => {
    const [state] = await Promise.all([store.read(), prepStore.read(), reconcileInterruptedWorkJobs({ root: store.root, newspicStore }).catch(() => {})])
    for (const problem of [...store.problems, ...prepStore.problems]) {
      const warn = ctx.get('logger')?.warn
      if (typeof warn === 'function') warn(problem.message)
      else console.warn(problem.message)
    }
    // 其他宿主正在执行后台任务时，跳过启动期孤儿清理，避免误删进行中的素材。
    if (hasAnyActiveJobLeaseSync(store.root)) return
    // 画室：上次进程异常退出时遗留的 running 任务置为 interrupted，保留已完成图片。
    await recoverStudioJobs(store.root).catch(() => {})
    // 有稿件没加载出来时，无法判断哪些插图是孤儿，宁可不清。
    if (!store.problems.length) {
      await removeOrphanInlineImages(store.root, state.articles)
      await flushPendingAssetCleanup(store, prepStore)
    }
    if (!store.problems.length && !prepStore.problems.length) {
      await reconcilePrep(prepStore, store)
      const latestPrep = await prepStore.read()
      await removeOrphanPrepAssets(store.root, latestPrep, state.articles)
    }
  })().catch(() => {})
  // 启动时恢复用户在插件里选过的模型
  if (!isolateModel) {
    readSettings(store.root).then(saved => {
      setModelOverride(saved.model)
      setModelSlotOverrides(saved.modelSlots)
    }).catch(() => {})
  }
  // 桌面端自定义模型接入：把 settings.json 里保存的配置灌进独立 CLI 上下文。
  // 插件宿主模式（llm 服务来自宿主）时跳过，避免覆盖宿主自己的模型。
  const standaloneLlm = ctx.get('llm')
  const applyStandaloneLlmConfig = settings => {
    if (typeof standaloneLlm?.setConfig !== 'function') return
    standaloneLlm.setConfig({ apiKey: settings.llmApiKey, baseUrl: settings.llmBaseUrl, model: settings.llmModel })
  }
  readSettings(store.root).then(applyStandaloneLlmConfig).catch(() => {})
  const handler = async (req, res) => {
    await startupReady
    try {
      const rejection = requestRejection(getAuthCtx ? getAuthCtx() : ctx, req)
      if (rejection) return json(res, rejection, { error: '未授权' })
      await route(deps, req, res)
    } catch (err) {
      if (res.headersSent) return res.end()
      json(res, err.status || 500, { error: err.message, ...(err.code ? { code: err.code } : {}) })
    }
  }
  handler.resetReview = () => {
    insightsStore.reset()
    deps.legacyLessons?.reset()
    resetReviewCache(store)
  }
  handler.dispose = () => {
    disposeJobOwner(ownerId)
    clearGDriveAuthSession(store.root)
    void disposeChatGPTSubLogin().catch(() => {})
    void disposeDesktopGDriveOAuth().catch(() => {})
  }
  return handler
}


export default {
  inject: ['webServer', 'connection'],
  apply(ctx) {
    // DSH 0.2.3+ 的 `connection.admit` 会经由调用方 ctx 读取 `connection.authentication`。
    // 用可选子作用域声明该依赖：旧宿主（< 0.2.3）没有此服务时不影响插件挂载，新宿主提供后自动切过去。
    let authCtx
    if (typeof ctx.inject === 'function') {
      ctx.effect(() => {
        const scope = ctx.inject(['connection', 'connection.authentication'], loginCtx => {
          authCtx = loginCtx
          return () => {
            if (authCtx === loginCtx) authCtx = undefined
          }
        })
        return () => {
          authCtx = undefined
          void Promise.resolve(scope?.dispose?.()).catch(() => {})
        }
      }, 'dsh-xiaoyue-write-flow: connection.authentication scope')
    }
    const handler = createHandler(ctx, { getAuthCtx: () => authCtx ?? ctx })
    ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: '/dsh-xiaoyue-write-flow', handler }), 'dsh-xiaoyue-write-flow: /dsh-xiaoyue-write-flow routes')
  },
}

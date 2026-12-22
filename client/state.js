// 浏览器侧的状态：Host 状态的本地镜像，加上只属于界面的视图、弹窗等。
import React from 'react'
import { DERIVE_LIMITS, validateXhsPrompt } from '../src/derive-shared.js'
import { isNewerRelease } from '../src/version.js'
import { normalizeUiPalette, normalizeUiSkin } from '../src/ui-skin-shared.js'
import { homeInsightsSource, readsByDraft } from './draft-home-model.js'
import { deriveDraftKey, mergeRedesignedXhsCardDraft, xhsCardDraftSignature } from './derive-draft-model.js'
import { applyTestJobToDraft } from './custom-cover-style-model.js'
import { applyInlineTestJobToDraft } from './custom-inline-style-model.js'
import { checkStartupCloudStatus, executeCloudBannerAction, getActiveCloudApi } from './cloud-sync-model.js'
import { apiUrl, getApiTransport } from './runtime.js'
import { readCachedUiPalette, readCachedUiSkin, writeCachedUiPalette, writeCachedUiSkin } from './ui-skin.js'
import { readCachedMpAccountId, writeCachedMpAccountId } from './mp-account-cache.js'
import { pickMpAccountId } from './mp-account-model.js'
import { workScheduleRequest } from './schedule-entry.js'

export function countCurrentParagraphDrafts(blocks, drafts) {
  return blocks.filter(block => drafts.has(block.id)).length
}

let snap = { data: null, error: null, view: 'paper', paperHome: true, dialog: null, confirmDialog: null, manualCopy: null, colophonModal: null, toast: null, editing: null, layout: null, deriveDrafts: {}, dismissedXhsErrors: {}, pending: null, chatOpen: true, chatDraftSeed: null, bannerTried: {}, module: 'paper', skills: null, style: null, styleWizardStep: 1, styleWizardReturnTo: null, styleWizardManual: false, styleWizardEditId: null, newDialogDraft: null, settings: null, update: null, cloudBanner: null, cloudBannerDismissed: false, cloudBannerBusy: false, cloudStatus: null, cloudSyncResult: null, cloudPendingAction: null, insights: null, insightsRange: 'all', insightsError: null, insightsRulePreview: null, svgCardCandidate: null, coverStyles: null, customCoverWizard: { open: false, mode: 'create', styleId: null, returnTo: null, draftSession: null }, selectedCoverStyleId: null, inlineStyles: null, customInlineWizard: { open: false, mode: 'create', styleId: null, returnTo: null, diagramId: null, draftSession: null }, selectedInlineStyleId: null, xhsTemplates: null, xhsTemplateCaptures: {}, prep: null, activeBagId: null, prepLocateNoteId: null, quickCaptureOpen: false, scheduleLocateId: null, sideTabSeed: null, insightsOpen: null, newspicWorks: [], newspicTotal: 0, newspicLoading: false, activeWorkId: null, activeWork: null, activeWorkRuns: [], activeWorkPushJob: null, newspicReturnFilter: null, newspicComposerDraftId: null }
const listeners = new Set()
snap.uiSkin = readCachedUiSkin()
snap.uiPalette = readCachedUiPalette()
snap.mpAccountId = readCachedMpAccountId()
let timer = null
let stateRequest = 0
let lastSyncedSvgDraftId = null



export function getState() {
  return snap
}

export function setState(patch) {
  snap = { ...snap, ...(typeof patch === 'function' ? patch(snap) : patch) }
  listeners.forEach(fn => fn())
}

export function useStudio(selector) {
  return React.useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn) }, () => selector(snap))
}

/**
 * 发布用的公众号账号：优先沿用上次选择，其次默认账号，再退回第一个可用账号。
 * 返回 { id, account, accounts }；没有配置账号时 id 为空串。
 */
export function getMpSelection() {
  const accounts = snap.settings?.mpAccounts ?? snap.data?.mpAccounts ?? []
  const defaultId = snap.settings?.mpDefaultId ?? snap.data?.mpDefaultId ?? ''
  const id = pickMpAccountId(accounts, { preferredId: snap.mpAccountId, defaultId })
  return { id, account: accounts.find(account => account.id === id) ?? null, accounts }
}

export function useMpSelection() {
  return React.useSyncExternalStore(
    fn => { listeners.add(fn); return () => listeners.delete(fn) },
    () => {
      const accounts = snap.settings?.mpAccounts ?? snap.data?.mpAccounts ?? []
      const defaultId = snap.settings?.mpDefaultId ?? snap.data?.mpDefaultId ?? ''
      return pickMpAccountId(accounts, { preferredId: snap.mpAccountId, defaultId })
    },
  )
}

/** 记住用户这次选的公众号账号（只缓存 id）。 */
export function selectMpAccount(id) {
  const next = typeof id === 'string' ? id : ''
  if (snap.mpAccountId === next) return
  writeCachedMpAccountId(next)
  setState({ mpAccountId: next })
}

export function visibleXhsError(article, dismissedErrors = {}) {
  if (!article?.xhsError || dismissedErrors[article.id] === article.xhsError) return null
  return article.xhsError
}

export function dismissXhsError(articleId, error) {
  if (!error) return
  setState(s => s.dismissedXhsErrors[articleId] === error ? s : {
    dismissedXhsErrors: { ...s.dismissedXhsErrors, [articleId]: error },
  })
}

export function resetXhsErrorDismissal(articleId) {
  setState(s => {
    if (!Object.hasOwn(s.dismissedXhsErrors, articleId)) return s
    const dismissedXhsErrors = { ...s.dismissedXhsErrors }
    delete dismissedXhsErrors[articleId]
    return { dismissedXhsErrors }
  })
}

export function toast(text, error = false) {
  const item = { text, error, at: Date.now() }
  setState({ toast: item })
  setTimeout(() => { if (snap.toast === item) setState({ toast: null }) }, error ? 6000 : 2600)
}

// 用户点击触发的操作出错时弹提示：按钮回调里 void 掉的 Promise 被拒绝时，界面上什么都不显示
export function withErrorToast(fn, fallback = '操作失败，请重试') {
  return async (...args) => {
    try {
      return await fn(...args)
    } catch (err) {
      toast(err?.message || fallback, true)
      return undefined
    }
  }
}

export function confirmAction(message, { title = '请确认', confirmText = '确定', cancelText = '取消', danger = false } = {}) {
  // 统一走自绘弹窗：原生 window.confirm 在 dsh 桌面壳里样式原始且长文案会被截断
  const text = String(message || '')
  return new Promise(resolve => {
    const prev = snap.confirmDialog
    if (prev?.resolve) prev.resolve(false)
    const finish = accepted => {
      if (snap.confirmDialog?.resolve === finish) setState({ confirmDialog: null })
      resolve(Boolean(accepted))
    }
    setState({
      confirmDialog: { title, message: text, confirmText, cancelText, danger, resolve: finish },
    })
  })
}

export async function request(path, options) {
  const transport = getApiTransport()
  if (transport) return transport(path, options)
  const res = await fetch(apiUrl(path), options)
  let body = null
  try {
    body = await res.json()
  } catch {
    // 不是 JSON 时按状态码报错
  }
  if (!res.ok) {
    const error = new Error(body?.error || `请求失败（${res.status}）`)
    error.status = res.status
    if (body?.code) error.code = body.code
    if (body?.activeJobId) error.activeJobId = body.activeJobId
    if (body?.currentRevision != null) error.currentRevision = body.currentRevision
    if (body?.preview) error.preview = body.preview
    throw error
  }
  return body
}

export function postJson(path, body, options = {}) {
  return request(path, { ...options, method: 'POST', headers: { 'content-type': 'application/json', ...(options.headers ?? {}) }, body: JSON.stringify(body) })
}

const bodyKey = (current, brand) => (current ? [current.id, current.title, current.banner?.style, current.banner?.at, current.followCard, current.endMark, current.imageFrame, current.layoutPreferences?.color ?? '', brand?.author, brand?.slogan, ...current.blocks.map(b => b.text)].join('\u0001') : '')

export function loadRevisions(id, signal) {
  return request(`revisions?${new URLSearchParams({ id })}`, { signal })
}

// 备稿 · 热点选题：目录（分类与平台白名单）和单平台热榜都只访问本机服务端固定上游。
export function loadHotCatalog(signal) {
  return request('prep/hot', signal ? { signal } : undefined)
}

export function loadHotSource(sourceId, { region, refresh = false, signal } = {}) {
  const params = new URLSearchParams({ source: sourceId })
  if (region) params.set('region', region)
  if (refresh) params.set('refresh', '1')
  return request(`prep/hot?${params}`, signal ? { signal } : undefined)
}

export function loadTopicRadar(items) {
  return postJson('prep/radar', { items })
}

function pruneDeriveDrafts(drafts, articles) {
  if (!drafts || !Object.keys(drafts).length) return drafts
  const alive = new Set((articles ?? []).map(a => a.id))
  let changed = false
  const next = {}
  for (const [key, entry] of Object.entries(drafts)) {
    const articleId = key.split(':')[0]
    if (alive.has(articleId)) next[key] = entry
    else changed = true
  }
  return changed ? next : drafts
}

function readAppearance(data) {
  const uiSkin = data.uiSkin === undefined ? snap.uiSkin : normalizeUiSkin(data.uiSkin)
  if (uiSkin !== snap.uiSkin) writeCachedUiSkin(uiSkin)
  const uiPalette = data.uiPalette === undefined ? snap.uiPalette : normalizeUiPalette(data.uiPalette)
  if (uiPalette !== snap.uiPalette) writeCachedUiPalette(uiPalette)
  return { uiSkin, uiPalette }
}

function accept(data) {
  stateRequest += 1
  const prevCurrent = snap.data?.current
  const current = data.current
  // 正文变了，之前排好的版式就过期了
  const layout = snap.layout?.key === bodyKey(current, data.brand) ? snap.layout : null
  const deriveDrafts = pruneDeriveDrafts(snap.deriveDrafts, data.articles)
  const incomingSvgDraft = current?.svgCardDraft
  let nextSvgCardCandidate
  if (incomingSvgDraft?.draftId && incomingSvgDraft.draftId !== lastSyncedSvgDraftId) {
    lastSyncedSvgDraftId = incomingSvgDraft.draftId
    const operationId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `svg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    nextSvgCardCandidate = { ...incomingSvgDraft, operationId }
  }
  setState({
    data,
    ...readAppearance(data),
    error: null,
    layout,
    deriveDrafts,
    ...(nextSvgCardCandidate ? { svgCardCandidate: nextSvgCardCandidate } : {}),
  })
  if (prevCurrent && current && prevCurrent.id === current.id && prevCurrent.xhsJob && !current.xhsJob) {
    if (current.xhsError) resetXhsErrorDismissal(current.id)
    if (current.xhsError) toast(current.xhsError, true)
    else if (current.derivatives?.some(d => d.platform === 'xhs')) toast('图卡已全部精绘完成')
  }
  clearTimeout(timer)
  const draftRunning = current?.draftJob?.status === 'running' || current?.newspicJob?.status === 'running'
  if (current?.job || current?.coverJob || current?.inlineDiagramJob || current?.xhsJob || current?.imageImport?.total || draftRunning) {
    timer = setTimeout(refresh, draftRunning ? 280 : current?.xhsJob ? 400 : 900)
  }
}

export function previewMarkdownReimport(body) {
  return postJson('articles/reimport/preview', body)
}

export async function reimportMarkdown(body) {
  const data = await postJson('articles/reimport', body)
  accept(data)
  return data
}

export async function replaceArticleText(body) {
  const owner = beginPending('block/replace-all')
  try {
    const data = await postJson('block/replace-all', { id: snap.data?.current?.id, ...body })
    accept(data)
    return data.replaced ?? { count: 0, blocks: 0 }
  } catch (err) {
    toast(err.message, true)
    return null
  } finally {
    endPending(owner)
  }
}

// 后台同步让正在进行的主动刷新和面板操作优先，旧响应不推进版本。
export async function syncArticleChanges(revision, isActive) {
  const sequence = stateRequest
  const query = revision === undefined ? '' : `?since=${encodeURIComponent(revision)}`
  const result = await request(`state/changes${query}`)
  if (!isActive() || sequence !== stateRequest) return revision
  if (result.data) accept(result.data)
  return result.revision
}

export async function refresh() {
  const sequence = ++stateRequest
  try {
    const data = await request('state')
    if (sequence === stateRequest) accept(data)
  } catch (err) {
    if (sequence !== stateRequest) return
    setState({ error: err.message })
    clearTimeout(timer)
    timer = setTimeout(refresh, 4000)
  }
}

/** 发一个修改请求，返回是否成功。失败时弹提示，不抛出。 */
export async function act(path, body = {}, { quiet = false } = {}) {
  const data = await actResult(path, body, { quiet })
  return Boolean(data)
}

/**
 * 进行中的写操作登记表。pending 是单一展示值，但多个操作可能并发：
 * 用 owner 标记归属，操作结束时只摘掉自己那一条，并回落到最后一个仍在进行中的操作，
 * 避免先发起的慢操作被后发起的快操作提前清掉 loading 态。
 */
const pendingOwners = new Map()

function beginPending(path) {
  const owner = Symbol('pending-owner')
  pendingOwners.set(owner, path)
  setState({ pending: path })
  return owner
}

function endPending(owner) {
  if (!pendingOwners.delete(owner)) return
  const latest = Array.from(pendingOwners.values()).pop()
  setState({ pending: latest ?? null })
}

export async function actResult(path, body = {}, { quiet = false } = {}) {
  const requestBody = { id: snap.data?.current?.id, ...body }
  const owner = beginPending(path)
  try {
    const data = await request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(requestBody) })
    if (Array.isArray(data.warnings) && data.warnings.length) toast(data.warnings.join('\n'))
    accept(data)
    return data
  } catch (err) {
    if (!quiet) toast(err.message, true)
    if (err?.status === 409) void refresh()
    return null
  } finally {
    endPending(owner)
  }
}

/** 永久删除已归档稿件，并区分稿件删除与附件清理结果。 */
export async function deleteArticle(id) {
  const owner = beginPending('articles/delete')
  try {
    const data = await request('articles/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    accept(data)
    return {
      ok: true,
      assetCleanup: data.assetCleanup ?? { ok: true, failedCount: 0, pendingCount: data.pendingAssetCleanupCount ?? 0 },
      warnings: Array.isArray(data.warnings) ? data.warnings : [],
    }
  } catch (err) {
    toast(err.message, true)
    return { ok: false, assetCleanup: null, warnings: [] }
  } finally {
    endPending(owner)
  }
}

/** 批量永久删除已归档稿件，并区分稿件删除与附件清理结果。 */
export async function deleteArchivedMany(ids) {
  const owner = beginPending('articles/delete-batch')
  try {
    const data = await request('articles/delete-batch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids }),
    })
    accept(data)
    return {
      ok: true,
      deletedIds: Array.isArray(data.deletedIds) ? data.deletedIds : ids,
      assetCleanup: data.assetCleanup ?? { ok: true, failedCount: 0, pendingCount: data.pendingAssetCleanupCount ?? 0 },
      warnings: Array.isArray(data.warnings) ? data.warnings : [],
    }
  } catch (err) {
    toast(err.message, true)
    return { ok: false, deletedIds: [], assetCleanup: null, warnings: [] }
  } finally {
    endPending(owner)
  }
}

/** 重试清理此前删除稿件时残留的附件文件。 */
export async function retryAssetCleanup() {
  const owner = beginPending('assets/cleanup')
  try {
    const data = await request('assets/cleanup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    accept(data)
    return {
      ok: true,
      assetCleanup: data.assetCleanup ?? { ok: true, remainingCount: 0, pendingCount: 0 },
      warnings: Array.isArray(data.warnings) ? data.warnings : [],
    }
  } catch (err) {
    toast(err.message, true)
    return { ok: false, assetCleanup: null, warnings: [] }
  } finally {
    endPending(owner)
  }
}

let viewWrite = Promise.resolve()

export function rememberArticleView(id, view) {
  viewWrite = viewWrite.then(() => saveArticleView(id, view))
  return viewWrite
}

async function saveArticleView(id, view) {
  try {
    await request('articles/view', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, view }),
    })
    setState(s => s.data ? { data: { ...s.data, articles: s.data.articles.map(item =>
      item.id === id ? { ...item, lastView: view } : item) } } : {})
  } catch (err) {
    toast(err.message, true)
  }
}

export async function uploadReport(file) {
  if (!file) return
  const owner = beginPending('zhuque/report')
  try {
    accept(await request(`zhuque/report?id=${encodeURIComponent(snap.data.current.id)}`, { method: 'POST', headers: { 'content-type': 'application/pdf' }, body: file }))
  } catch (err) {
    toast(err.message, true)
  } finally {
    endPending(owner)
  }
}

export async function uploadImage(file, articleId = snap.data?.current?.id) {
  const { url } = await request(`images/upload?id=${encodeURIComponent(articleId)}`, {
    method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file,
  })
  return url
}

export async function loadLibrary({ quiet = false } = {}) {
  if (!quiet && snap.libraryError) setState({ libraryError: null })
  try {
    const library = await request('library')
    setState({ library, libraryError: null })
    return library
  } catch (err) {
    setState({ libraryError: err.message })
    if (!quiet) toast(err.message, true)
    return null
  }
}

export async function libraryPost(path, body = {}) {
  setState({ libraryPending: path })
  try {
    const library = await postJson(path, body)
    setState({ library })
    return library
  } catch (err) {
    toast(err.message, true)
    return null
  } finally {
    setState({ libraryPending: null })
  }
}

export async function uploadLibraryImage(blob, params = {}) {
  const nextParams = { ...params }
  if ((nextParams.origin ?? 'upload') === 'upload' && nextParams.title == null && typeof blob?.name === 'string' && blob.name.trim()) {
    nextParams.title = blob.name
  }
  const query = new URLSearchParams(Object.entries(nextParams).filter(([, value]) => value != null && value !== ''))
  try {
    const library = await request(`library/upload?${query}`, {
      method: 'POST', headers: { 'content-type': blob.type || 'image/png' }, body: blob,
    })
    setState({ library })
    return library
  } catch (err) {
    toast(err.message, true)
    return null
  }
}

export async function requestLibraryBlocks(articleId) {
  try {
    const { blocks } = await request(`library/blocks?${new URLSearchParams({ id: articleId })}`)
    return Array.isArray(blocks) ? blocks : []
  } catch (err) {
    toast(err.message, true)
    return []
  }
}

export async function requestLibraryJobMask(jobId) {
  try {
    const { mask } = await request(`library/job-mask?${new URLSearchParams({ id: jobId })}`)
    return typeof mask === 'string' && mask ? mask : null
  } catch (err) {
    toast(err.message, true)
    return null
  }
}

export async function uploadPortrait(file) {
  const { url } = await request('settings/portrait', {
    method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file,
  })
  return url
}

export async function copyText(text, done, { onFail } = {}) {
  let ok = false
  try {
    await navigator.clipboard.writeText(text)
    ok = true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.cssText = 'position:fixed;opacity:0;left:-999px'
    document.body.appendChild(area)
    area.select()
    try { ok = document.execCommand('copy') } catch { ok = false }
    area.remove()
  }
  if (!ok && onFail) onFail()
  else toast(ok ? done : '浏览器没让写剪贴板，请手动复制', !ok)
  return ok
}

export async function copyRichText(html, done = '已复制动画卡片', { onFail } = {}) {
  const plain = html.replace(/<[^>]+>/g, '')
  let ok = false
  const legacy = event => {
    event.clipboardData.setData('text/html', html)
    event.clipboardData.setData('text/plain', plain)
    event.preventDefault()
    ok = true
  }
  document.addEventListener('copy', legacy)
  try { ok = document.execCommand('copy') && ok } catch { ok = false }
  document.removeEventListener('copy', legacy)
  if (!ok && navigator.clipboard && window.ClipboardItem) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plain], { type: 'text/plain' }),
      })])
      ok = true
    } catch {}
  }
  if (!ok && onFail) onFail()
  else toast(ok ? done : '浏览器没让写剪贴板，请在排版预览中复制', !ok)
  return ok
}

export async function copyDetectionText() {
  try {
    const { text } = await request(`detection-text?id=${encodeURIComponent(snap.data.current.id)}`)
    await copyText(text, `已复制检测文本（${text.length} 字），贴到朱雀去检测`)
  } catch (err) {
    toast(err.message, true)
  }
}

export async function copyMarkdown() {
  try {
    const { markdown } = await request(`markdown?id=${encodeURIComponent(snap.data.current.id)}`)
    await copyText(markdown, '已复制 Markdown')
  } catch (err) {
    toast(err.message, true)
  }
}

export function loadPortableMarkdown(id, target = 'blog', signal) {
  return request(`derive/markdown?${new URLSearchParams({ id, target })}`, signal ? { signal } : undefined)
}

export function setDeriveDraft(articleId, platform, entry, runId = '') {
  if (!articleId || !platform) return
  const key = deriveDraftKey(articleId, platform, runId)
  setState(s => ({
    deriveDrafts: { ...s.deriveDrafts, [key]: entry },
  }))
}

export function clearDeriveDraft(articleId, platform, runId = '') {
  if (!articleId || !platform) return
  const key = deriveDraftKey(articleId, platform, runId)
  setState(s => {
    if (!Object.hasOwn(s.deriveDrafts, key)) return s
    const next = { ...s.deriveDrafts }
    delete next[key]
    return { deriveDrafts: next }
  })
}

export function clearPlatformDeriveDrafts(articleId, platform) {
  if (!articleId || !platform) return
  const exact = `${articleId}:${platform}`
  const prefix = `${exact}:`
  setState(s => {
    const keys = Object.keys(s.deriveDrafts).filter(k => k === exact || k.startsWith(prefix))
    if (!keys.length) return s
    const next = { ...s.deriveDrafts }
    for (const k of keys) delete next[k]
    return { deriveDrafts: next }
  })
}

export function clearArticleDeriveDrafts(articleId) {
  if (!articleId) return
  const prefix = `${articleId}:`
  setState(s => {
    const keys = Object.keys(s.deriveDrafts).filter(k => k.startsWith(prefix))
    if (!keys.length) return s
    const next = { ...s.deriveDrafts }
    for (const k of keys) delete next[k]
    return { deriveDrafts: next }
  })
}

export async function generateDerivative({
  id,
  platform,
  variant,
  mode = null,
  templateId = '',
  templateRevision = null,
  designPrompt = '',
  referenceImages = [],
  confirmOverwrite = false,
  runId = '',
  target = 'toutiao',
}) {
  const targetId = id ?? snap.data?.current?.id
  let cleanDesignPrompt = ''
  if (platform === 'xhs') {
    try {
      cleanDesignPrompt = validateXhsPrompt(designPrompt, {
        maxChars: DERIVE_LIMITS.xhs.designPrompt,
        label: '整套设计提示词',
        status: 400,
      })
    } catch (err) {
      toast(err.message, true)
      return { ok: false }
    }
  }
  const activeRunId = runId || (platform === 'xhs'
    ? (snap.data?.current?.derivatives?.find(item => item.platform === 'xhs')?.id ?? '')
    : '')
  if (platform === 'xhs') resetXhsErrorDismissal(targetId)
  const owner = beginPending(`derive/${platform}`)
  try {
    const cleanRefs = Array.isArray(referenceImages)
      ? referenceImages.filter(Boolean).slice(0, DERIVE_LIMITS.xhs.referenceImages)
      : []
    const data = await postJson('derive/generate', {
      id: targetId,
      platform,
      variant,
      ...(platform === 'xhs'
        ? {
          designPrompt: cleanDesignPrompt,
          ...(mode ? { mode } : {}),
          ...(templateId ? { templateId } : {}),
          ...(templateRevision != null ? { templateRevision } : {}),
          ...(cleanRefs.length ? { referenceImages: cleanRefs } : {}),
          async: true,
        }
        : {}),
      ...(platform === 'article' ? { target } : {}),
      confirmOverwrite,
    })
    clearDeriveDraft(targetId, platform, activeRunId)
    accept(data)
    return { ok: true }
  } catch (err) {
    if (err.status === 409 && err.code === 'edited') {
      return { ok: false, needsConfirm: true }
    }
    if (err.status === 409 && err.code === 'template_revision_conflict') {
      void loadXhsTemplates()
    }
    toast(err.message, true)
    return { ok: false, code: err.code || null, currentRevision: err.currentRevision ?? null }
  } finally {
    endPending(owner)
  }
}

export async function redesignXhsCard({
  styleReferenceIndex = null,
  repairOnly = false,
  id,
  cardIndex,
  cardPrompt = '',
  referenceImages = [],
  baseCardHash = '',
  expectedDraftCardHash = '',
  runId = '',
}) {
  const targetId = id ?? snap.data?.current?.id
  let cleanCardPrompt = ''
  try {
    cleanCardPrompt = validateXhsPrompt(cardPrompt, {
      maxChars: DERIVE_LIMITS.xhs.cardPrompt,
      label: '单页重绘提示词',
      status: 400,
    })
  } catch (err) {
    toast(err.message, true)
    return { ok: false }
  }
  const activeRunId = runId || (snap.data?.current?.derivatives?.find(item => item.platform === 'xhs')?.id ?? '')
  const key = deriveDraftKey(targetId, 'xhs', activeRunId)
  const startDraftCard = snap.deriveDrafts?.[key]?.payload?.cards?.[cardIndex] ?? null
  const capturedDraftHash = expectedDraftCardHash || xhsCardDraftSignature(startDraftCard)
  const cleanRefs = Array.isArray(referenceImages) ? referenceImages.filter(Boolean).slice(0, 2) : []
  const owner = beginPending(`derive/xhs/card/${cardIndex}`)
  try {
    const data = await postJson('derive/redesign-card', {
      ...(repairOnly ? { repairOnly, runId: activeRunId } : {}),
      id: targetId,
      cardIndex,
      ...(Number.isInteger(styleReferenceIndex) ? { styleReferenceIndex } : {}),
      cardPrompt: cleanCardPrompt,
      ...(cleanRefs.length ? { referenceImages: cleanRefs } : {}),
      baseCardHash: String(baseCardHash ?? ''),
    })
    const serverRecord = data.current?.derivatives?.find(item => item.platform === 'xhs') ?? null
    const existingDraft = snap.deriveDrafts?.[key]
    accept(data)
    const merged = mergeRedesignedXhsCardDraft({
      existingDraft,
      serverRecord,
      cardIndex,
      expectedDraftCardHash: capturedDraftHash,
    })
    if (merged.status === 'merged' && merged.nextDraft) {
      setDeriveDraft(targetId, 'xhs', merged.nextDraft, serverRecord?.id ?? activeRunId)
    }
    return {
      ok: true,
      card: merged.serverCard,
      localChanged: merged.status === 'local-changed',
    }
  } catch (err) {
    if (err.status === 409 && err.code === 'card_conflict') {
      toast(err.message || '该页卡片在重设计期间已有变动，请刷新后重试。', true)
      return { ok: false, conflict: true }
    }
    toast(err.message, true)
    return { ok: false }
  } finally {
    endPending(owner)
  }
}

export async function saveDerivative({ id, platform, payload, runId = '' }) {
  const targetId = id ?? snap.data?.current?.id
  const activeRunId = runId || (platform === 'xhs'
    ? (snap.data?.current?.derivatives?.find(item => item.platform === 'xhs')?.id ?? '')
    : '')
  const ok = await act('derive/update', {
    id: targetId,
    platform,
    payload,
    ...(activeRunId ? { runId: activeRunId } : {}),
  })
  if (ok) clearDeriveDraft(targetId, platform, activeRunId)
  return ok
}

export async function startWechatNewspicDraft(zipBlob, { id, workId, accountId = '' } = {}) {
  const targetId = id ?? snap.data?.current?.id
  const params = new URLSearchParams()
  if (workId) params.set('workId', workId)
  else if (targetId) params.set('id', targetId)
  if (accountId) params.set('accountId', accountId)
  const query = params.toString() ? `?${params.toString()}` : ''
  const owner = beginPending('wechat/newspic/start')
  try {
    const data = await request(`wechat/newspic/start${query}`, {
      method: 'POST',
      headers: { 'content-type': 'application/zip' },
      body: zipBlob,
    })
    accept(data)
    // 独立作品的推送进度挂在作品详情上：立刻拉一次，画布马上显示「推送中」，之后由画布轮询到结束
    if (workId && snap.activeWorkId === workId) await openNewspicWork(workId).catch(() => {})
    return { ok: true, jobId: data?.jobId ?? null }
  } catch (err) {
    toast(err.message || '推送公众号贴图草稿失败', true)
    return { ok: false, error: err.message || '推送公众号贴图草稿失败' }
  } finally {
    endPending(owner)
  }
}

// 排期页上的贴图作品条目：改期 / 取消 / 标记已发走作品接口，成功后重拉快照刷新排期列表
export async function workScheduleAct(kind, entry, extra = {}) {
  const req = workScheduleRequest(kind, entry, extra)
  if (!req) return false
  const owner = beginPending(req.path)
  try {
    await request(req.path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req.body) })
    await refresh()
    return true
  } catch (err) {
    toast(err.message || '操作失败', true)
    return false
  } finally {
    endPending(owner)
  }
}

export function dismissWechatNewspicDraft({ id, jobId } = {}) {
  const targetId = id ?? snap.data?.current?.id
  if (!targetId) return Promise.resolve(null)
  return act('wechat/newspic/dismiss', { id: targetId, ...(jobId ? { jobId } : {}) }, { quiet: true })
    .then(ok => {
      if (snap.activeWorkId === targetId) setState({ activeWorkPushJob: null })
      return ok
    })
}

// ===== 独立贴图作品体系 actions =====

export async function loadNewspicWorks(params = {}) {
  const q = new URLSearchParams()
  if (params.includeArchived) q.set('includeArchived', '1')
  if (params.onlyArchived) q.set('onlyArchived', '1')
  if (params.sourceKind) q.set('sourceKind', params.sourceKind)
  if (params.sourceId) q.set('sourceId', params.sourceId)
  if (params.status) q.set('status', params.status)
  if (params.query) q.set('q', params.query)
  if (params.sortBy) q.set('sortBy', params.sortBy)
  // 接口单页最多 500 条：首页按全量在前端筛选排序，超出时分页拉全，不能悄悄截断
  q.set('limit', '500')
  setState({ newspicLoading: true })
  try {
    const items = []
    let total = 0
    do {
      q.set('offset', String(items.length))
      const res = await request(`newspic/list?${q.toString()}`)
      const page = res.items ?? []
      total = res.total ?? 0
      items.push(...page)
      if (!page.length) break
    } while (items.length < total)
    setState({ newspicWorks: items, newspicTotal: total, newspicLoading: false })
    return { items, total }
  } catch (err) {
    setState({ newspicLoading: false, error: err.message })
    throw err
  }
}

export async function openNewspicWork(workId, { includeRuns = true } = {}) {
  if (!workId) {
    setState({ activeWorkId: null, activeWork: null, activeWorkRuns: [], activeWorkPushJob: null })
    return null
  }
  const q = new URLSearchParams({ id: workId, ...(includeRuns ? { includeRuns: '1' } : {}) })
  const res = await request(`newspic/get?${q.toString()}`)
  setState({
    activeWorkId: res.work?.id ?? workId,
    activeWork: res.work ?? null,
    activeWorkRuns: res.runs ?? [],
    activeWorkPushJob: res.pushJob ?? null,
  })
  return res
}

// 只取作品详情，不动 activeWork（不触发首页路由），给创作台接回草稿用
export async function fetchNewspicWorkDetail(workId) {
  if (!workId) return null
  const q = new URLSearchParams({ id: workId })
  return request(`newspic/get?${q.toString()}`)
}

const newspicPreviewCache = new Map()
const newspicPreviewInflight = new Map()
const newspicPreviewQueue = []
let newspicPreviewActive = 0
const NEWSPIC_PREVIEW_CONCURRENCY = 3

function pumpNewspicPreviewQueue() {
  while (newspicPreviewActive < NEWSPIC_PREVIEW_CONCURRENCY && newspicPreviewQueue.length) {
    const job = newspicPreviewQueue.shift()
    newspicPreviewActive += 1
    job.run().finally(() => {
      newspicPreviewActive -= 1
      pumpNewspicPreviewQueue()
    })
  }
}

// 只读取作品本身（不切换当前作品）：一稿多发「已移到贴图」提示页用
export async function fetchNewspicWorkBrief(workId) {
  const res = await request(`newspic/get?${new URLSearchParams({ id: workId }).toString()}`)
  return res?.work ?? null
}

export function fetchNewspicRunPreview(workId, runId, updatedAt = '') {
  if (!workId || !runId) return Promise.resolve(null)
  const key = `${workId}:${runId}:${updatedAt || ''}`
  if (newspicPreviewCache.has(key)) return Promise.resolve(newspicPreviewCache.get(key))
  if (newspicPreviewInflight.has(key)) return newspicPreviewInflight.get(key)
  const promise = new Promise(resolve => {
    newspicPreviewQueue.push({
      run: async () => {
        try {
          const q = new URLSearchParams({ id: workId, runId })
          const res = await request(`newspic/get?${q.toString()}`)
          const run = res?.run ?? null
          if (run) {
            if (newspicPreviewCache.size >= 60) {
              const oldest = newspicPreviewCache.keys().next().value
              if (oldest) newspicPreviewCache.delete(oldest)
            }
            newspicPreviewCache.set(key, run)
          }
          resolve(run)
        } catch {
          resolve(null)
        } finally {
          newspicPreviewInflight.delete(key)
        }
      },
    })
    pumpNewspicPreviewQueue()
  })
  newspicPreviewInflight.set(key, promise)
  return promise
}

export async function createNewspicWorkAction(payload = {}) {
  const res = await request('newspic/create', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  setState({ activeWorkId: res.work.id, activeWork: res.work, activeWorkRuns: [], activeWorkPushJob: null })
  void loadNewspicWorks({ includeArchived: true }).catch(() => {})
  return res
}

export async function saveNewspicWorkAction({ workId, expectedRev, patch }) {
  const res = await request('newspic/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId, expectedRev, patch }),
  })
  if (snap.activeWorkId === workId) setState({ activeWork: res.work })
  // 展墙列表就地跟上标题与修订号，不必整表重拉
  const works = snap.newspicWorks
  if (Array.isArray(works) && works.some(w => w.id === workId && (w.title !== res.work.title || w.rev !== res.work.rev))) {
    setState({ newspicWorks: works.map(w => (w.id === workId ? { ...w, title: res.work.title || w.title, rev: res.work.rev, updatedAt: res.work.updatedAt ?? w.updatedAt } : w)) })
  }
  return res
}

// 手动改名：记下 titleEdited，之后自动保存与生成都不再覆盖
export async function renameNewspicWorkAction({ workId, expectedRev, title }) {
  const res = await saveNewspicWorkAction({ workId, expectedRev, patch: { title, titleEdited: true } })
  void loadNewspicWorks({ includeArchived: true }).catch(() => {})
  return res
}

export async function saveNewspicRunAction({ workId, expectedRev, run, setActive = true }) {
  const res = await request('newspic/run/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId, expectedRev, run, setActive }),
  })
  if (snap.activeWorkId === workId) {
    const runs = [...(snap.activeWorkRuns ?? [])]
    const idx = runs.findIndex(r => r.id === res.run.id)
    if (idx >= 0) runs[idx] = res.run
    else runs.push(res.run)
    setState({ activeWork: res.work, activeWorkRuns: runs })
  }
  return res
}

export async function selectNewspicRunAction({ workId, expectedRev, runId }) {
  const res = await request('newspic/run/select', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId, expectedRev, runId }),
  })
  if (snap.activeWorkId === workId) setState({ activeWork: res.work })
  return res
}

export async function deleteNewspicRunAction({ workId, expectedRev, runId }) {
  const res = await request('newspic/run/delete', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId, expectedRev, runId }),
  })
  if (snap.activeWorkId === workId) {
    setState({
      activeWork: res.work,
      activeWorkRuns: (snap.activeWorkRuns ?? []).filter(r => r.id !== runId),
    })
  }
  return res
}

export async function archiveNewspicWorkAction({ workId, expectedRev }) {
  const res = await request('newspic/archive', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId, expectedRev }),
  })
  void loadNewspicWorks({ includeArchived: true }).catch(() => {})
  return res
}

export async function restoreNewspicWorkAction({ workId, expectedRev }) {
  const res = await request('newspic/restore', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId, expectedRev }),
  })
  void loadNewspicWorks({ includeArchived: true }).catch(() => {})
  return res
}

export async function copyNewspicWorkAction({ workId, title }) {
  const res = await request('newspic/copy', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId, title }),
  })
  void loadNewspicWorks({ includeArchived: true }).catch(() => {})
  return res
}

export async function uploadNewspicAssetAction(file) {
  const query = file?.name ? `?name=${encodeURIComponent(file.name)}` : ''
  return request(`newspic/assets${query}`, {
    method: 'POST',
    headers: { 'content-type': file.type || 'application/octet-stream' },
    body: file,
  })
}

export async function importLibraryImageAction(assetId) {
  return postJson('newspic/assets/from-library', { assetId })
}

// 图库「绑定到贴图」带过来的待放图：只放内存，打开作品时取走一次
let pendingNewspicImage = null
export function setPendingNewspicImage({ workId, asset }) {
  pendingNewspicImage = workId && asset ? { workId, asset } : null
}
export function takePendingNewspicImage(workId) {
  if (!pendingNewspicImage || pendingNewspicImage.workId !== workId) return null
  const { asset } = pendingNewspicImage
  pendingNewspicImage = null
  return asset
}

export async function planNewspicWorkAction({ workId, expectedRev, mode = 'direct', requestId = null } = {}) {
  const res = await request('newspic/plan', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId, expectedRev, mode, requestId }),
  })
  // 直接生成由调用方接着切到进度页；这里先写回会闪一下大纲页
  if (mode !== 'direct' && snap.activeWorkId === workId && res?.work) setState({ activeWork: res.work })
  void loadNewspicWorks({ includeArchived: true }).catch(() => {})
  return res
}

// 直接生成：服务端立即返回策划中任务，策划与出图在后台一气呵成（调用方据返回的作品切到生成中画面）
export async function generateNewspicWorkAction({ workId, expectedRev, requestId = null } = {}) {
  const res = await request('newspic/generate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId, expectedRev, requestId }),
  })
  void loadNewspicWorks({ includeArchived: true }).catch(() => {})
  return res
}

// 旧版迁移作品：按当前版本的图卡整理出待确认大纲（作品切到大纲页）
export async function adoptNewspicOutlineFromRunAction({ workId, expectedRev, runId = null } = {}) {
  const res = await request('newspic/outline/from-run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId, expectedRev, ...(runId ? { runId } : {}) }),
  })
  if (snap.activeWorkId === workId && res?.work) setState({ activeWork: res.work })
  void loadNewspicWorks({ includeArchived: true }).catch(() => {})
  return res
}

export async function reviseNewspicOutlineAction({ workId, expectedRev, outline } = {}) {
  const res = await request('newspic/outline/revise', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId, expectedRev, outline }),
  })
  if (snap.activeWorkId === workId && res?.work) setState({ activeWork: res.work })
  return res
}

export async function undoNewspicOutlineAction({ workId, expectedRev } = {}) {
  const res = await request('newspic/outline/undo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId, expectedRev }),
  })
  if (snap.activeWorkId === workId && res?.work) setState({ activeWork: res.work })
  return res
}

// 后台渲染任务结束前轮询作品详情（画布要等结果给提示时用）；返回该任务的终态
async function waitNewspicJob(workId, jobId, { intervalMs = 1200, timeoutMs = 30 * 60 * 1000 } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, intervalMs))
    const res = await openNewspicWork(workId, { includeRuns: true }).catch(() => null)
    const job = res?.work?.jobs?.active ?? (snap.activeWorkId === workId ? snap.activeWork?.jobs?.active : null)
    if (job && job.id !== jobId) return { status: 'superseded', failedPageIds: [] }
    if (job && job.status !== 'running') {
      const failedPageIds = Object.entries(job.pages ?? {}).filter(([, p]) => p.state !== 'ready').map(([id]) => id)
      return { status: job.status, failedPageIds }
    }
  }
  return { status: 'running', failedPageIds: [] }
}

export async function renderNewspicWorkAction({ workId, runId = null, targetPageIds = null, cardPrompt = '', style = null, wait = false } = {}) {
  const res = await request('newspic/render', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId, runId, targetPageIds, ...(cardPrompt ? { cardPrompt } : {}), ...(style ? { style } : {}) }),
  })
  await openNewspicWork(workId, { includeRuns: true }).catch(() => {})
  void loadNewspicWorks({ includeArchived: true }).catch(() => {})
  if (!wait || res?.status !== 'running' || !res?.jobId) return res
  const done = await waitNewspicJob(workId, res.jobId)
  void loadNewspicWorks({ includeArchived: true }).catch(() => {})
  return { ...res, ...done }
}

export async function retryNewspicWorkAction({ workId } = {}) {
  const res = await request('newspic/retry', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId }),
  })
  await openNewspicWork(workId, { includeRuns: true }).catch(() => {})
  void loadNewspicWorks({ includeArchived: true }).catch(() => {})
  return res
}

export async function cancelNewspicWorkAction({ workId } = {}) {
  const res = await request('newspic/cancel', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workId }),
  })
  if (snap.activeWorkId === workId && res?.work) setState({ activeWork: res.work })
  void loadNewspicWorks({ includeArchived: true }).catch(() => {})
  return res
}

export async function loadNewspicBrandsAction() {
  return request('newspic/brands')
}
export async function deleteDerivative({ id, platform }) {
  const targetId = id ?? snap.data?.current?.id
  const ok = await act('derive/delete', { id: targetId, platform })
  if (ok) clearPlatformDeriveDrafts(targetId, platform)
  return ok
}

export async function selectXhsRun({ id, runId }) {
  const targetId = id ?? snap.data?.current?.id
  return act('derive/xhs/select', { id: targetId, runId })
}

export async function deleteXhsRun({ id, runId }) {
  const targetId = id ?? snap.data?.current?.id
  const ok = await act('derive/xhs/delete-run', { id: targetId, runId })
  if (ok) clearDeriveDraft(targetId, 'xhs', runId)
  return ok
}

export async function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return { method: 'browser', filename }
}

// 不占用全局 pending，避免打断切换风格、生成横幅等操作。
export async function rememberLayoutPreview(id, layout) {
  if (!layout?.fingerprint || snap.layout !== layout || snap.data?.current?.id !== id) return
  const draft = snap.data.articles.find(item => item.id === id)
  if (draft?.readiness?.items.some(item => item.id === 'layout' && item.done)) return
  try {
    await postJson('layout/previewed', { id, fingerprint: layout.fingerprint })
    await refresh()
  } catch {
    toast('排版进度未保存，请重新打开预览重试', true)
  }
}

export async function loadLayout() {
  const id = snap.data?.current?.id
  if (!id) return
  const key = bodyKey(snap.data.current, snap.data.brand)
  const loading = { loading: true, key }
  setState({ layout: loading })
  try {
    const result = await request(`layout?id=${encodeURIComponent(id)}`)
    if (snap.layout === loading) setState({ layout: { html: result.html, report: result.report, fingerprint: result.fingerprint, key } })
  } catch (err) {
    if (snap.layout === loading) setState({ layout: { error: err.message, key } })
  }
}

export async function loadSkills() {
  if (snap.skills?.error) setState({ skills: null })
  try {
    setState({ skills: await request('skills') })
  } catch (err) {
    setState({ skills: { error: err.message } })
  }
}

export async function loadStyleProfile() {
  try {
    setState({ style: await request('style/profile') })
  } catch (err) {
    setState({ style: { error: err.message } })
  }
}

export function openStyleWizard(step = 1, { returnTo = null, manual = false, editId = null } = {}) {
  setState({ dialog: 'style-wizard', styleWizardStep: step, styleWizardReturnTo: returnTo, styleWizardManual: manual, styleWizardEditId: editId })
  void loadStyleProfile()
}

export async function saveStyleToLibrary({ id, name, profile, activate = false, scopes }) {
  const result = await postJson('style/library/save', { id, name, profile, activate, scopes })
  setState(s => ({
    style: { ...result.state, library: result.library, previewMarkdown: result.previewMarkdown },
    skills: s.skills ? { ...s.skills, skills: result.skills } : s.skills,
  }))
  await refresh()
  return result
}

export async function deleteStyleFromLibrary(id) {
  const result = await postJson('style/library/delete', { id })
  setState(s => ({
    style: { ...result.state, library: result.library, previewMarkdown: result.previewMarkdown },
    skills: s.skills ? { ...s.skills, skills: result.skills } : s.skills,
  }))
  await refresh()
  return result
}

export function analyzeStyle(payload, signal) {
  return postJson('style/analyze', payload, signal ? { signal } : undefined)
}

export function previewStyle(payload, signal) {
  return postJson('style/preview', payload, signal ? { signal } : undefined)
}

export function renderStyleMarkdown(profile, signal) {
  return postJson('style/render', { profile }, signal ? { signal } : undefined)
}

export async function applyStyle(payload) {
  const result = await postJson('style/apply', payload)
  setState(s => ({
    style: { ...result.state, library: result.library, previewMarkdown: result.previewMarkdown },
    skills: s.skills ? { ...s.skills, skills: result.skills } : s.skills,
  }))
  await refresh()
  return result
}

export async function switchStyle(id) {
  const result = await postJson('style/switch', { id })
  setState(s => ({
    style: { ...result.state, library: result.library, previewMarkdown: result.previewMarkdown },
    skills: s.skills ? { ...s.skills, skills: result.skills } : s.skills,
  }))
  await refresh()
  return result
}

export async function restoreStyle({ restoreBackup = false } = {}) {
  const result = await postJson('style/restore', { restoreBackup })
  setState(s => ({
    style: { ...result.state, library: result.library, previewMarkdown: result.previewMarkdown },
    skills: s.skills ? { ...s.skills, skills: result.skills } : s.skills,
  }))
  await refresh()
  const backupNote = result.backedUp?.length ? `（手改内容已备份：${result.backedUp.join('、')}）` : ''
  const insightsNote = result.preservedInsights ? '，已保留数据复盘规则' : ''
  toast(`${restoreBackup ? '已恢复你之前的自定义规则' : '已恢复内置默认风格'}${insightsNote}${backupNote}`)
  return result
}

export async function loadSettings() {
  setState({ settingsError: null })
  try {
    setState({ settings: await request('settings'), settingsError: null })
    return true
  } catch (err) {
    setState({ settingsError: err.message || '暂时无法连接工作区' })
    toast(err.message, true)
    return false
  }
}

export async function loadVersion() {
  try {
    const result = await request('version')
    const newer = result.updateAvailable ?? isNewerRelease(result.latest, result.current)
    setState({ update: result.latest && newer ? { latest: result.latest } : null })
  } catch {
    // An offline update check should never interrupt the writing surface.
  }
}

export async function checkCloudBannerOnStartup() {
  const cloudApi = getActiveCloudApi()
  if (!cloudApi) return null
  const result = await checkStartupCloudStatus(cloudApi)
  if (result) {
    setState({ cloudStatus: result, cloudBanner: result, cloudBannerDismissed: false })
  }
  return result
}

export function dismissCloudBanner() {
  setState({ cloudBannerDismissed: true })
}

export async function runCloudBannerAction() {
  const banner = snap.cloudBanner
  const cloudApi = getActiveCloudApi()
  if (!banner || !cloudApi || snap.cloudBannerBusy) return null
  return executeCloudBannerAction({
    banner,
    cloudApi,
    refreshWorkspace: refresh,
    onSyncResult: res => setState({ cloudSyncResult: res }),
    onNeedsSettings: opts => {
      setState({
        dialog: 'settings',
        settingsPage: 'backup',
        cloudPendingAction: opts?.needsFirstSync
          ? { type: 'first-sync', data: opts.needsFirstSync }
          : opts?.focusSecrets
            ? { type: 'secrets' }
            : opts?.error
              ? { type: 'error', error: opts.error, actionKind: opts.actionKind || 'update' }
              : null,
      })
    },
    setBannerState: next => setState({ cloudBanner: next }),
    setBannerBusy: busy => setState({ cloudBannerBusy: Boolean(busy) }),
    toast,
  })
}

/** 保存设置。成功返回 true；朱雀密钥有没有设置会影响稿面，所以顺手刷新一次状态。 */
export async function saveSettings(patch) {
  try {
    const settings = await request('settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) })
    setState({ settings, ...readAppearance(settings) })
    await refresh()
    return true
  } catch (err) {
    toast(err.message, true)
    return false
  }
}

/** 试一次朱雀接口。返回 {ok, tokens} 或 {error}。 */
export async function testZhuque(patch) {
  try {
    return await request('zhuque/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) })
  } catch (err) {
    return { error: err.message }
  }
}

/** 试一次公众号凭证。返回 {ok, nickname, headImg} 或 {error}；验证成功后刷新全局状态以同步缓存的公众号头像。 */
export async function testWechat(patch) {
  try {
    const result = await request('wechat/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) })
    if (result?.ok) await refresh()
    return result
  } catch (err) {
    return { error: err.message }
  }
}

function patchChatGPTSubSettings(status) {
  if (!snap.settings || !status) return
  const loggedIn = Boolean(status.loggedIn)
  const email = typeof status.email === 'string' ? status.email : ''
  if (snap.settings.chatgptSubLoggedIn === loggedIn && (snap.settings.chatgptSubEmail ?? '') === email) return
  setState({
    settings: {
      ...snap.settings,
      chatgptSubLoggedIn: loggedIn,
      chatgptSubEmail: email,
    },
  })
}

export async function getChatGPTSubStatus() {
  try {
    const status = await request('chatgpt-sub/status')
    patchChatGPTSubSettings(status)
    return status
  } catch {
    return null
  }
}

export async function beginChatGPTSubLogin() {
  try {
    return await request('chatgpt-sub/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
  } catch (err) {
    return { ok: false, error: err.message }
  }
}

export async function logoutChatGPTSub() {
  try {
    const result = await request('chatgpt-sub/logout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    patchChatGPTSubSettings({ loggedIn: false, email: '' })
    return result
  } catch (err) {
    return { ok: false, error: err.message }
  }
}

export async function testChatGPTSub() {
  try {
    const result = await request('chatgpt-sub/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    if (result?.ok) patchChatGPTSubSettings({ loggedIn: true, email: result.email ?? '' })
    return result
  } catch (err) {
    return { error: err.message }
  }
}

/** 试连自定义生图接口（GET /models）。返回 {ok, count, unsupported, modelFound} 或 {error}。 */
export async function testImageCompat(patch) {
  try {
    return await request('image-compat/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch ?? {}) })
  } catch (err) {
    return { error: err.message }
  }
}

/** 拉取自定义生图接口的模型列表。返回 {ok, models, count, unsupported} 或 {error}。 */
export async function listImageCompatModels(patch) {
  try {
    return await request('image-compat/models', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch ?? {}) })
  } catch (err) {
    return { error: err.message }
  }
}

export async function loadModels() {
  return request('models')
}

/** 拉取自定义文本模型接入的模型列表。返回 {ok, models, count, unsupported} 或 {error}。 */
export async function listLlmCompatModels(patch) {
  try {
    return await request('llm-compat/models', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch ?? {}) })
  } catch (err) {
    return { error: err.message }
  }
}

// ---------- 复盘 ----------

let insightsRequest = 0
function acceptInsights(data) {
  // 写入返回的新快照也应使此前的读取失效。
  insightsRequest++
  setState({ insightsLoading: null, insights: data, insightsRange: data.range, insightsError: null })
}

/** 只取复盘数据、不写入共享状态（首页要全时段阅读数，不能改动复盘页选中的时间范围）。 */
export const fetchInsights = range => request(`insights/data?${new URLSearchParams({ range })}`)

/** 全时段阅读数（首页、排期页共用）：复盘页选了近 7/30 天时另取一份 all，不动共享状态；取不到就是空 Map。 */
export function useAllTimeReads() {
  const insights = useStudio(s => s.insights)
  const insightsRange = useStudio(s => s.insightsRange)
  const [allInsights, setAllInsights] = React.useState(null)
  const insightsSource = homeInsightsSource(insights, insightsRange)
  React.useEffect(() => {
    if (insightsSource !== 'fetch') return
    let live = true
    fetchInsights('all').then(next => { if (live) setAllInsights(next) }, () => { if (live) setAllInsights(null) })
    return () => { live = false }
  }, [insightsSource, insights])
  return React.useMemo(() => readsByDraft(insightsSource === 'store' ? insights : allInsights), [insightsSource, insights, allInsights])
}

export async function loadInsights(range) {
  const target = range ?? snap.insightsRange ?? 'all'
  const sequence = ++insightsRequest
  setState({ insightsLoading: target, insightsError: null })
  try {
    const data = await fetchInsights(target)
    if (sequence === insightsRequest) acceptInsights(data)
  } catch (err) {
    if (sequence === insightsRequest) setState({ insightsLoading: null, insightsFailedRange: target, insightsError: err.message })
  }
}

/** 月排期的产出概览：把当月的排期/发布数和公众号报告里的阅读、涨粉拼在一起。 */
export const fetchMonthStats = monthKey => request(`insights/month?${new URLSearchParams({ month: monthKey })}`)

export async function importInsights(file) {
  if (!file) return false
  const owner = beginPending('insights/import')
  try {
    acceptInsights(await request(`insights/import?${new URLSearchParams({ name: file.name, range: snap.insightsRange })}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file }))
    toast(`已导入「${file.name}」`)
    return true
  } catch (err) {
    toast(err.message, true)
    return false
  } finally {
    endPending(owner)
  }
}

async function insightsMutate(path, body) {
  const owner = beginPending(path)
  try {
    acceptInsights(await request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, range: snap.insightsRange }) }))
    return true
  } catch (err) {
    toast(err.message, true)
    if (err?.status === 409) void loadInsights()
    return false
  } finally {
    endPending(owner)
  }
}

/** articleId：稿件 id；null 保持未匹配；'auto' 清掉手动指定、回到按标题自动对。 */
export const matchInsight = (key, articleId) => insightsMutate('insights/match', { key, articleId })
export const matchInsightDetail = (key, articleKey) => insightsMutate('insights/detail-match', { key, articleKey })
export const setInsightDetailTopic = (key, topic) => insightsMutate('insights/detail-topic', { key, topic })
export const saveInsightExperiment = experiment => insightsMutate('insights/experiment', experiment)
export const setInsightHook = (key, hook) => insightsMutate('insights/hook', { key, hook })
export const mutateGrowth = (op, payload) => insightsMutate('insights/growth', { op, payload })

/** 只读读取本机跨篇复盘候选与已同步证据；不传给 acceptInsights，不触发模型。 */
export async function fetchGrowthCandidates(preferredVersions = null) {
  try {
    if (preferredVersions && Object.keys(preferredVersions).length) {
      return await request('insights/growth-candidates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ preferredVersions }),
      })
    }
    return await request('insights/growth-candidates')
  } catch (err) {
    toast(err.message, true)
    return null
  }
}

export async function previewInsightRule(ruleId) {
  const range = snap.insightsRange
  const owner = beginPending('insights/rule-preview')
  try {
    const preview = await request('insights/rule-preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ruleId, range }) })
    setState({ insightsRulePreview: { ...preview, range } })
    return preview
  } catch (err) {
    toast(err.message, true)
    return null
  } finally {
    endPending(owner)
  }
}

export async function applyInsightRule(ruleId) {
  const owner = beginPending('insights/rule-apply')
  try {
    const result = await request('insights/rule-apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ruleId,
        range: snap.insightsRulePreview?.range,
        expectedHash: snap.insightsRulePreview?.baseHash,
        confirmed: true,
      }),
    })
    setState({ insightsRulePreview: null })
    toast(`已写进 ${result.skill}.md`)
    return result
  } catch (err) {
    if (err?.status === 409 && err?.preview) {
      setState(s => ({ insightsRulePreview: { ...err.preview, range: s.insightsRulePreview?.range ?? snap.insightsRange, conflictMessage: err.message } }))
    }
    toast(err.message, true)
    return null
  } finally {
    endPending(owner)
  }
}

export async function previewPrincipleSkillWrite({ principleId, target = 'writer', mode = 'apply' }) {
  return postJson('insights/principle-skill-preview', { principleId, target, mode })
}

export async function applyPrincipleSkillWrite({ principleId, target = 'writer', expectedHash, expectedRevision }) {
  const owner = beginPending('insights/principle-skill-apply')
  try {
    const result = await postJson('insights/principle-skill-apply', {
      principleId,
      target,
      expectedHash,
      expectedRevision,
      confirmed: true,
    })
    if (result?.appliedPrincipleSkills) {
      setState(s => (s.insights ? { insights: { ...s.insights, appliedPrincipleSkills: result.appliedPrincipleSkills } } : {}))
    }
    toast(`已将准则写进 ${result.skill}.md`)
    return { ok: true, result }
  } catch (err) {
    toast(err.message, true)
    return { ok: false, status: err?.status ?? 0, error: err?.message || '写入失败', preview: err?.preview ?? null }
  } finally {
    endPending(owner)
  }
}

export async function withdrawPrincipleSkillWrite({ principleId, target = 'writer', expectedHash }) {
  const owner = beginPending('insights/principle-skill-withdraw')
  try {
    const result = await postJson('insights/principle-skill-withdraw', {
      principleId,
      target,
      expectedHash,
      confirmed: true,
    })
    if (result?.appliedPrincipleSkills) {
      setState(s => (s.insights ? { insights: { ...s.insights, appliedPrincipleSkills: result.appliedPrincipleSkills } } : {}))
    }
    toast(`已从 ${result.skill}.md 撤回该条准则`)
    return { ok: true, result }
  } catch (err) {
    toast(err.message, true)
    return { ok: false, status: err?.status ?? 0, error: err?.message || '撤回失败', preview: err?.preview ?? null }
  } finally {
    endPending(owner)
  }
}

export const closeInsightRule = () => setState({ insightsRulePreview: null })

// ---------- 自定义封面风格 ----------

let coverStyleTestTimer = null
let coverStyleTestPollEpoch = 0
let dismissedTestJobId = null
const MAX_TEST_POLL_ERRORS = 5

function stopCoverStyleTestPoll() {
  coverStyleTestPollEpoch++
  if (coverStyleTestTimer) {
    clearTimeout(coverStyleTestTimer)
    coverStyleTestTimer = null
  }
}

function updateActiveTestJob(job) {
  setState(s => {
    const visibleJob = job && job.jobId === dismissedTestJobId && job.status !== 'running' ? null : job
    const nextCoverStyles = s.coverStyles
      ? { ...s.coverStyles, activeTestJob: visibleJob }
      : { styles: [], warnings: [], visionSupport: null, activeTestJob: visibleJob, loading: false, error: null }
    let nextWizard = s.customCoverWizard
    const sessionJobId = nextWizard?.draftSession?.testJobId
    if (visibleJob?.status === 'succeeded' && nextWizard?.draftSession?.draft && sessionJobId && sessionJobId === visibleJob.jobId) {
      const updatedDraft = applyTestJobToDraft(nextWizard.draftSession.draft, visibleJob, sessionJobId)
      nextWizard = {
        ...nextWizard,
        draftSession: {
          ...nextWizard.draftSession,
          draft: updatedDraft,
        },
      }
    }
    return { coverStyles: nextCoverStyles, customCoverWizard: nextWizard }
  })
}

export async function pollCustomCoverStyleTest(jobId = '', consecutiveErrors = 0) {
  const epoch = ++coverStyleTestPollEpoch
  if (coverStyleTestTimer) {
    clearTimeout(coverStyleTestTimer)
    coverStyleTestTimer = null
  }
  try {
    const query = jobId ? `?${new URLSearchParams({ jobId })}` : ''
    const job = await request(`cover-styles/test-status${query}`)
    if (epoch !== coverStyleTestPollEpoch) return null
    updateActiveTestJob(job)
    if (job?.status === 'running') {
      coverStyleTestTimer = setTimeout(() => { void pollCustomCoverStyleTest(job.jobId, 0) }, 900)
    } else if (job?.status === 'succeeded') {
      if (!snap.customCoverWizard?.open && snap.customCoverWizard?.draftSession?.testJobId === job.jobId) {
        toast('自定义封面样图已试生成，可返回继续编辑')
      }
    } else if (job?.status === 'failed' && job.error) {
      toast(job.error, true)
    }
    return job
  } catch (err) {
    if (epoch !== coverStyleTestPollEpoch) return null
    if (err.status === 404) {
      updateActiveTestJob(null)
      return null
    }
    const nextErrors = consecutiveErrors + 1
    if (nextErrors < MAX_TEST_POLL_ERRORS) {
      coverStyleTestTimer = setTimeout(() => { void pollCustomCoverStyleTest(jobId, nextErrors) }, 2500)
      return null
    }
    const prev = snap.coverStyles?.activeTestJob
    const failedJob = prev
      ? { ...prev, status: 'failed', error: err.message || '网络异常，无法继续查询试生成进度，请稍后重试。' }
      : null
    updateActiveTestJob(failedJob)
    toast(failedJob?.error || err.message, true)
    return null
  }
}

export async function loadCoverStyles() {
  setState(s => ({
    coverStyles: {
      styles: s.coverStyles?.styles ?? [],
      warnings: s.coverStyles?.warnings ?? [],
      visionSupport: s.coverStyles?.visionSupport ?? null,
      activeTestJob: s.coverStyles?.activeTestJob ?? null,
      loading: true,
      error: null,
    },
  }))
  try {
    const res = await request('cover-styles')
    const rawJob = res.activeTestJob ?? null
    let nextActiveJob = null
    setState(s => {
      const serverJob = rawJob && rawJob.jobId === dismissedTestJobId && rawJob.status !== 'running' ? null : rawJob
      const prevJob = s.coverStyles?.activeTestJob ?? null
      const sessionJobId = s.customCoverWizard?.draftSession?.testJobId ?? null
      const keepLocalFailed = !serverJob
        && prevJob?.status === 'failed'
        && prevJob.jobId !== dismissedTestJobId
        && Boolean(sessionJobId && prevJob.jobId === sessionJobId)
      nextActiveJob = serverJob ?? (keepLocalFailed ? prevJob : null)
      return {
        coverStyles: {
          styles: Array.isArray(res.styles) ? res.styles : [],
          warnings: Array.isArray(res.warnings) ? res.warnings : [],
          visionSupport: res.visionSupport ?? null,
          activeTestJob: nextActiveJob,
          loading: false,
          error: null,
        },
      }
    })
    if (nextActiveJob?.status === 'running') {
      stopCoverStyleTestPoll()
      const epoch = coverStyleTestPollEpoch
      coverStyleTestTimer = setTimeout(() => {
        if (epoch === coverStyleTestPollEpoch) void pollCustomCoverStyleTest(nextActiveJob.jobId, 0)
      }, 900)
    }
    return res
  } catch (err) {
    setState(s => ({
      coverStyles: {
        styles: s.coverStyles?.styles ?? [],
        warnings: s.coverStyles?.warnings ?? [],
        visionSupport: s.coverStyles?.visionSupport ?? null,
        activeTestJob: s.coverStyles?.activeTestJob ?? null,
        loading: false,
        error: err.message,
      },
    }))
    return null
  }
}

export async function loadCustomCoverStyle(id) {
  const res = await request(`cover-styles/item?${new URLSearchParams({ id })}`)
  return res.style
}

export async function requestArticleReview(body) {
  const path = 'insights/article-review'
  return postJson(path, body)
}

// 独立评审 A：只读预览本次将发送的批注字段，不调用模型、不落盘。
export async function previewEvidenceGrouping(items, { signal } = {}) {
  return postJson('insights/group-propose', { items, preview: true }, signal ? { signal } : {})
}

// 独立评审 A：确认后请求模型只提议 ID 分组。
export async function requestEvidenceGrouping(items, { signal } = {}) {
  const path = 'insights/group-propose'
  return postJson(path, { items, confirm: true }, signal ? { signal } : {})
}

export async function analyzeCustomCoverStyle(payload) {
  return postJson('cover-styles/analyze', payload)
}

export async function startCustomCoverStyleTest(payload) {
  try {
    const job = await postJson('cover-styles/test-generate', payload)
    dismissedTestJobId = null
    updateActiveTestJob(job)
    stopCoverStyleTestPoll()
    const epoch = coverStyleTestPollEpoch
    coverStyleTestTimer = setTimeout(() => {
      if (epoch === coverStyleTestPollEpoch) void pollCustomCoverStyleTest(job.jobId, 0)
    }, 900)
    return job
  } catch (err) {
    if (err.status === 409 && err.activeJobId) {
      dismissedTestJobId = null
      toast('已有样图正在后台试生成，请等待当前任务完成后再试。')
      void pollCustomCoverStyleTest(err.activeJobId, 0)
      return null
    }
    throw err
  }
}

export async function saveCustomCoverStyle(payload) {
  const res = await postJson('cover-styles/save', payload)
  const active = snap.coverStyles?.activeTestJob ?? null
  if (active?.status !== 'running') {
    stopCoverStyleTestPoll()
    if (active?.jobId) dismissedTestJobId = active.jobId
  }
  setState(s => {
    const curActive = s.coverStyles?.activeTestJob ?? null
    return {
      coverStyles: {
        styles: Array.isArray(res.styles) ? res.styles : [],
        warnings: Array.isArray(res.warnings) ? res.warnings : [],
        visionSupport: s.coverStyles?.visionSupport ?? null,
        activeTestJob: curActive?.status === 'running' ? curActive : null,
        loading: false,
        error: null,
      },
      selectedCoverStyleId: s.customCoverWizard?.returnTo === 'cover'
        ? (res.style?.id ?? null)
        : s.selectedCoverStyleId,
    }
  })
  return res
}

export async function deleteCustomCoverStyle(id) {
  const res = await postJson('cover-styles/delete', { id })
  setState(s => {
    const dropSession = s.customCoverWizard?.styleId === id || s.customCoverWizard?.draftSession?.draft?.id === id
    return {
      coverStyles: {
        styles: Array.isArray(res.styles) ? res.styles : [],
        warnings: Array.isArray(res.warnings) ? res.warnings : [],
        visionSupport: s.coverStyles?.visionSupport ?? null,
        activeTestJob: s.coverStyles?.activeTestJob ?? null,
        loading: false,
        error: null,
      },
      customCoverWizard: dropSession
        ? { open: false, mode: 'create', styleId: null, returnTo: null, draftSession: null }
        : s.customCoverWizard,
      selectedCoverStyleId: s.selectedCoverStyleId === id ? null : s.selectedCoverStyleId,
    }
  })
  return res
}

export function openCustomCoverStyleWizard({ mode = 'create', styleId = null, returnTo = null, resume = false } = {}) {
  setState(s => ({
    dialog: returnTo === 'cover' ? null : s.dialog,
    customCoverWizard: resume && s.customCoverWizard?.draftSession
      ? { ...s.customCoverWizard, open: true, returnTo: returnTo ?? s.customCoverWizard.returnTo }
      : {
        open: true,
        mode,
        styleId,
        returnTo,
        draftSession: null,
      },
  }))
}

export function updateCustomCoverWizardSession(draftSession) {
  setState(s => ({
    customCoverWizard: {
      ...s.customCoverWizard,
      draftSession,
    },
  }))
}

export function closeCustomCoverStyleWizard({ preserveSession = false } = {}) {
  setState(s => {
    const returnTo = s.customCoverWizard?.returnTo
    const reopenCover = returnTo === 'cover' && Boolean(s.data?.current)
    const active = s.coverStyles?.activeTestJob ?? null
    let nextCoverStyles = s.coverStyles
    if (!preserveSession && active && active.status !== 'running') {
      dismissedTestJobId = active.jobId
      nextCoverStyles = s.coverStyles ? { ...s.coverStyles, activeTestJob: null } : s.coverStyles
    }
    return {
      dialog: reopenCover ? 'cover' : s.dialog,
      coverStyles: nextCoverStyles,
      customCoverWizard: preserveSession
        ? { ...s.customCoverWizard, open: false }
        : { open: false, mode: 'create', styleId: null, returnTo: null, draftSession: null },
    }
  })
}

// ---------- 自定义插图风格 ----------

let inlineStyleTestTimer = null
let inlineStyleTestPollEpoch = 0
let dismissedInlineTestJobId = null

function stopInlineStyleTestPoll() {
  inlineStyleTestPollEpoch++
  if (inlineStyleTestTimer) {
    clearTimeout(inlineStyleTestTimer)
    inlineStyleTestTimer = null
  }
}

function updateActiveInlineTestJob(job) {
  setState(s => {
    const visibleJob = job && job.jobId === dismissedInlineTestJobId && job.status !== 'running' ? null : job
    const nextInlineStyles = s.inlineStyles
      ? { ...s.inlineStyles, activeTestJob: visibleJob }
      : { styles: [], warnings: [], visionSupport: null, activeTestJob: visibleJob, loading: false, error: null }
    let nextWizard = s.customInlineWizard
    const sessionJobId = nextWizard?.draftSession?.testJobId
    if (visibleJob?.status === 'succeeded' && nextWizard?.draftSession?.draft && sessionJobId && sessionJobId === visibleJob.jobId) {
      nextWizard = {
        ...nextWizard,
        draftSession: {
          ...nextWizard.draftSession,
          draft: applyInlineTestJobToDraft(nextWizard.draftSession.draft, visibleJob, sessionJobId),
        },
      }
    }
    return { inlineStyles: nextInlineStyles, customInlineWizard: nextWizard }
  })
}

export async function pollCustomInlineStyleTest(jobId = '', consecutiveErrors = 0) {
  const epoch = ++inlineStyleTestPollEpoch
  if (inlineStyleTestTimer) {
    clearTimeout(inlineStyleTestTimer)
    inlineStyleTestTimer = null
  }
  try {
    const query = jobId ? `?${new URLSearchParams({ jobId })}` : ''
    const job = await request(`inline-styles/test-status${query}`)
    if (epoch !== inlineStyleTestPollEpoch) return null
    updateActiveInlineTestJob(job)
    if (job?.status === 'running') {
      inlineStyleTestTimer = setTimeout(() => { void pollCustomInlineStyleTest(job.jobId, 0) }, 900)
    } else if (job?.status === 'succeeded') {
      if (!snap.customInlineWizard?.open && snap.customInlineWizard?.draftSession?.testJobId === job.jobId) {
        toast('自定义插图样图已试生成，可返回继续编辑')
      }
    } else if (job?.status === 'failed' && job.error) {
      toast(job.error, true)
    }
    return job
  } catch (err) {
    if (epoch !== inlineStyleTestPollEpoch) return null
    if (err.status === 404) {
      updateActiveInlineTestJob(null)
      return null
    }
    const nextErrors = consecutiveErrors + 1
    if (nextErrors < MAX_TEST_POLL_ERRORS) {
      inlineStyleTestTimer = setTimeout(() => { void pollCustomInlineStyleTest(jobId, nextErrors) }, 2500)
      return null
    }
    const prev = snap.inlineStyles?.activeTestJob
    const failedJob = prev
      ? { ...prev, status: 'failed', error: err.message || '网络异常，无法继续查询试生成进度，请稍后重试。' }
      : null
    updateActiveInlineTestJob(failedJob)
    toast(failedJob?.error || err.message, true)
    return null
  }
}

function currentInlineStylesPatch(s, styles, warnings) {
  if (!s.data?.current) return {}
  return {
    data: {
      ...s.data,
      current: {
        ...s.data.current,
        inlineDiagramStyles: styles,
        inlineDiagramStyleWarnings: warnings,
      },
    },
  }
}

export async function loadInlineStyles() {
  setState(s => ({
    inlineStyles: {
      styles: s.inlineStyles?.styles ?? [],
      warnings: s.inlineStyles?.warnings ?? [],
      visionSupport: s.inlineStyles?.visionSupport ?? null,
      activeTestJob: s.inlineStyles?.activeTestJob ?? null,
      loading: true,
      error: null,
    },
  }))
  try {
    const res = await request('inline-styles')
    const styles = Array.isArray(res.styles) ? res.styles : []
    const warnings = Array.isArray(res.warnings) ? res.warnings : []
    const rawJob = res.activeTestJob ?? null
    let nextActiveJob = null
    setState(s => {
      const serverJob = rawJob && rawJob.jobId === dismissedInlineTestJobId && rawJob.status !== 'running' ? null : rawJob
      const prevJob = s.inlineStyles?.activeTestJob ?? null
      const sessionJobId = s.customInlineWizard?.draftSession?.testJobId ?? null
      const keepLocalFailed = !serverJob
        && prevJob?.status === 'failed'
        && prevJob.jobId !== dismissedInlineTestJobId
        && Boolean(sessionJobId && prevJob.jobId === sessionJobId)
      nextActiveJob = serverJob ?? (keepLocalFailed ? prevJob : null)
      return {
        ...currentInlineStylesPatch(s, styles, warnings),
        inlineStyles: {
          styles,
          warnings,
          visionSupport: res.visionSupport ?? null,
          activeTestJob: nextActiveJob,
          loading: false,
          error: null,
        },
      }
    })
    if (nextActiveJob?.status === 'running') {
      stopInlineStyleTestPoll()
      const epoch = inlineStyleTestPollEpoch
      inlineStyleTestTimer = setTimeout(() => {
        if (epoch === inlineStyleTestPollEpoch) void pollCustomInlineStyleTest(nextActiveJob.jobId, 0)
      }, 900)
    }
    return res
  } catch (err) {
    setState(s => ({
      inlineStyles: {
        styles: s.inlineStyles?.styles ?? [],
        warnings: s.inlineStyles?.warnings ?? [],
        visionSupport: s.inlineStyles?.visionSupport ?? null,
        activeTestJob: s.inlineStyles?.activeTestJob ?? null,
        loading: false,
        error: err.message,
      },
    }))
    return null
  }
}

export async function loadCustomInlineStyle(id) {
  const res = await request(`inline-styles/item?${new URLSearchParams({ id })}`)
  return res.style
}

export async function loadXhsTemplates() {
  setState(s => ({
    xhsTemplates: {
      templates: s.xhsTemplates?.templates ?? [],
      warnings: s.xhsTemplates?.warnings ?? [],
      loading: true,
      error: null,
    },
  }))
  try {
    const res = await request('xhs-templates')
    const templates = Array.isArray(res?.templates) ? res.templates : []
    const warnings = Array.isArray(res?.warnings) ? res.warnings : []
    setState({
      xhsTemplates: {
        templates,
        warnings,
        loading: false,
        error: null,
      },
    })
    return { templates, warnings }
  } catch (err) {
    setState(s => ({
      xhsTemplates: {
        templates: s.xhsTemplates?.templates ?? [],
        warnings: s.xhsTemplates?.warnings ?? [],
        loading: false,
        error: err.message,
      },
    }))
    return null
  }
}

export async function loadXhsTemplateDetail(id) {
  const res = await request(`xhs-templates/item?${new URLSearchParams({ id })}`)
  return res?.template ?? null
}

export async function collectXhsPersonalTemplate(payload) {
  const res = await postJson('xhs-templates', payload)
  if (res?.conflict === 'source_modified') {
    return { outcome: 'source_modified', ...res }
  }
  if (res?.created === true) {
    await loadXhsTemplates()
    return { outcome: 'created', ...res }
  }
  return { outcome: 'deduplicated', ...res }
}

export async function renameXhsPersonalTemplate({ id, name, expectedRevision }) {
  try {
    const res = await postJson('xhs-templates/rename', { id, name, expectedRevision })
    await loadXhsTemplates()
    return { outcome: 'renamed', template: res?.template ?? null }
  } catch (err) {
    if (err.status === 409) {
      await loadXhsTemplates()
      return { outcome: 'conflict', error: err.message, currentRevision: err.currentRevision }
    }
    if (err.status === 404) {
      await loadXhsTemplates()
      return { outcome: 'not_found', error: err.message }
    }
    throw err
  }
}

export function setXhsTemplateCaptureState(slotKey, value) {
  if (!slotKey) return
  setState(s => ({
    xhsTemplateCaptures: {
      ...(s.xhsTemplateCaptures || {}),
      [slotKey]: value,
    },
  }))
}

export async function deleteXhsPersonalTemplate({ id, expectedRevision = null }) {
  try {
    const res = await postJson('xhs-templates/delete', { id, expectedRevision })
    await loadXhsTemplates()
    return { outcome: 'deleted', ...res }
  } catch (err) {
    if (err.status === 409) {
      await loadXhsTemplates()
      return { outcome: 'conflict', error: err.message, currentRevision: err.currentRevision }
    }
    if (err.status === 404) {
      await loadXhsTemplates()
      return { outcome: 'not_found', error: err.message }
    }
    throw err
  }
}

export async function analyzeCustomInlineStyle(payload) {
  return postJson('inline-styles/analyze', payload)
}

export async function startCustomInlineStyleTest(payload) {
  try {
    const job = await postJson('inline-styles/test-generate', payload)
    dismissedInlineTestJobId = null
    updateActiveInlineTestJob(job)
    stopInlineStyleTestPoll()
    const epoch = inlineStyleTestPollEpoch
    inlineStyleTestTimer = setTimeout(() => {
      if (epoch === inlineStyleTestPollEpoch) void pollCustomInlineStyleTest(job.jobId, 0)
    }, 900)
    return job
  } catch (err) {
    if (err.status === 409 && err.activeJobId) {
      dismissedInlineTestJobId = null
      toast('已有插图样图正在后台试生成，请等待当前任务完成后再试。')
      void pollCustomInlineStyleTest(err.activeJobId, 0)
      return null
    }
    throw err
  }
}

export async function saveCustomInlineStyle(payload) {
  const res = await postJson('inline-styles/save', payload)
  const active = snap.inlineStyles?.activeTestJob ?? null
  if (active?.status !== 'running') {
    stopInlineStyleTestPoll()
    if (active?.jobId) dismissedInlineTestJobId = active.jobId
  }
  const styles = Array.isArray(res.styles) ? res.styles : []
  const warnings = Array.isArray(res.warnings) ? res.warnings : []
  setState(s => {
    const curActive = s.inlineStyles?.activeTestJob ?? null
    return {
      ...currentInlineStylesPatch(s, styles, warnings),
      inlineStyles: {
        styles,
        warnings,
        visionSupport: s.inlineStyles?.visionSupport ?? null,
        activeTestJob: curActive?.status === 'running' ? curActive : null,
        loading: false,
        error: null,
      },
      selectedInlineStyleId: s.customInlineWizard?.returnTo === 'inline-generate'
        ? (res.style?.id ?? null)
        : s.selectedInlineStyleId,
    }
  })
  return res
}

export async function deleteCustomInlineStyle(id) {
  const res = await postJson('inline-styles/delete', { id })
  const styles = Array.isArray(res.styles) ? res.styles : []
  const warnings = Array.isArray(res.warnings) ? res.warnings : []
  setState(s => {
    const dropSession = s.customInlineWizard?.styleId === id || s.customInlineWizard?.draftSession?.draft?.id === id
    return {
      ...currentInlineStylesPatch(s, styles, warnings),
      inlineStyles: {
        styles,
        warnings,
        visionSupport: s.inlineStyles?.visionSupport ?? null,
        activeTestJob: s.inlineStyles?.activeTestJob ?? null,
        loading: false,
        error: null,
      },
      customInlineWizard: dropSession
        ? { open: false, mode: 'create', styleId: null, returnTo: null, diagramId: null, draftSession: null }
        : s.customInlineWizard,
      selectedInlineStyleId: s.selectedInlineStyleId === id ? null : s.selectedInlineStyleId,
    }
  })
  return res
}

export function openCustomInlineStyleWizard({ mode = 'create', styleId = null, returnTo = null, diagramId = null, resume = false } = {}) {
  setState(s => ({
    dialog: returnTo === 'inline-generate' ? null : s.dialog,
    customInlineWizard: resume && s.customInlineWizard?.draftSession
      ? { ...s.customInlineWizard, open: true, returnTo: returnTo ?? s.customInlineWizard.returnTo, diagramId: diagramId ?? s.customInlineWizard.diagramId }
      : { open: true, mode, styleId, returnTo, diagramId, draftSession: null },
  }))
}

export function updateCustomInlineWizardSession(draftSession) {
  setState(s => ({
    customInlineWizard: {
      ...s.customInlineWizard,
      draftSession,
    },
  }))
}

export function closeCustomInlineStyleWizard({ preserveSession = false } = {}) {
  setState(s => {
    const returnTo = s.customInlineWizard?.returnTo
    const diagramId = s.customInlineWizard?.diagramId
    const reopenGenerate = returnTo === 'inline-generate' && Boolean(s.data?.current) && Boolean(diagramId)
    const active = s.inlineStyles?.activeTestJob ?? null
    let nextInlineStyles = s.inlineStyles
    if (!preserveSession && active && active.status !== 'running') {
      dismissedInlineTestJobId = active.jobId
      nextInlineStyles = s.inlineStyles ? { ...s.inlineStyles, activeTestJob: null } : s.inlineStyles
    }
    return {
      dialog: reopenGenerate ? { type: 'inline-diagram', mode: 'generate', diagramId } : s.dialog,
      inlineStyles: nextInlineStyles,
      customInlineWizard: preserveSession
        ? { ...s.customInlineWizard, open: false }
        : { open: false, mode: 'create', styleId: null, returnTo: null, diagramId: null, draftSession: null },
    }
  })
}

// ---------- 备稿（纸条 × 选题袋） ----------

const PREP_PATCH_PATHS = new Set(['prep/notes/update', 'prep/bags/update'])
const PREP_REFRESH_STATE_PATHS = new Set([
  'prep/notes',
  'prep/notes/update',
  'prep/notes/delete',
  'prep/notes/batch',
  'prep/bags',
  'prep/bags/promote',
  'prep/bags/update',
  'prep/bags/delete',
  'prep/bags/reset-link',
  'prep/notes/insert-to-article',
])

let prepRequest = 0
let prepApplied = 0

function applyPrepSnapshot(prep, sequence) {
  if (sequence <= prepApplied || !prep || !Array.isArray(prep.bags) || !Array.isArray(prep.notes)) return
  prepApplied = sequence
  const normalized = { v: prep.v ?? 1, bags: prep.bags, notes: prep.notes }
  setState(s => {
    const activeExists = !s.activeBagId || normalized.bags.some(b => b.id === s.activeBagId)
    return {
      prep: normalized,
      activeBagId: activeExists ? s.activeBagId : null,
    }
  })
}

export async function loadPrep() {
  const sequence = ++prepRequest
  try {
    const prep = await request('prep')
    applyPrepSnapshot(prep, sequence)
    return prep
  } catch (err) {
    if (sequence !== prepRequest) return null
    setState(s => ({
      prep: s.prep
        ? { ...s.prep, error: err.message }
        : { v: 1, bags: [], notes: [], error: err.message },
    }))
    return null
  }
}

export async function prepAct(path, body = {}, { method, refreshState, quiet = false, onError } = {}) {
  const effectiveBody = body ?? {}
  const sequence = refreshState === false ? null : ++prepRequest
  const stateAtStart = stateRequest
  const resolvedMethod = method ?? (PREP_PATCH_PATHS.has(path) ? 'PATCH' : 'POST')
  const owner = beginPending(path)
  try {
    const result = await request(path, {
      method: resolvedMethod,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(effectiveBody),
    })
    if (Array.isArray(result?.warnings) && result.warnings.length) {
      toast(result.warnings.join('\n'))
    }
    const prep = result?.prep ?? result
    if (Array.isArray(prep?.bags) && Array.isArray(prep?.notes)) {
      if (sequence !== prepRequest) {
        // Invalidate reads started while the mutation was still in flight.
        prepApplied = prepRequest
        await loadPrep()
      } else applyPrepSnapshot(prep, sequence)
    }
    const hasFullState = Array.isArray(result?.articles) && Object.hasOwn(result, 'current')
    if (hasFullState && stateAtStart === stateRequest) {
      accept(result)
    } else if (hasFullState || refreshState === true || (refreshState !== false && PREP_REFRESH_STATE_PATHS.has(path))) {
      await refresh()
    }
    return result
  } catch (err) {
    if (typeof onError === 'function') onError(err)
    if (!quiet) toast(err.message, true)
    return null
  } finally {
    endPending(owner)
  }
}

export function importPrepBriefFile(file) {
  return request(`prep/brief-file?${new URLSearchParams({ name: file.name })}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: file,
  })
}

export async function uploadPrepAsset(file) {
  if (!file) return null
  const query = file.name ? `?${new URLSearchParams({ name: file.name })}` : ''
  return request(`prep/assets${query}`, {
    method: 'POST',
    headers: { 'content-type': file.type || 'application/octet-stream' },
    body: file,
  })
}

export function openPrepBag(bagId) {
  if (!bagId) {
    setState({ activeBagId: null })
    return
  }
  setState({ module: 'prep', activeBagId: bagId })
  void loadPrep()
}

export function setQuickCaptureOpen(open) {
  const next = Boolean(open)
  setState({ quickCaptureOpen: next })
  if (next) void loadPrep()
}

export function openColophonSlip(payload) {
  if (!payload?.articleId) return
  setState({ colophonModal: { ...payload, openedAt: Date.now() } })
}

export function closeColophonSlip() {
  setState({ colophonModal: null })
}

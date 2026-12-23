// src/read-routes.js
// /dsh-xiaoyue-write-flow 的 GET 查询接口。host.js 在 route() 里分流到这里。
import { DEFAULT_BANNER } from './banner.js'
import { PREVIEW_SVG_CSP, getPersonalTemplate, listPersonalTemplates, readPersonalTemplatePreview, toTemplateSummary } from './xhs-personal-templates.js'
import { buildMonthStats, safeMonthKey } from './month-stats.js'
import { coverDownloadName, readCover } from './cover.js'
import { coverRuns } from './duplicate-article.js'
import { defaultSelection, listModels, modelOverride, modelSlotOverrides, modelVisionSupport, skillSources } from './ai.js'
import { detectionText, normalizeEndMark, normalizeImageFrame, renderLayout, resolveLayoutPreferences } from './layout.js'
import { isCustomInlineStyleId, readCustomInlineStyle, readCustomInlineStylePreview, readCustomInlineStyleReference, readInlineDraftPreview } from './custom-inline-styles.js'
import { isCustomStyleId } from './cover-styles.js'
import { isPersonalXhsTemplateId } from './xhs-template-shared.js'
import { join } from 'node:path'
import { layoutFingerprint, revisionChanges, toMarkdown } from './article.js'
import { listCoverStyles, readCustomCoverStyle, readCustomStylePreview, readDraftPreview, resolveCoverStyle } from './custom-cover-styles.js'
import { listGrowthCandidates } from './article-review.js'
import { readChatGPTSubStatus } from './chatgpt-sub.js'
import { readInlineAsset } from './inline-assets.js'
import { readInlineStyleCatalog } from './inline-skill.js'
import { readPrepAsset, reconcilePrep } from './prep.js'
import { readPublicSettings, readSettings } from './settings.js'
import { readStyleLibrary, readStyleState } from './writing-style.js'
import { resolveHotRequest } from './hot-topics.js'
import { toPortableMarkdown } from './derive-markdown.js'
import { PREP_ASSET_UUID_RE } from './asset-cleanup.js'
import { buildArticleExport } from './article-export.js'
import { mustFind } from './guards.js'
import { json } from './http-utils.js'
import { insightsView } from './insights-view.js'
import { VERSION } from './plugin-meta.js'
import { bannerView, prepView } from './prep-view.js'
import { renderStylePreviewMarkdown } from './snapshot-view.js'
import { activeInlineTestJobForSummary, activeTestJobForSummary, findRunningInlineTestJob, findRunningTestJob, inlineTestJobRegistry, pruneCoverStyleTestJobs, pruneInlineStyleTestJobs, publicTestJob, testJobRegistry, withCoverStylePreviewUrl, withInlineStylePreviewUrl } from './test-jobs.js'

export async function routeRead(deps, req, res, path, url, helpers) {
  const { ctx, store } = deps
  const { ok, prepStore } = helpers

  if (path === 'state') return ok()
  if (path === 'prep') {
    if (!store.problems.length && !prepStore.problems.length) {
      await reconcilePrep(prepStore, store)
    }
    return json(res, 200, await prepView(prepStore, store))
  }
  if (path === 'prep/hot') {
    try {
      return json(res, 200, await resolveHotRequest(url, { fetchImpl: deps.fetchImpl }))
    } catch (err) {
      return json(res, err.status || 502, {
        error: err.message || '热点数据暂时读取失败，请稍后重试。',
        ...(err.code ? { code: err.code } : {}),
      })
    }
  }
  if (path === 'prep/assets') {
    try {
      const assetId = (url.searchParams.get('id') ?? '').trim().toLowerCase()
      let ext = (url.searchParams.get('ext') ?? '').trim().toLowerCase()
      if (!ext && PREP_ASSET_UUID_RE.test(assetId)) {
        const prepState = await prepStore.read()
        const matched = (prepState.notes ?? []).find(n => n?.image?.assetId?.toLowerCase() === assetId)
        if (matched?.image?.ext) ext = String(matched.image.ext).toLowerCase()
      }
      const { buffer, mimeType } = await readPrepAsset(store.root, assetId, ext)
      res.setHeader('content-type', mimeType)
      res.setHeader('cache-control', 'private, max-age=31536000, immutable')
      res.setHeader('x-content-type-options', 'nosniff')
      return res.end(buffer)
    } catch (err) {
      return json(res, err.status || 404, { error: err.message || '备稿图片不存在。' })
    }
  }
  if (path === 'version') return json(res, 200, await deps.versionChecker.check())
  if (path === 'settings') return json(res, 200, { ...(await readPublicSettings(store.root)), version: VERSION })
  if (path === 'chatgpt-sub/status') return json(res, 200, await readChatGPTSubStatus(store.root))
  if (path === 'models') return json(res, 200, { providers: await listModels(ctx), default: defaultSelection(ctx), current: modelOverride(), slots: modelSlotOverrides() })
  if (path === 'skills') {
    const dir = join(store.root, 'skills')
    return json(res, 200, { dir, skills: await skillSources(dir) })
  }
  if (path === 'style/profile') {
    const [styleState, library] = await Promise.all([readStyleState(store.root), readStyleLibrary(store.root)])
    return json(res, 200, {
      ...styleState,
      library,
      previewMarkdown: await renderStylePreviewMarkdown(store.root, styleState.profile),
    })
  }
  if (path === 'insights/data') return json(res, 200, await insightsView(deps, url.searchParams.get('range')))
  if (path === 'insights/growth-candidates') return json(res, 200, await listGrowthCandidates(deps))
  if (path === 'insights/month') {
    const monthKey = safeMonthKey(url.searchParams.get('month'))
    const [insights, state] = await Promise.all([deps.insightsStore.read(), store.read()])
    return json(res, 200, buildMonthStats({ articles: state.articles, insights, monthKey }))
  }
  if (path === 'cover-styles') {
    const [{ styles, warnings }, visionSupport] = await Promise.all([
      listCoverStyles(store.root),
      modelVisionSupport(ctx, 'cover-style-analyze'),
    ])
    return json(res, 200, {
      styles: styles.map(withCoverStylePreviewUrl),
      warnings,
      visionSupport,
      activeTestJob: activeTestJobForSummary(store),
    })
  }
  if (path === 'cover-styles/item') {
    const id = url.searchParams.get('id')
    if (!isCustomStyleId(id)) return json(res, 400, { error: '无效的自定义封面风格 ID。' })
    const style = await readCustomCoverStyle(store.root, id)
    if (!style) return json(res, 404, { error: '自定义封面风格不存在。' })
    return json(res, 200, { style: withCoverStylePreviewUrl(style) })
  }
  if (path === 'cover-styles/preview') {
    try {
      const { buffer, contentType } = await readCustomStylePreview(store.root, url.searchParams.get('id'))
      res.setHeader('content-type', contentType)
      res.setHeader('cache-control', 'private, no-store')
      return res.end(buffer)
    } catch (err) {
      return json(res, err.status || 404, { error: err.message || '预览图不存在。' })
    }
  }
  if (path === 'cover-styles/draft-preview') {
    try {
      const { buffer, contentType } = await readDraftPreview(store.root, url.searchParams.get('token'))
      res.setHeader('content-type', contentType)
      res.setHeader('cache-control', 'private, no-store')
      return res.end(buffer)
    } catch (err) {
      return json(res, err.status || 404, { error: err.message || '试生成样图不存在。' })
    }
  }
  if (path === 'cover-styles/test-status') {
    pruneCoverStyleTestJobs(store)
    const reg = testJobRegistry(store)
    const requestedId = url.searchParams.get('jobId')
    if (requestedId) {
      const job = reg.jobs.get(requestedId)
      if (!job) return json(res, 404, { error: '试生成任务不存在或已过期。' })
      return json(res, 200, publicTestJob(job))
    }
    const running = findRunningTestJob(store, { prune: false })
    const job = running ?? (reg.latestId ? reg.jobs.get(reg.latestId) : null)
    return json(res, 200, publicTestJob(job))
  }
  if (path === 'inline-styles') {
    const [catalog, visionSupport] = await Promise.all([
      readInlineStyleCatalog(join(store.root, 'skills'), { storeRoot: store.root }),
      modelVisionSupport(ctx, 'inline-style-analyze'),
    ])
    return json(res, 200, {
      styles: catalog.styles.map(withInlineStylePreviewUrl),
      warnings: catalog.warnings,
      visionSupport,
      activeTestJob: activeInlineTestJobForSummary(store),
    })
  }
  if (path === 'inline-styles/item') {
    const id = url.searchParams.get('id')
    if (!isCustomInlineStyleId(id)) return json(res, 400, { error: '无效的自定义插图风格 ID。' })
    const style = await readCustomInlineStyle(store.root, id)
    if (!style) return json(res, 404, { error: '自定义插图风格不存在。' })
    return json(res, 200, { style: withInlineStylePreviewUrl(style) })
  }
  if (path === 'inline-styles/preview') {
    try {
      const { buffer, contentType } = await readCustomInlineStylePreview(store.root, url.searchParams.get('id'))
      res.setHeader('content-type', contentType)
      res.setHeader('cache-control', 'private, no-store')
      return res.end(buffer)
    } catch (err) {
      return json(res, err.status || 404, { error: err.message || '预览图不存在。' })
    }
  }
  if (path === 'inline-styles/style-ref') {
    try {
      const { buffer, contentType } = await readCustomInlineStyleReference(store.root, url.searchParams.get('id'))
      res.setHeader('content-type', contentType)
      res.setHeader('cache-control', 'private, no-store')
      return res.end(buffer)
    } catch (err) {
      return json(res, err.status || 404, { error: err.message || '风格参考图不存在。' })
    }
  }
  if (path === 'inline-styles/draft-preview') {
    try {
      const { buffer, contentType } = await readInlineDraftPreview(store.root, url.searchParams.get('token'))
      res.setHeader('content-type', contentType)
      res.setHeader('cache-control', 'private, no-store')
      return res.end(buffer)
    } catch (err) {
      return json(res, err.status || 404, { error: err.message || '试生成样图不存在。' })
    }
  }
  if (path === 'inline-styles/test-status') {
    pruneInlineStyleTestJobs(store)
    const reg = inlineTestJobRegistry(store)
    const requestedId = url.searchParams.get('jobId')
    if (requestedId) {
      const job = reg.jobs.get(requestedId)
      if (!job) return json(res, 404, { error: '试生成任务不存在或已过期。' })
      return json(res, 200, publicTestJob(job))
    }
    const running = findRunningInlineTestJob(store, { prune: false })
    const job = running ?? (reg.latestId ? reg.jobs.get(reg.latestId) : null)
    return json(res, 200, publicTestJob(job))
  }
  if (path === 'xhs-templates') {
    const { templates, warnings } = await listPersonalTemplates(store.root)
    return json(res, 200, {
      templates: templates.map(r => toTemplateSummary(r)),
      warnings,
    })
  }
  if (path === 'xhs-templates/item') {
    const id = url.searchParams.get('id') ?? ''
    if (!isPersonalXhsTemplateId(id)) return json(res, 400, { error: '无效的个人模板 ID。' })
    const record = await getPersonalTemplate(store.root, id)
    if (!record) return json(res, 404, { error: '个人模板不存在。', code: 'template_not_found' })
    return json(res, 200, {
      template: {
        ...toTemplateSummary(record),
        spec: record.spec,
      },
    })
  }
  if (path === 'xhs-templates/preview') {
    const id = url.searchParams.get('id') ?? ''
    const role = url.searchParams.get('role') ?? ''
    const preview = await readPersonalTemplatePreview(store.root, id, role)
    if (!preview) return json(res, 404, { error: '个人模板样张不存在。' })
    res.statusCode = 200
    res.setHeader('content-type', preview.contentType || 'image/svg+xml; charset=utf-8')
    res.setHeader('cache-control', 'private, no-store')
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('content-security-policy', PREVIEW_SVG_CSP)
    return res.end(Buffer.from(preview.svg, 'utf8'))
  }
  const article = mustFind(await store.read(), url.searchParams.get('id'))
  if (path === 'article/export') {
    try {
      const exported = await buildArticleExport(store.root, article, await prepStore.read())
      res.setHeader('content-type', 'application/zip')
      res.setHeader('content-disposition', 'attachment; filename="article-export.zip"')
      res.setHeader('cache-control', 'private, no-store')
      return res.end(exported.buffer)
    } catch (err) {
      return json(res, err.status || 500, { error: err.message || '文章导出失败。' })
    }
  }
  if (path === 'inline-diagrams/image') {
    if (article.archivedAt) return json(res, 409, { error: '归档稿件不能读取插图。' })
    try {
      const asset = url.searchParams.get('asset')
      const diagramId = url.searchParams.get('diagram') ?? article.inlineDiagrams?.find(item => item.assetId === asset || item.history?.some(h => h?.assetId === asset))?.id
      const image = await readInlineAsset(store.root, article, diagramId, asset)
      const diagram = article.inlineDiagrams?.find(item => item.id === diagramId)
      res.setHeader('content-type', 'image/png')
      res.setHeader('cache-control', 'private, max-age=31536000, immutable')
      if (url.searchParams.has('download')) {
        const title = String(diagram?.title ?? '正文插图').replace(/[\r\n]+/g, ' ').trim().slice(0, 60) || '正文插图'
        const filename = encodeURIComponent(`${title}.png`).replace(/'/g, '%27')
        res.setHeader('content-disposition', `attachment; filename="inline-diagram.png"; filename*=UTF-8''${filename}`)
      }
      return res.end(image)
    } catch (err) {
      return json(res, err.status || 404, { error: err.message || '插图文件不存在' })
    }
  }
  if (path === 'cover/image') {
    const id = url.searchParams.get('asset')
    const run = coverRuns(article).find(run => run.images.some(image => image.id === id))
    if (!run) return json(res, 404, { error: '未找到封面' })
    const format = run.format ?? 'png'
    let image
    try {
      image = await readCover(store.root, id, format)
    } catch {
      return json(res, 404, { error: '封面文件不存在' })
    }
    res.setHeader('content-type', `image/${format}`)
    res.setHeader('cache-control', 'private, no-store')
    if (url.searchParams.has('download')) {
      const liveStyle = await resolveCoverStyle(store.root, run.style)
      const filename = coverDownloadName(article, run, id, liveStyle?.name ?? '')
      const encoded = encodeURIComponent(filename).replace(/'/g, '%27')
      res.setHeader('content-disposition', `attachment; filename="cover.${format}"; filename*=UTF-8''${encoded}`)
    }
    return res.end(image)
  }
  if (path === 'revisions') {
    res.setHeader('cache-control', 'private, no-store')
    return json(res, 200, { revisions: revisionChanges(article) })
  }
  if (path === 'markdown') return json(res, 200, { markdown: toMarkdown(article) })
  if (path === 'derive/markdown') {
    const target = url.searchParams.get('target') || 'blog'
    const settings = await readSettings(store.root)
    return json(res, 200, { ...toPortableMarkdown(article, { target, fixedLines: settings.fixedLines }), target })
  }
  if (path === 'detection-text') {
    const settings = await readSettings(store.root)
    return json(res, 200, { text: await detectionText(toMarkdown(article), settings.fixedLines) })
  }
  if (path === 'layout') {
    const settings = await readSettings(store.root)
    const style = article.bannerStyle ?? DEFAULT_BANNER
    const banner = style === 'none' ? null : article.banners?.[style]?.spec ?? null
    const studioOptions = {
      banner: bannerView(article), followCard: article.followCard === true,
      endMark: normalizeEndMark(article.endMark, 'horizon'),
      imageFrame: normalizeImageFrame(article.imageFrame, 'window'),
      layoutPreferences: article.layoutPreferences ?? null,
    }
    const fingerprint = layoutFingerprint(article)
    const { html, report } = await renderLayout(toMarkdown(article), {
      ...resolveLayoutPreferences(settings, article), banner, followCard: studioOptions.followCard, endMark: studioOptions.endMark, imageFrame: studioOptions.imageFrame, brand: settings.brand, studioOptions,
    })
    return json(res, 200, { html, report, fingerprint })
  }
  return json(res, 404, { error: '没有这个接口' })
}

// src/cover-routes.js
// /dsh-xiaoyue-write-flow/cover/* 等封面与样式模板接口 接口。host.js 在 route() 里分流到这里。
import { COVER_FORMATS, COVER_PROVIDER_META, COVER_RESOLUTIONS, MAX_COVER_COUNT, providerFormats, providerMeta } from './cover-options.js'
import { CUSTOM_COVER_STYLE_LIMITS, extractTemplateSlots } from './cover-styles.js'
import { CUSTOM_INLINE_STYLE_LIMITS, analyzeCustomInlineStyle, deleteCustomInlineStyle, prepareInlineStyleReferenceImage, saveCustomInlineStyle, validateCustomInlineStylePreviewDraft } from './custom-inline-styles.js'
import { analyzeCustomCoverStyle, deleteCustomCoverStyle, previewCustomCoverStyle, resolveCoverReferenceImage, resolveCoverStyle, saveCustomCoverStyle } from './custom-cover-styles.js'
import { busyLeaseMessage, readActiveJobLeaseSync } from './job-lease.js'
import { coverRuns } from './duplicate-article.js'
import { createPersonalTemplate, deletePersonalTemplate, renamePersonalTemplate, toTemplateSummary } from './xhs-personal-templates.js'
import { findBlocked, loadCoverBlocklist } from './cover-prompt.js'
import { hasImageProviderAuth, imageProviderConfig, readSettings } from './settings.js'
import { join } from 'node:path'
import { normalizeCoverSquareFocus } from './wechat-meta.js'
import { previewCustomInlineStyle } from './custom-inline-style-preview.js'
import { randomUUID } from 'node:crypto'
import { readCover } from './cover.js'
import { readInlineStyleCatalog } from './inline-skill.js'
import { resolveMode } from './xhs-style-kits.js'
import { bytes as templateJsonBytes } from './xhs-template-shared.js'
import { touch } from './article.js'
import { activeCoverJob } from './active-jobs.js'
import { startCover } from './cover-jobs.js'
import { mustActive, mustFind } from './guards.js'
import { json, withTemplateConflictBody } from './http-utils.js'
import { minimaxTimeoutHint } from './job-errors.js'
import { coverTestStore, findRunningInlineTestJob, findRunningTestJob, inlineTestJobRegistry, inlineTestStore, pruneCoverStyleTestJobs, pruneInlineStyleTestJobs, publicTestJob, testJobRegistry, withCoverStylePreviewUrl, withInlineStylePreviewUrl } from './test-jobs.js'

export function isCoverPath(path) {
  return path.startsWith('cover/') || path.startsWith('cover-styles/') || path.startsWith('inline-styles/') || path.startsWith('xhs-templates')
}

export async function routeCover(deps, req, res, path, url, helpers) {
  const { ctx, store, pipeline, selection = null, ownerId = null, hostLabel = 'dsh' } = deps
  const { ok, readBody } = helpers

  const body = await readBody()
  switch (path) {
    case 'cover/select': {
      await store.update(async state => {
        const article = mustFind(state, body.id, selection)
        if (activeCoverJob(store, article.id, ownerId)) {
          throw Object.assign(new Error('请等当前封面生成结束后再切换。'), { status: 409 })
        }
        const runs = coverRuns(article)
        const run = runs.find(entry => entry.images.some(image => image.id === body.asset))
        if (!run) throw Object.assign(new Error('这篇文章没有这张封面。'), { status: 404 })
        const { title, prompt, style, styleName, model, createdAt, resolution, count, format, provider } = run
        try {
          await readCover(store.root, body.asset, format)
        } catch {
          throw Object.assign(new Error('封面文件不存在。'), { status: 404 })
        }
        article.coverRuns = runs
        article.cover = {
          id: body.asset, title, prompt, style,
          ...(styleName ? { styleName } : {}),
          model, createdAt, resolution, count, format, provider,
        }
        touch(article)
      })
      return ok()
    }
    case 'cover/square-focus': {
      const raw = body?.focus
      if (raw === undefined || raw === null || raw === '' || !Number.isFinite(Number(raw))) {
        return json(res, 400, { error: '请提供有效的 1:1 裁切位置（0 到 1 之间）。' })
      }
      const focus = normalizeCoverSquareFocus(Number(raw))
      await store.update(state => {
        const article = mustFind(state, body.id, selection)
        article.coverSquareFocus = focus
        touch(article)
      })
      return ok()
    }
    case 'cover/generate': {
      const resolved = await resolveCoverStyle(store.root, body.style)
      if (!resolved) return json(res, 400, { error: '请先选择封面风格。' })
      const article = mustFind(await store.read(), body.id, selection)
      mustActive(article, '归档稿件不能生成封面，请先恢复。')
      const remoteCover = readActiveJobLeaseSync(store.root, article.id, 'cover', ownerId)
      if (remoteCover) return json(res, 409, { error: busyLeaseMessage(remoteCover, '封面生成'), code: 'CROSS_HOST_JOB_BUSY' })
      if (!article.title?.trim() || !article.blocks.length) return json(res, 400, { error: '请先选定标题并填写正文。' })
      const { resolution = '2K', count = 1, format = 'png' } = body
      if (!COVER_RESOLUTIONS.includes(resolution) || !COVER_FORMATS.includes(format) ||
          !Number.isInteger(count) || count < 1 || count > MAX_COVER_COUNT) {
        return json(res, 400, { error: '请选择有效的分辨率、格式和生成张数（1 至 4）。' })
      }
      const settings = await readSettings(store.root)
      const provider = settings.coverProvider
      if (!providerFormats(provider).includes(format)) return json(res, 400, { error: '当前封面提供方只支持 png 格式。' })
      const meta = providerMeta(provider)
      const { apiKey, model, baseUrl, compat } = imageProviderConfig(settings, provider)
      if (!(await hasImageProviderAuth(store.root, settings, provider))) return json(res, 400, { error: meta.missingKeyError })
      const { referenceImage: resolvedRef, referenceKind } = await resolveCoverReferenceImage(store.root, resolved, settings, provider)
      const started = startCover(deps, article, apiKey, {
        style: resolved.id,
        styleName: resolved.name,
        resolution: meta.fixedResolution ? null : resolution,
        count,
        format,
        model,
        provider,
        baseUrl,
        compat,
        referenceImage: referenceKind === 'portrait' ? resolvedRef : null,
        runtimeReferenceImage: referenceKind === 'style' ? resolvedRef : null,
        referenceKind,
        persona: settings.persona,
        customStyle: resolved.source === 'custom' ? resolved : null,
      })
      return ok()
    }
    case 'cover-styles/analyze': {
      const result = await analyzeCustomCoverStyle(ctx, {
        referenceImages: body.referenceImages,
        requirement: body.requirement,
        draft: body.draft,
        adjustment: body.adjustment,
      })
      return json(res, 200, result)
    }
    case 'cover-styles/test-generate': {
      const runningBefore = findRunningTestJob(store)
      if (runningBefore) {
        return json(res, 409, { error: '当前已有样图正在试生成，请等待完成后再试。', activeJobId: runningBefore.jobId })
      }
      const resolution = body.resolution ?? '1K'
      if (!COVER_RESOLUTIONS.includes(resolution)) {
        return json(res, 400, { error: '请选择有效的试生成分辨率（1K、1.5K 或 2K）。' })
      }
      const template = typeof body.draft?.template === 'string' ? body.draft.template.replace(/\r\n?/g, '\n').trim() : ''
      if (!template || template.length > CUSTOM_COVER_STYLE_LIMITS.maxTemplate) {
        return json(res, 400, { error: `提示词模板不能为空，且不超过 ${CUSTOM_COVER_STYLE_LIMITS.maxTemplate} 字。` })
      }
      if (extractTemplateSlots(template).length < CUSTOM_COVER_STYLE_LIMITS.minSlots) {
        return json(res, 400, { error: `提示词模板至少需要包含 ${CUSTOM_COVER_STYLE_LIMITS.minSlots} 个 {{...}} 占位符。` })
      }
      const guidance = typeof body.draft?.guidance === 'string' ? body.draft.guidance.replace(/\r\n?/g, '\n').trim() : ''
      if (guidance.length > CUSTOM_COVER_STYLE_LIMITS.maxGuidance) {
        return json(res, 400, { error: `填空指引不能超过 ${CUSTOM_COVER_STYLE_LIMITS.maxGuidance} 字。` })
      }
      const blocked = findBlocked(await loadCoverBlocklist(), template)
      if (blocked) {
        return json(res, 400, { error: `提示词模板包含封面禁用词「${blocked}」，请修改后再试生成。` })
      }
      const settings = await readSettings(store.root)
      const provider = settings.coverProvider
      const meta = Object.hasOwn(COVER_PROVIDER_META, provider) ? COVER_PROVIDER_META[provider] : null
      if (!meta) return json(res, 400, { error: '请选择有效的生图提供方。' })
      if (!(await hasImageProviderAuth(store.root, settings, provider))) return json(res, 400, { error: meta.missingKeyError })

      // 异步校验完成后同步复查单活锁，消除 TOCTOU 并发双生图竞态
      const runningNow = findRunningTestJob(store)
      if (runningNow) {
        return json(res, 409, { error: '当前已有样图正在试生成，请等待完成后再试。', activeJobId: runningNow.jobId })
      }

      const reg = testJobRegistry(store)
      const jobId = randomUUID()
      const job = { jobId, status: 'running', stage: 'prompt', createdAt: Date.now(), finishedAt: null, result: null, error: null, consumed: false }
      reg.jobs.set(jobId, job)
      reg.latestId = jobId

      void (async () => {
        try {
          const preview = await previewCustomCoverStyle(ctx, store.root, settings, {
            draft: body.draft,
            testTitle: body.testTitle,
            testMarkdown: body.testMarkdown,
            resolution,
            styleReferenceImage: body.styleReferenceImage ?? null,
            onStage: stage => { job.stage = stage },
          }, deps.fetchImpl)
          job.result = {
            draftToken: preview.draftToken,
            previewUrl: `dsh-xiaoyue-write-flow/cover-styles/draft-preview?${new URLSearchParams({ token: preview.draftToken })}`,
            prompt: preview.prompt,
            format: preview.format,
            provider: preview.provider,
            model: preview.model,
          }
          job.status = 'succeeded'
        } catch (err) {
          const timeout = minimaxTimeoutHint(err, provider, '样例封面生成', job.stage)
          job.error = timeout?.message
            ?? (err.name === 'TimeoutError' ? '试生成样图超时，请重试。' : (err.message || '试生成样图失败。'))
          job.status = 'failed'
        } finally {
          job.finishedAt = Date.now()
          pruneCoverStyleTestJobs(store)
        }
      })()

      return json(res, 200, publicTestJob(job))
    }
    case 'cover-styles/save': {
      const saved = await saveCustomCoverStyle(store.root, body)
      coverTestStore.markConsumed(store, body.previewDraftToken)
      return json(res, 200, {
        style: withCoverStylePreviewUrl(saved.style),
        styles: saved.styles.map(withCoverStylePreviewUrl),
        warnings: saved.warnings,
      })
    }
    case 'cover-styles/delete': {
      const after = await deleteCustomCoverStyle(store.root, body.id)
      return json(res, 200, {
        styles: after.styles.map(withCoverStylePreviewUrl),
        warnings: after.warnings,
      })
    }
    case 'inline-styles/analyze': {
      const result = await analyzeCustomInlineStyle(ctx, {
        referenceImages: body.referenceImages,
        requirement: body.requirement,
        draft: body.draft,
        adjustment: body.adjustment,
      })
      return json(res, 200, result)
    }
    case 'inline-styles/test-generate': {
      const runningBefore = findRunningInlineTestJob(store)
      if (runningBefore) {
        return json(res, 409, { error: '当前已有插图样图正在试生成，请等待完成后再试。', activeJobId: runningBefore.jobId })
      }
      const validatedDraft = validateCustomInlineStylePreviewDraft(body.draft)
      if (validatedDraft.useStyleReference && body.styleReferenceImage) {
        prepareInlineStyleReferenceImage(body.styleReferenceImage)
      }
      const testMarkdown = typeof body.testMarkdown === 'string' ? body.testMarkdown.trim() : ''
      if (!testMarkdown) return json(res, 400, { error: '请填写一段测试正文。' })
      if (testMarkdown.length > CUSTOM_INLINE_STYLE_LIMITS.maxTestMarkdown) {
        return json(res, 400, { error: `测试正文不能超过 ${CUSTOM_INLINE_STYLE_LIMITS.maxTestMarkdown} 字。` })
      }
      const settings = await readSettings(store.root)
      const provider = settings.coverProvider
      const meta = Object.hasOwn(COVER_PROVIDER_META, provider) ? COVER_PROVIDER_META[provider] : null
      if (!meta) return json(res, 400, { error: '请选择有效的生图提供方。' })
      if (!(await hasImageProviderAuth(store.root, settings, provider))) return json(res, 400, { error: meta.missingKeyError })
      const runningNow = findRunningInlineTestJob(store)
      if (runningNow) {
        return json(res, 409, { error: '当前已有插图样图正在试生成，请等待完成后再试。', activeJobId: runningNow.jobId })
      }
      const reg = inlineTestJobRegistry(store)
      const jobId = randomUUID()
      const job = { jobId, status: 'running', stage: 'analyzing', createdAt: Date.now(), finishedAt: null, result: null, error: null, consumed: false }
      reg.jobs.set(jobId, job)
      reg.latestId = jobId
      void (async () => {
        try {
          const preview = await previewCustomInlineStyle(ctx, store.root, settings, {
            draft: body.draft,
            testMarkdown,
            styleReferenceImage: body.styleReferenceImage ?? null,
            onStage: stage => { job.stage = stage },
          }, deps.fetchImpl)
          job.result = {
            draftToken: preview.draftToken,
            previewUrl: `dsh-xiaoyue-write-flow/inline-styles/draft-preview?${new URLSearchParams({ token: preview.draftToken })}`,
            prompt: preview.prompt,
            diagram: preview.diagram,
            format: preview.format,
            provider: preview.provider,
            model: preview.model,
          }
          job.status = 'succeeded'
        } catch (err) {
          const timeout = minimaxTimeoutHint(err, provider, '插图样图', job.stage)
          job.error = timeout?.message
            ?? (err.name === 'TimeoutError' ? '试生成插图样图超时，请重试。' : (err.message || '试生成插图样图失败。'))
          job.status = 'failed'
        } finally {
          job.finishedAt = Date.now()
          pruneInlineStyleTestJobs(store)
        }
      })()
      return json(res, 200, publicTestJob(job))
    }
    case 'inline-styles/save': {
      const saved = await saveCustomInlineStyle(store.root, body)
      inlineTestStore.markConsumed(store, body.previewDraftToken)
      const catalog = await readInlineStyleCatalog(join(store.root, 'skills'), { storeRoot: store.root })
      return json(res, 200, {
        style: withInlineStylePreviewUrl(saved.style),
        styles: catalog.styles.map(withInlineStylePreviewUrl),
        warnings: catalog.warnings,
      })
    }
    case 'inline-styles/delete': {
      await deleteCustomInlineStyle(store.root, body.id)
      const catalog = await readInlineStyleCatalog(join(store.root, 'skills'), { storeRoot: store.root })
      return json(res, 200, {
        styles: catalog.styles.map(withInlineStylePreviewUrl),
        warnings: catalog.warnings,
      })
    }
    case 'xhs-templates': {
      if (templateJsonBytes(body) > 512 * 1024) {
        return json(res, 413, { error: '模板收藏请求体积超出预算上限。' })
      }
      const articleId = typeof body?.source?.articleId === 'string' ? body.source.articleId.trim() : ''
      const runId = typeof body?.source?.runId === 'string' ? body.source.runId.trim() : ''
      if (!articleId || !runId) {
        return json(res, 400, { error: '缺少来源文章或版本标识。' })
      }
      const state = await store.read()
      const article = state.articles.find(a => a.id === articleId)
      if (!article) {
        return json(res, 404, { error: '未找到来源文章，无法收藏为个人模板。', code: 'source_not_found' })
      }
      const run = (Array.isArray(article.xhsRuns) ? article.xhsRuns.find(r => r && r.id === runId) : null)
        || (article.derivatives?.xhs && (article.derivatives.xhs.id === runId || runId === 'current') ? article.derivatives.xhs : null)
      if (!run) {
        return json(res, 404, { error: '未找到来源小红书版本，请刷新后重试。', code: 'source_not_found' })
      }
      // 'current' 随时间指向不同版本，落盘前换成真实 run.id，保证来源去重与冲突判断不串版
      if (runId === 'current' && typeof run.id === 'string' && run.id) {
        body.source = { ...body.source, runId: run.id }
      }
      const sourceMode = resolveMode(run.payload || {})
      if (sourceMode !== 'auto' && sourceMode !== 'personal') {
        return json(res, 400, { error: '首版仅支持收藏自由发挥或个人模板生成的作品。', code: 'unsupported_source_mode' })
      }
      const created = await createPersonalTemplate(store.root, body)
      return json(res, created.status, {
        ...created,
        ...(created.template ? { template: toTemplateSummary(created.template) } : {}),
      })
    }
    case 'xhs-templates/rename': {
      const updated = await withTemplateConflictBody(res, () => renamePersonalTemplate(store.root, {
        id: body?.id,
        name: body?.name,
        expectedRevision: body?.expectedRevision,
      }))
      if (!updated) return
      return json(res, 200, { template: toTemplateSummary(updated) })
    }
    case 'xhs-templates/delete': {
      const deleted = await withTemplateConflictBody(res, () => deletePersonalTemplate(store.root, {
        id: body?.id,
        expectedRevision: Number.isInteger(body?.expectedRevision) ? body.expectedRevision : null,
      }))
      if (!deleted) return
      return json(res, 200, deleted)
    }
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

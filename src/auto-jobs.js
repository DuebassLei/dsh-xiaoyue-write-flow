import { join } from 'node:path'
import { touch } from './article.js'
import { MAX_COVER_COUNT, providerMeta } from './cover-options.js'
import { resolveCoverReferenceImage, resolveCoverStyle } from './custom-cover-styles.js'
import { imageHost } from './image-host.js'
import { analyzeInlineDiagrams, sourceHash } from './inline-diagrams.js'
import { loadInlineStyle } from './inline-skill.js'
import { readActiveJobLeaseSync } from './job-lease.js'
import { hasImageProviderAuth, imageProviderConfig, readSettings } from './settings.js'
import { activeDiagramJob } from './active-jobs.js'
import { startCover } from './cover-jobs.js'
import { mustFind } from './guards.js'
import { startInlineGeneration, startInlineInsertion } from './inline-jobs.js'
import { diagramJobMap } from './job-stores.js'

export async function normalizeAutoGenerate(storeRoot, auto) {
  if (!auto || typeof auto !== 'object') return null
  const result = {}
  if (auto.cover) {
    const style = await resolveCoverStyle(storeRoot, auto.cover.style ?? 'classic')
    if (!style) throw Object.assign(new Error('封面风格不存在，请重新选择。'), { status: 400 })
    result.cover = { style: style.id, count: Math.min(Math.max(Number(auto.cover.count) || 1, 1), MAX_COVER_COUNT) }
  }
  if (auto.inline) {
    const style = await loadInlineStyle(auto.inline.style, join(storeRoot, 'skills'), { storeRoot })
    result.inline = { style: style.id }
  }
  return Object.keys(result).length ? result : null
}

export async function waitPipelineIdle(deps, articleId) {
  for (let i = 0; i < 1800; i++) {
    const article = mustFind(await deps.store.read(), articleId)
    if (article.archivedAt) return null
    if (deps.pipeline.job(articleId)) {
      await new Promise(resolve => setTimeout(resolve, 250))
      continue
    }
    // 从选题写时正文要等 draft 写完才有；等不到内容说明写作失败或超时，静默放弃。
    if (!article.title?.trim() || !article.blocks.length) return null
    return article
  }
  return null
}

export function startAutoGenerate(deps, articleId) {
  const run = async () => {
    // draft/titles 是异步启动的，先等写作结束，否则新建稿还是空壳会被误判跳过。
    const waited = await waitPipelineIdle(deps, articleId)
    if (!waited) return
    const settings = await readSettings(deps.store.root)
    const article = waited
    // 自动链共用封面/插图两套 lease：别的任务在跑时静默跳过，不抢占也不报错。
    if (readActiveJobLeaseSync(deps.store.root, articleId, 'cover', deps.ownerId) ||
        readActiveJobLeaseSync(deps.store.root, articleId, 'diagram', deps.ownerId)) return
    const authed = await hasImageProviderAuth(deps.store.root, settings, settings.coverProvider)
    if (!authed) {
      const meta = providerMeta(settings.coverProvider)
      await deps.store.update(state => {
        const current = state.articles.find(item => item.id === articleId)
        if (!current) return
        current.autoGenerate = null
        current.notice = {
          error: true,
          text: `未配置可用的生图服务，已跳过自动配图：${meta.missingKeyError}`,
          at: new Date().toISOString(),
        }
        touch(current)
      })
      return
    }
    if (article.autoGenerate?.cover) {
      const { style, count = 1 } = article.autoGenerate.cover
      const resolved = await resolveCoverStyle(deps.store.root, style)
      if (resolved) {
        const provider = settings.coverProvider
        const meta = providerMeta(provider)
        const { apiKey, model, baseUrl, compat } = imageProviderConfig(settings, provider)
        const { referenceImage: resolvedRef, referenceKind } = await resolveCoverReferenceImage(deps.store.root, resolved, settings, provider)
        const started = startCover(deps, article, apiKey, {
          style: resolved.id,
          styleName: resolved.name,
          resolution: meta.fixedResolution ? null : '2K',
          count: Math.min(Math.max(Number(count) || 1, 1), MAX_COVER_COUNT),
          format: 'png',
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
        await started?.done?.catch(() => {})
      }
    }
    if (article.autoGenerate?.inline) {
      await runAutoInline(deps, articleId, article.autoGenerate.inline.style)
    }
    await deps.store.update(state => {
      const current = state.articles.find(item => item.id === articleId)
      if (!current) return
      current.autoGenerate = null
      touch(current)
    })
  }
  void run().catch(() => {})
}

export async function runAutoInline(deps, articleId, style) {
  let analyzed
  try {
    analyzed = await analyzeInlineDiagrams(deps.ctx, deps.store, { id: articleId, skillsDir: join(deps.store.root, 'skills') })
  } catch {
    return
  }
  if (analyzed.stale || analyzed.empty || !analyzed.count) return
  const settings = await readSettings(deps.store.root)
  if (!(await hasImageProviderAuth(deps.store.root, settings, settings.coverProvider))) return
  const selectedStyle = await loadInlineStyle(style, join(deps.store.root, 'skills'), { storeRoot: deps.store.root })
  const host = imageHost(settings)
  const wait = async predicate => {
    for (let i = 0; i < 1800; i++) {
      const state = await deps.store.read()
      const current = state.articles.find(item => item.id === articleId)
      if (!current || current.archivedAt) return null
      if (predicate(current)) return current
      if (!diagramJobMap(deps.store).has(articleId) && !readActiveJobLeaseSync(deps.store.root, articleId, 'diagram', deps.ownerId)) {
        if (i > 0 && !activeDiagramJob(deps.store, articleId, deps.ownerId)) return current
      }
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    return null
  }
  for (;;) {
    const target = await deps.store.read().then(state => {
      const current = state.articles.find(item => item.id === articleId)
      if (!current || current.archivedAt) return null
      return (current.inlineDiagrams ?? []).find(diagram => diagram.status === 'suggested') ?? null
    })
    if (!target) break
    try {
      startInlineGeneration(deps, articleId, target.id, selectedStyle.id, selectedStyle.name, settings)
    } catch {
      break
    }
    await wait(current => (current.inlineDiagrams ?? []).some(diagram => diagram.id === target.id && (diagram.status === 'generated' || diagram.status === 'failed')))
    const generated = await deps.store.read().then(state => {
      const current = state.articles.find(item => item.id === articleId)
      return current?.inlineDiagrams?.find(diagram => diagram.id === target.id) ?? null
    })
    if (!generated || generated.status !== 'generated' || !generated.assetId) continue
    if (!host) continue
    try {
      startInlineInsertion(deps, articleId, target.id, generated.currentAnchorHash ?? sourceHash(generated.brief ?? ''), false, host)
    } catch {
      break
    }
    await wait(() => true)
  }
}

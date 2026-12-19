// src/style-routes.js
// /dsh-xiaoyue-write-flow/style/* 接口。host.js 在 route() 里分流到这里。
import { analyzeWritingStyle, applyWritingStyle, deleteManualStyle, previewWritingStyle, readStyleLibrary, restoreDefaultStyle, saveManualStyle, switchWritingStyle } from './writing-style.js'
import { join } from 'node:path'
import { normalizeStyleProfile } from './writing-style-shared.js'
import { readSettings } from './settings.js'
import { skillSources } from './ai.js'
import { toMarkdown } from './article.js'
import { json } from './http-utils.js'
import { renderStylePreviewMarkdown } from './snapshot-view.js'

export function isStylePath(path) {
  return path.startsWith('style/')
}

export async function routeStyle(deps, req, res, path, url, helpers) {
  const { ctx, store, pipeline, selection = null, ownerId = null, hostLabel = 'dsh' } = deps
  const { readBody } = helpers

  const body = await readBody()
  switch (path) {
    case 'style/analyze': {
      const [state, settings] = await Promise.all([store.read(), readSettings(store.root)])
      const ids = Array.isArray(body.articleIds) ? body.articleIds : []
      const fromStore = ids
        .map(id => state.articles.find(a => a.id === id && !a.archivedAt))
        .filter(Boolean)
        .map(article => ({ title: article.title || article.topic || '未命名文章', text: toMarkdown(article) }))
      const pasted = (Array.isArray(body.pasted) ? body.pasted : [])
        .map(item => ({ title: String(item?.title ?? ''), text: String(item?.text ?? '') }))
      const controller = new AbortController()
      const onClose = () => { if (!res.writableEnded) controller.abort() }
      res.on?.('close', onClose)
      try {
        const result = await analyzeWritingStyle(ctx, [...fromStore, ...pasted], {
          userNote: body.userNote,
          fixedLines: settings.fixedLines,
          signal: controller.signal,
        })
        return json(res, 200, {
          ...result,
          previewMarkdown: await renderStylePreviewMarkdown(store.root, result.profile),
        })
      } finally {
        res.off?.('close', onClose)
      }
    }
    case 'style/render': {
      const profile = normalizeStyleProfile(body.profile)
      return json(res, 200, {
        profile,
        previewMarkdown: await renderStylePreviewMarkdown(store.root, profile),
      })
    }
    case 'style/preview': {
      const profile = normalizeStyleProfile(body.profile)
      const controller = new AbortController()
      const onClose = () => { if (!res.writableEnded) controller.abort() }
      res.on?.('close', onClose)
      try {
        const result = await previewWritingStyle(ctx, profile, body.topic, { signal: controller.signal })
        return json(res, 200, {
          ...result,
          previewMarkdown: await renderStylePreviewMarkdown(store.root, profile),
        })
      } finally {
        res.off?.('close', onClose)
      }
    }
    case 'style/apply': {
      const result = await applyWritingStyle(store.root, body.profile, {
        scopes: body.scopes,
        sampleTitles: body.sampleTitles,
        profileId: typeof body.profileId === 'string' ? body.profileId : '',
      })
      return json(res, 200, {
        ...result,
        library: await readStyleLibrary(store.root),
        previewMarkdown: await renderStylePreviewMarkdown(store.root, result.state.profile),
        skills: await skillSources(join(store.root, 'skills')),
      })
    }
    case 'style/switch': {
      try {
        const result = await switchWritingStyle(store.root, body.id, { scopes: body.scopes })
        return json(res, 200, {
          ...result,
          library: await readStyleLibrary(store.root),
          previewMarkdown: await renderStylePreviewMarkdown(store.root, result.state.profile),
          skills: await skillSources(join(store.root, 'skills')),
        })
      } catch (err) {
        if (err?.status === 404) return json(res, 404, { error: err.message })
        throw err
      }
    }
    case 'style/library/save': {
      try {
        const result = await saveManualStyle(store.root, {
          id: typeof body.id === 'string' ? body.id : '',
          name: body.name,
          profile: body.profile,
          activate: body.activate === true,
          scopes: body.scopes,
        })
        return json(res, 200, {
          ...result,
          library: await readStyleLibrary(store.root),
          previewMarkdown: result.state.profile
            ? await renderStylePreviewMarkdown(store.root, result.state.profile)
            : await renderStylePreviewMarkdown(store.root, result.profile),
          skills: await skillSources(join(store.root, 'skills')),
        })
      } catch (err) {
        if (err?.status === 400 || err?.status === 404) return json(res, err.status, { error: err.message })
        throw err
      }
    }
    case 'style/library/delete': {
      try {
        const result = await deleteManualStyle(store.root, body.id)
        return json(res, 200, {
          ...result,
          library: await readStyleLibrary(store.root),
          previewMarkdown: await renderStylePreviewMarkdown(store.root, result.state.profile),
          skills: await skillSources(join(store.root, 'skills')),
        })
      } catch (err) {
        if (err?.status === 400 || err?.status === 404) return json(res, err.status, { error: err.message })
        throw err
      }
    }
    case 'style/restore': {
      const result = await restoreDefaultStyle(store.root, { restoreBackup: body.restoreBackup === true })
      return json(res, 200, {
        ...result,
        library: await readStyleLibrary(store.root),
        previewMarkdown: await renderStylePreviewMarkdown(store.root, result.state.profile),
        skills: await skillSources(join(store.root, 'skills')),
      })
    }
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

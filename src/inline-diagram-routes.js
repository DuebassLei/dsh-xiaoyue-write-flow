// src/inline-diagram-routes.js
// /dsh-xiaoyue-write-flow/inline-diagrams/* 接口。host.js 在 route() 里分流到这里。
import { DIAGRAM_KINDS, createManualDiagram, inlineAnchorOccupied, sourceHash } from './inline-diagrams.js'
import { hasImageProviderAuth, readSettings } from './settings.js'
import { imageHost } from './image-host.js'
import { inlineDiagramAssetEntries, removeInlineImages } from './inline-assets.js'
import { join } from 'node:path'
import { loadInlineStyle } from './inline-skill.js'
import { providerMeta } from './cover-options.js'
import { activeDiagramJob } from './active-jobs.js'
import { mustBlock } from './guards.js'
import { json } from './http-utils.js'
import { activeInlineArticle, inlineRecord, startInlineAnalysis, startInlineGeneration, startInlineInsertion } from './inline-jobs.js'

export function isInlineDiagramPath(path) {
  return path.startsWith('inline-diagrams/')
}

export async function routeInlineDiagram(deps, req, res, path, url, helpers) {
  const { ctx, store, pipeline, selection = null, ownerId = null, hostLabel = 'dsh' } = deps
  const { snap, ok, readBody } = helpers

  const body = await readBody()
  switch (path) {
    case 'inline-diagrams/analyze': {
      const article = activeInlineArticle(await store.read(), body.id)
      if (body.blockId) mustBlock(article, body.blockId)
      startInlineAnalysis(deps, article.id, body.blockId ?? null)
      return ok()
    }
    case 'inline-diagrams/create': {
      const createdDiagramId = await store.update(state => {
        const article = activeInlineArticle(state, body.id)
        if (activeDiagramJob(store, article.id, ownerId)) throw Object.assign(new Error('请等当前插图任务结束后再操作。'), { status: 409 })
        const anchor = mustBlock(article, body.blockId)
        return createManualDiagram(article, anchor, body).id
      })
      return json(res, 200, { ...(await snap()), createdDiagramId })
    }
    case 'inline-diagrams/ignore':
    case 'inline-diagrams/restore': {
      await store.update(state => {
        const article = activeInlineArticle(state, body.id)
        if (activeDiagramJob(store, article.id, ownerId)) throw Object.assign(new Error('请等当前插图任务结束后再操作。'), { status: 409 })
        const diagram = inlineRecord(article, body.diagramId)
        if (path.endsWith('/ignore')) {
          if (article.blocks.some(block => block.id === diagram.insertedBlockId)) throw Object.assign(new Error('已插入的插图不能忽略，可以直接在正文中删除。'), { status: 409 })
          diagram.status = 'ignored'
        } else {
          if (inlineAnchorOccupied(article, diagram, diagram.anchorId)) throw Object.assign(new Error('这个段落已有插图候选，已保留原忽略状态。'), { status: 409 })
          diagram.status = diagram.insertedBlockId && article.blocks.some(block => block.id === diagram.insertedBlockId)
            ? 'inserted' : diagram.assetId ? 'generated' : 'suggested'
          diagram.error = null
        }
        article.inlineMessage = null
      })
      return ok()
    }
    case 'inline-diagrams/delete': {
      const removed = await store.update(state => {
        const article = activeInlineArticle(state, body.id)
        if (activeDiagramJob(store, article.id, ownerId)) throw Object.assign(new Error('请等当前插图任务结束后再操作。'), { status: 409 })
        const diagram = inlineRecord(article, body.diagramId)
        if (article.blocks.some(block => block.id === diagram.insertedBlockId)) throw Object.assign(new Error('已插入正文的插图不能直接删除，请先在正文中删除图片。'), { status: 409 })
        article.inlineDiagrams = article.inlineDiagrams.filter(item => item.id !== diagram.id)
        article.inlineMessage = null
        const remainingIds = new Set(inlineDiagramAssetEntries(article.inlineDiagrams).map(item => item.assetId))
        return inlineDiagramAssetEntries([diagram]).filter(item => !remainingIds.has(item.assetId))
      })
      if (removed.length) await removeInlineImages(store.root, removed).catch(() => {})
      return ok()
    }
    case 'inline-diagrams/select-version': {
      await store.update(state => {
        const article = activeInlineArticle(state, body.id)
        if (activeDiagramJob(store, article.id, ownerId)) throw Object.assign(new Error('请等当前插图任务结束后再操作。'), { status: 409 })
        const diagram = inlineRecord(article, body.diagramId)
        if (article.blocks.some(block => block.id === diagram.insertedBlockId)) throw Object.assign(new Error('已插入正文的插图不能直接切换版本，请先删除正文图片。'), { status: 409 })
        const version = (diagram.history ?? []).find(item => item?.assetId === body.assetId)
        if (!version) throw Object.assign(new Error('这个插图版本不存在。'), { status: 404 })
        Object.assign(diagram, {
          assetId: version.assetId,
          format: version.format ?? 'png',
          style: version.style,
          styleName: version.styleName,
          provider: version.provider,
          model: version.model,
          generatedAt: version.generatedAt ?? null,
          status: 'generated',
          error: null,
        })
        if (version.publicUrl) diagram.publicUrl = version.publicUrl
        else delete diagram.publicUrl
        delete diagram.insertedBlockId
        article.inlineMessage = null
      })
      return ok()
    }
    case 'inline-diagrams/generate': {
      const selectedStyle = await loadInlineStyle(body.style, join(store.root, 'skills'), { storeRoot: store.root })
      const article = activeInlineArticle(await store.read(), body.id)
      const diagram = inlineRecord(article, body.diagramId)
      if (!DIAGRAM_KINDS.includes(diagram.kind)) return json(res, 400, { error: '插图类型无效。' })
      if (article.blocks.some(block => block.id === diagram.insertedBlockId)) return json(res, 409, { error: '这张插图已插入正文；如需重画，请先删除正文图片。' })
      const anchor = mustBlock(article, diagram.anchorId)
      if (diagram.pendingAnalysis) return json(res, 409, { error: '换位置后需要按新段落重新分析，请先点击「刷新建议」。' })
      if (sourceHash(anchor.text) !== diagram.sourceHash) return json(res, 409, { error: '段落已改动；如需按新内容重画，请删除这条记录后用「指定段落」重新分析；插入旧图则需明确确认。' })
      const settings = await readSettings(store.root)
      const meta = providerMeta(settings.coverProvider)
      if (!(await hasImageProviderAuth(store.root, settings, settings.coverProvider))) return json(res, 400, { error: meta.missingKeyError })
      startInlineGeneration(deps, article.id, diagram.id, body.style, selectedStyle.name, settings)
      return ok()
    }
    case 'inline-diagrams/reanchor': {
      await store.update(state => {
        const article = activeInlineArticle(state, body.id)
        if (activeDiagramJob(store, article.id, ownerId)) throw Object.assign(new Error('请等当前插图任务结束后再操作。'), { status: 409 })
        const diagram = inlineRecord(article, body.diagramId)
        if (article.blocks.some(block => block.id === diagram.insertedBlockId)) throw Object.assign(new Error('已插入正文的插图不能换位置，请直接在正文中处理图片。'), { status: 409 })
        const target = mustBlock(article, body.blockId)
        if (inlineAnchorOccupied(article, diagram, target.id)) throw Object.assign(new Error('这个段落已有插图候选，一个段落只保留一条。'), { status: 409 })
        diagram.anchorId = target.id
        if (!diagram.assetId) {
          diagram.pendingAnalysis = true
          if (['failed', 'interrupted'].includes(diagram.status)) diagram.status = 'suggested'
          diagram.error = null
        }
        article.inlineMessage = {
          error: false,
          text: diagram.assetId ? '已更换插入位置；旧图仍按原段落生成，不会自动重画。' : '已更新插图位置；请点击「刷新建议」按新段落重新分析后再生图。',
          at: new Date().toISOString(),
        }
      })
      return ok()
    }
    case 'inline-diagrams/insert': {
      if (!/^[a-f0-9]{64}$/.test(body.expectedAnchorHash ?? '')) return json(res, 400, { error: '缺少目标段落版本，请重新打开插入确认。' })
      const article = activeInlineArticle(await store.read(), body.id)
      const diagram = inlineRecord(article, body.diagramId)
      if (!['generated', 'inserted'].includes(diagram.status)) return json(res, 409, { error: '这条建议当前不能插入，请先恢复或重新生成。' })
      if (!diagram.assetId || diagram.format !== 'png') return json(res, 409, { error: '请先生成插图。' })
      const settings = await readSettings(store.root)
      if (!diagram.publicUrl && !imageHost(settings)) {
        return json(res, 400, { error: '请先在设置中配置图床；已生成的插图会保留，配置后可直接插入。' })
      }
      startInlineInsertion(deps, article.id, diagram.id, body.expectedAnchorHash, body.acceptStale === true, imageHost(settings))
      return ok()
    }
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

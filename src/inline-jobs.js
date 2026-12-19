import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { generateInlineImage, readInlineImage, recordInlineDiagramVersion, removeInlineImages, saveInlineImage } from './inline-assets.js'
import { analyzeInlineDiagrams, insertDiagramBlock, sourceHash } from './inline-diagrams.js'
import { uploadInlineImage } from './image-host.js'
import { acquireJobLeaseSync } from './job-lease.js'
import { imageProviderConfig } from './settings.js'
import { activeDiagramJob } from './active-jobs.js'
import { inlineError } from './job-errors.js'
import { mustBlock, mustFind } from './guards.js'
import { diagramJobMap } from './job-stores.js'

export function activeInlineArticle(state, id) {
  const article = mustFind(state, id)
  if (article.archivedAt) throw Object.assign(new Error('归档稿件不能操作插图，请先恢复。'), { status: 409 })
  return article
}

export function inlineRecord(article, diagramId) {
  const diagram = article.inlineDiagrams?.find(item => item.id === diagramId)
  if (!diagram) throw Object.assign(new Error('这条插图建议不存在'), { status: 404 })
  return diagram
}

export function inlineDiagramView(article, store, ownerId = null) {
  const job = activeDiagramJob(store, article.id, ownerId)
  return (article.inlineDiagrams ?? []).map(diagram => {
    const anchorIndex = article.blocks.findIndex(block => block.id === diagram.anchorId)
    const insertedIndex = article.blocks.findIndex(block => block.id === diagram.insertedBlockId && Boolean(diagram.publicUrl) && block.text.includes(diagram.publicUrl))
    let status = diagram.status
    if (status === 'generating' && (job?.kind !== 'generate' || job.diagramId !== diagram.id)) status = 'interrupted'
    if (status === 'inserted' && insertedIndex === -1) status = diagram.assetId ? 'generated' : 'suggested'
    return {
      ...diagram,
      status,
      anchorNumber: anchorIndex === -1 ? null : anchorIndex + 1,
      anchorExcerpt: anchorIndex === -1 ? null : article.blocks[anchorIndex].text.replace(/\s+/g, ' ').slice(0, 100),
      currentAnchorHash: anchorIndex === -1 ? null : sourceHash(article.blocks[anchorIndex].text),
      stale: anchorIndex !== -1 && sourceHash(article.blocks[anchorIndex].text) !== diagram.sourceHash,
      insertedBlockNumber: insertedIndex === -1 ? null : insertedIndex + 1,
      insertedBlockExists: insertedIndex !== -1,
    }
  })
}

export function startInlineJob(deps, articleId, job, run) {
  const { store, ownerId = null, hostLabel = 'dsh' } = deps
  const jobs = diagramJobMap(store)
  if (jobs.has(articleId)) throw Object.assign(new Error('这篇稿件已有一项插图任务进行中。'), { status: 409 })
  const label = job.kind === 'generate' ? '插图生成' : job.kind === 'insert' ? '插图插入' : '正文插图分析'
  const leaseHandle = store?.root
    ? acquireJobLeaseSync(store.root, articleId, 'diagram', {
      ownerId,
      host: hostLabel,
      label,
      kind: job.kind,
      jobId: job.diagramId || randomUUID(),
    })
    : null
  jobs.set(articleId, job)
  const execute = async () => {
    try {
      await run(job)
    } catch (err) {
      await store.update(state => {
        const article = state.articles.find(item => item.id === articleId)
        if (!article) return
        const message = inlineError(err, job.kind === 'generate' ? '插图生成' : job.kind === 'insert' ? '插图上传或插入' : '正文分析', job.provider)
        article.inlineMessage = { error: true, text: message, at: new Date().toISOString() }
        if (job.kind === 'generate') {
          const diagram = article.inlineDiagrams?.find(item => item.id === job.diagramId)
          if (diagram) {
            diagram.status = 'failed'
            diagram.error = message
          }
        }
      }).catch(() => {})
    } finally {
      jobs.delete(articleId)
      leaseHandle?.release()
    }
  }
  void execute()
}

export function startInlineAnalysis(deps, articleId, blockId) {
  startInlineJob(deps, articleId, { kind: 'analyze', stage: 'analyzing', blockId }, async () => {
    const result = await analyzeInlineDiagrams(deps.ctx, deps.store, {
      id: articleId, blockId, skillsDir: join(deps.store.root, 'skills'),
    })
    await deps.store.update(state => {
      const article = state.articles.find(item => item.id === articleId)
      if (!article) return
      const text = result.stale ? '分析期间正文有改动，本次结果已丢弃，请重新分析。'
        : result.empty ? '暂时没有值得配图的位置。'
          : result.count ? `已更新 ${result.count} 条插图建议。` : '没有新增建议，已生成的图片和忽略项均已保留。'
      article.inlineMessage = { error: false, text, at: new Date().toISOString() }
    })
  })
}

export function startInlineGeneration(deps, articleId, diagramId, style, styleName, settings) {
  const provider = settings.coverProvider
  const { model, apiKey, baseUrl, compat } = imageProviderConfig(settings, provider)
  startInlineJob(deps, articleId, { kind: 'generate', stage: 'generating', diagramId, provider, style }, async () => {
    const diagram = await deps.store.update(state => {
      const article = activeInlineArticle(state, articleId)
      const record = inlineRecord(article, diagramId)
      record.status = 'generating'
      record.error = null
      if (!record.assetId) {
        record.style = style
        record.styleName = styleName
        record.provider = provider
        record.model = model
      }
      article.inlineMessage = null
      return { kind: record.kind, title: record.title, brief: record.brief }
    })
    const image = await generateInlineImage(diagram, {
      style,
      provider,
      model,
      apiKey,
      baseUrl,
      compat,
      skillsDir: join(deps.store.root, 'skills'),
      storeRoot: deps.store.root,
    }, deps.fetchImpl)
    const assetId = await saveInlineImage(deps.store.root, image)
    let evicted = []
    try {
      evicted = await deps.store.update(state => {
        const article = activeInlineArticle(state, articleId)
        const record = inlineRecord(article, diagramId)
        const now = new Date().toISOString()
        const overflow = recordInlineDiagramVersion(record, { assetId, format: 'png', provider, model, style, styleName, generatedAt: now }, article.inlineDiagrams)
        record.status = 'generated'
        record.error = null
        delete record.publicUrl
        delete record.insertedBlockId
        article.inlineMessage = { error: false, text: '插图已生成，尚未上传图床，正文没有变化。', at: now }
        return overflow
      })
    } catch (err) {
      await removeInlineImages(deps.store.root, [{ assetId, format: 'png' }]).catch(() => {})
      throw err
    }
    if (evicted.length) await removeInlineImages(deps.store.root, evicted).catch(() => {})
  })
}

export function startInlineInsertion(deps, articleId, diagramId, expectedAnchorHash, acceptStale, host) {
  startInlineJob(deps, articleId, { kind: 'insert', stage: 'uploading', diagramId }, async job => {
    const prepared = await deps.store.read().then(state => {
      const article = activeInlineArticle(state, articleId)
      const diagram = inlineRecord(article, diagramId)
      if (article.blocks.some(block => block.id === diagram.insertedBlockId && Boolean(diagram.publicUrl) && block.text.includes(diagram.publicUrl))) {
        return { article, diagram, existing: true }
      }
      const anchor = mustBlock(article, diagram.anchorId)
      const currentHash = sourceHash(anchor.text)
      if (currentHash !== expectedAnchorHash) throw Object.assign(new Error('目标段落已变化，请重新确认插入位置。'), { status: 409 })
      if (currentHash !== diagram.sourceHash && !acceptStale) throw Object.assign(new Error('段落已改动，请确认是否继续使用这张旧图。'), { status: 409 })
      return { article, diagram, existing: false }
    })
    if (!prepared.diagram.publicUrl && !prepared.existing) {
      const image = await readInlineImage(deps.store.root, prepared.diagram.assetId, prepared.diagram.format)
      const publicUrl = await uploadInlineImage(image, host, { articleId, assetId: prepared.diagram.assetId }, deps.fetchImpl)
      await deps.store.update(state => {
        const diagram = inlineRecord(activeInlineArticle(state, articleId), diagramId)
        if (diagram.assetId === prepared.diagram.assetId) {
          diagram.publicUrl = publicUrl
          const entry = diagram.history?.find(item => item?.assetId === prepared.diagram.assetId)
          if (entry) entry.publicUrl = publicUrl
        }
      })
      job.stage = 'inserting'
    }
    await deps.store.update(state => {
      const article = activeInlineArticle(state, articleId)
      const result = insertDiagramBlock(article, diagramId, { expectedAnchorHash, acceptStale })
      article.inlineMessage = {
        error: false,
        text: result.idempotent ? '这张插图已经在正文中，没有重复插入。' : '插图已插入正文，可以撤销后重新插入。',
        at: new Date().toISOString(),
      }
    })
  })
}

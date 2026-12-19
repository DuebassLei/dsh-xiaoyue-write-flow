import { randomUUID } from 'node:crypto'
import { toMarkdown } from './article.js'
import { coverPrompt, generateCoverImage, saveCover } from './cover.js'
import { coverRuns } from './duplicate-article.js'
import { acquireJobLeaseSync } from './job-lease.js'
import { coverJobMap } from './job-stores.js'
import { minimaxTimeoutHint } from './job-errors.js'

export function startCover(deps, article, apiKey, options) {
  const { store, ctx, fetchImpl, ownerId = null, hostLabel = 'dsh' } = deps
  const jobs = coverJobMap(store)
  if (jobs.has(article.id)) return
  const title = article.title
  const markdown = toMarkdown(article)
  const { customStyle = null, runtimeReferenceImage = null, referenceKind = null, baseUrl = '', compat = null, prebuiltPrompt = null, ...persisted } = options
  const cleanPrebuilt = typeof prebuiltPrompt === 'string' && prebuiltPrompt.trim() ? prebuiltPrompt.trim() : null
  const { count, style } = persisted
  const record = {
    id: randomUUID(), title, ...persisted, createdAt: new Date().toISOString(),
    images: [], errors: [], status: 'running',
  }
  const leaseHandle = store?.root
    ? acquireJobLeaseSync(store.root, article.id, 'cover', { ownerId, host: hostLabel, label: '封面生成', kind: 'cover', jobId: record.id })
    : null
  const job = { id: record.id, stage: cleanPrebuilt ? 'generating' : 'prompt', count, index: 1 }
  jobs.set(article.id, job)
  const run = async () => {
    await store.update(() => {
      article.coverRuns ??= coverRuns(article)
      article.coverRuns.push(record)
      article.coverError = null
    })
    try {
      const prompt = cleanPrebuilt ?? await coverPrompt(ctx, title, markdown, style, persisted.persona, {
        hasReference: Boolean(persisted.referenceImage),
        referenceKind: referenceKind ?? (persisted.referenceImage ? 'portrait' : null),
        customStyle,
      })
      await store.update(() => { record.prompt = prompt })
      const effectiveReferenceImage = runtimeReferenceImage ?? persisted.referenceImage ?? null
      for (let index = 1; index <= count; index++) {
        Object.assign(job, { stage: 'generating', index })
        let id
        try {
          const image = await generateCoverImage(persisted.provider, prompt, { ...persisted, baseUrl, compat, referenceImage: effectiveReferenceImage, apiKey, storeRoot: store.root }, fetchImpl)
          job.stage = 'saving'
          id = await saveCover(store.root, image, persisted.format)
        } catch (err) {
          const timeout = minimaxTimeoutHint(err, persisted.provider, '封面生成')
          const isMinimaxTimeout = Boolean(timeout)
          const message = timeout?.message
            ?? (err.name === 'TimeoutError' ? '封面生成超时，请重试。' : err.message)
          await store.update(() => { record.errors.push(`第 ${index} 张：${message}`) })
          if (err.nonRetryable || isMinimaxTimeout) break
          continue
        }
        await store.update(() => { record.images.push({ id }) })
      }
    } catch (err) {
      await store.update(() => { record.errors.push(err.message) })
    }
    await store.update(() => {
      record.status = !record.images.length ? 'failed' : record.errors.length ? 'partial' : 'succeeded'
      if (record.images.length) {
        article.cover = { ...persisted, id: record.images[0].id, title, prompt: record.prompt, createdAt: record.createdAt }
      }
      article.coverError = record.errors[0] ?? null
    })
  }
  const done = run().catch(() => { article.coverError = '保存封面状态失败，请重试。' }).finally(() => {
    jobs.delete(article.id)
    leaseHandle?.release()
  })
  return { record, done }
}

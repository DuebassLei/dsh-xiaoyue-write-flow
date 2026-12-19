import { imageHost, transferFeishuImages } from './image-host.js'
import { acquireJobLeaseSync } from './job-lease.js'
import { feishuImageUrls, replaceFeishuImages } from './markdown-images.js'
import { readSettings } from './settings.js'
import { imageJobMap } from './job-stores.js'

export function startImageImport(deps, article, urls) {
  if (!urls.length) return
  const { store, fetchImpl, ownerId = null, hostLabel = 'dsh' } = deps
  const jobs = imageJobMap(store)
  if (jobs.has(article.id)) return
  let leaseHandle = null
  if (store?.root) {
    try {
      leaseHandle = acquireJobLeaseSync(store.root, article.id, 'image', { ownerId, host: hostLabel, label: '飞书图片转存', kind: 'image' })
    } catch {
      return
    }
  }
  const progress = { total: urls.length, done: 0 }
  jobs.set(article.id, progress)
  const replacements = new Map()
  const run = async () => {
    const settings = await readSettings(store.root)
    let error
    try {
      error = await transferFeishuImages(urls, imageHost(settings), (url, result) => {
        progress.done++
        if (result) replacements.set(url, result)
      }, fetchImpl, { articleId: article.id })
    } catch (err) {
      error = err.message
    }
    await store.update(state => {
      const current = state.articles.find(item => item.id === article.id)
      if (!current) return
      // Apply URLs to the latest text so edits made during upload are preserved.
      const boundary = current.history.findLastIndex(entry => entry.reimportBefore)
      const recent = current.history.slice(boundary + 1)
      const blockSets = [current.blocks, ...recent.map(entry => entry.blocks)]
      for (const blocks of blockSets) {
        for (const block of blocks) {
          block.text = replaceFeishuImages(block.text, replacements)
          if (block.prev) block.prev = replaceFeishuImages(block.prev, replacements)
        }
      }
      const remaining = feishuImageUrls(current.blocks).length
      current.imageImport = remaining ? { error: error ?? '还有飞书图片待转存。', remaining } : null
    })
  }
  void run().catch(() => {
    article.imageImport = { error: '图片转存结果保存失败，请重试。' }
  }).finally(() => {
    jobs.delete(article.id)
    leaseHandle?.release()
  })
}

// /dsh-xiaoyue-write-flow/chat、titles/*、headings/*、title/*、summary/*、block/*、layout/*、banner/*、job/*、notice/*、undo 接口。
import { createHash } from 'node:crypto'
import { fixPlan, layoutFingerprint, newId, snapshot, splitMarkdown, touch, undo } from './article.js'
import { BANNER_CHOICES, DEFAULT_BANNER } from './banner.js'
import { normalizeHex } from './custom-theme.js'
import { assertCanReimport, importConflict, mustActive, mustBlock, mustFind, notBusy } from './guards.js'
import { markdownImageDestinations, feishuImageUrls } from './markdown-images.js'
import { parseSvgCardBlock } from './svg-cards.js'
import { startImageImport } from './image-jobs.js'
import { json } from './http-utils.js'
import { imageJobMap } from './job-stores.js'
import { END_MARK_STYLE_IDS, IMAGE_FRAME_STYLE_IDS, STYLES, THEMES } from './layout.js'
import { extractH2Sections } from './section-subtitles.js'
import { MAX_DIGEST, sliceUtf16Safe } from './wechat-meta.js'

const fullEditFail = (message, status = 400) => Object.assign(new Error(message), { status })
const fullEditToken = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const mediaOf = (text, number, blockId) => {
  const value = String(text ?? '')
  if (/^```svg-[a-z]+(?:\s|$)/.test(value.trim())) {
    let title = '动画卡'
    try { title = parseSvgCardBlock(value).title } catch {}
    return [{ kind: 'svg', blockId, number, title, key: `svg:${value}` }]
  }
  return markdownImageDestinations(value).map((image, occurrence) => ({ kind: 'image', blockId, number, caption: image.caption, src: image.src, occurrence, key: `image:${image.src}` }))
}
function fullEditPlan(article, markdown, expectedBlocks) {
  if (typeof markdown !== 'string') throw fullEditFail('Markdown 必须是文本。')
  if (!Array.isArray(expectedBlocks) || expectedBlocks.some(item => typeof item?.id !== 'string' || typeof item.text !== 'string')) throw fullEditFail('expectedBlocks 必须是当前正文块的 id 和 text。')
  const actual = article.blocks.map(({ id, text }) => ({ id, text }))
  if (JSON.stringify(actual) !== JSON.stringify(expectedBlocks)) throw fullEditFail('正文已有新版本，请刷新后重试。', 409)
  const parsed = splitMarkdown(markdown, { bodyOnly: true })
  if (!parsed.blocks.length) throw fullEditFail('正文不能为空。')
  if (parsed.blocks.some(text => text.length > 20000)) throw fullEditFail('单块正文不能超过 20000 字符。')
  const old = article.blocks
  const oldCounts = new Map(), newCounts = new Map(), oldByText = new Map()
  old.forEach((block, index) => {
    oldCounts.set(block.text, (oldCounts.get(block.text) ?? 0) + 1)
    oldByText.set(block.text, { block, index })
  })
  parsed.blocks.forEach(text => newCounts.set(text, (newCounts.get(text) ?? 0) + 1))
  const entries = parsed.blocks.map((text, index) => ({ text, index, existing: null }))
  const used = new Set()
  if (old.length === parsed.blocks.length && old.every((block, index) => block.text === parsed.blocks[index])) {
    entries.forEach((entry, index) => { entry.existing = old[index]; used.add(old[index].id) })
  } else {
    entries.forEach(entry => {
      const candidate = oldByText.get(entry.text)
      if (!candidate || oldCounts.get(entry.text) !== 1 || newCounts.get(entry.text) !== 1) return
      entry.existing = candidate.block
      used.add(candidate.block.id)
    })
    const anchors = entries.flatMap((entry, newIndex) => entry.existing ? [{ newIndex, oldIndex: oldByText.get(entry.text).index }] : [])
    // 有段落换序时只保留精确匹配，不把相邻的新文字误接到旧段落上。
    if (anchors.every((anchor, index) => index === 0 || anchor.oldIndex > anchors[index - 1].oldIndex)) {
      const boundaries = [{ newIndex: -1, oldIndex: -1 }, ...anchors, { newIndex: entries.length, oldIndex: old.length }]
      for (let i = 1; i < boundaries.length; i += 1) {
        const before = boundaries[i - 1]
        const after = boundaries[i]
        if (after.newIndex - before.newIndex !== 2 || after.oldIndex - before.oldIndex !== 2) continue
        const entry = entries[before.newIndex + 1]
        const block = old[before.oldIndex + 1]
        if (!used.has(block.id) && !oldCounts.has(entry.text) && !newCounts.has(block.text)) entry.existing = block
      }
    }
  }
  const incoming = new Map()
  parsed.blocks.forEach((text, index) => mediaOf(text, index + 1).forEach(item => incoming.set(item.key, (incoming.get(item.key) ?? 0) + 1)))
  const removedMedia = []
  old.forEach((block, index) => mediaOf(block.text, index + 1, block.id).forEach(item => {
    const count = incoming.get(item.key) ?? 0
    if (count) incoming.set(item.key, count - 1)
    else removedMedia.push(item)
  }))
  const newIds = new Set(entries.filter(entry => entry.existing).map(entry => entry.existing.id))
  const lostDiagrams = (article.inlineDiagrams ?? []).filter(item => {
    const anchorLost = item.anchorId != null && !newIds.has(item.anchorId)
    const insertedLost = item.insertedBlockId != null && !newIds.has(item.insertedBlockId)
    return anchorLost || insertedLost
  }).map(item => ({ id: item.id, anchorId: item.anchorId ?? null, insertedBlockId: item.insertedBlockId ?? null }))
  const bodyChanged = entries.length !== old.length || entries.some((entry, index) => entry.text !== old[index]?.text)
  const updated = entries.filter(entry => entry.existing && entry.text !== entry.existing.text).length
  const token = fullEditToken([article.id, article.blocks, article.inlineDiagrams ?? [], parsed.blocks])
  return { token, entries, parsed, bodyChanged, updated, removedMedia, lostDiagrams, changed: bodyChanged }
}

export async function routeArticleContent(deps, req, res, path, url, helpers, body) {
  const { pipeline, selection = null, store } = deps
  const { ok, snap } = helpers
  switch (path) {
    case 'chat': {
      const message = String(body.message ?? '').trim().slice(0, 4000)
      if (!message) throw Object.assign(new Error('消息为空'), { status: 400 })
      const id = await store.update(state => {
        const article = mustFind(state, body.id)
        notBusy(pipeline, article.id)
        article.chat.push({ role: 'user', text: message })
        article.notice = null
        return article.id
      })
      pipeline.chat(id, message)
      return ok()
    }
    case 'titles/regen': {
      const article = mustFind(await store.read(), body.id)
      const attemptNote = String(body.attemptNote ?? '').trim().slice(0, 400)
      pipeline.titles(article.id, { attemptNote })
      return ok()
    }
    case 'headings/subtitles': {
      const article = mustFind(await store.read(), body.id)
      mustActive(article, '归档稿件不能修改小节副标题，请先恢复。')
      notBusy(pipeline, article.id)
      if (!extractH2Sections(article).length) {
        throw Object.assign(new Error('正文里还没有二级标题（##），先分好小节再生成。'), { status: 400 })
      }
      pipeline.sectionSubtitles(article.id)
      return ok()
    }
    case 'title/pick':
      await store.update(state => {
        const article = mustFind(state, body.id)
        const value = String(body.text ?? '').trim().slice(0, 80)
        if (!value || value === article.title) return
        snapshot(article, '换标题')
        article.title = value
        article.hook = article.titles.find(t => t.text === value)?.hook ?? null
        touch(article)
      })
      return ok()
    case 'summary/update':
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能修改摘要，请先恢复。')
        notBusy(pipeline, article.id)
        const normalized = String(body.text ?? '').replace(/\s+/g, ' ').trim()
        const value = sliceUtf16Safe(normalized, MAX_DIGEST)
        if (value === (article.summary ?? '')) return
        article.summary = value
        touch(article)
      })
      return ok()
    case 'block/full-edit/preview': {
      const article = mustFind(await store.read(), body.id)
      assertCanReimport(deps, article)
      const plan = fullEditPlan(article, body.markdown, body.expectedBlocks)
      return json(res, 200, { token: plan.token, changed: plan.changed, bodyChanged: plan.bodyChanged, removedMedia: plan.removedMedia, lostDiagrams: plan.lostDiagrams, kept: plan.entries.filter(entry => entry.existing && entry.existing.text === entry.text).length, updated: plan.updated, removed: article.blocks.length - plan.entries.filter(entry => entry.existing).length, added: plan.entries.filter(entry => !entry.existing).length })
    }
    case 'block/full-edit': {
      const result = await store.update(state => {
        const article = mustFind(state, body.id)
        assertCanReimport(deps, article)
        const plan = fullEditPlan(article, body.markdown, body.expectedBlocks)
        if (plan.token !== body.token) throw importConflict('正文或插图引用已变化，请重新预检。')
        if ((plan.removedMedia.length || plan.lostDiagrams.length) && body.acknowledgeLoss !== true) throw importConflict('请先确认将移出的图片、动画卡和插图关联。')
        if (!plan.changed) return
        snapshot(article, '全文编辑 Markdown')
        article.history.at(-1).reimportBefore = {
          summary: structuredClone(article.summary),
          zhuque: structuredClone(article.zhuque),
          imageImport: structuredClone(article.imageImport),
        }
        article.blocks = plan.entries.map(entry => {
          if (entry.existing) {
            if (entry.existing.text !== entry.text) return { ...entry.existing, text: entry.text, check: null, prev: null }
            return entry.existing
          }
          return { id: newId(), text: entry.text, check: null }
        })
        const urls = feishuImageUrls(article.blocks)
        article.imageImport = urls.length ? { error: '图片转存中断，可以重试。', remaining: urls.length } : null
        touch(article)
        return { article, urls }
      })
      if (result?.urls.length) startImageImport(deps, result.article, result.urls)
      return ok()
    }
    case 'block/append':
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能修改正文，请先恢复。')
        notBusy(pipeline, article.id)
        const value = String(body.text ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 20000)
        if (!value) throw Object.assign(new Error('请输入正文内容。'), { status: 400 })
        const pieces = splitMarkdown(value, { bodyOnly: true }).blocks
        const texts = pieces.length ? pieces : [value]
        const inserted = texts.map(text => ({ id: newId(), text, check: null }))
        if (body.afterBlockId) {
          const anchor = mustBlock(article, body.afterBlockId)
          const index = article.blocks.indexOf(anchor)
          snapshot(article, '插入段落')
          article.blocks.splice(index + 1, 0, ...inserted)
        } else {
          snapshot(article, '手写正文')
          article.blocks.push(...inserted)
        }
        touch(article)
      })
      return ok()
    case 'block/move':
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能调整段落顺序，请先恢复。')
        notBusy(pipeline, article.id)
        const direction = body.direction
        if (direction !== 'up' && direction !== 'down') {
          throw Object.assign(new Error('请指定上移或下移方向。'), { status: 400 })
        }
        const block = mustBlock(article, body.blockId)
        const index = article.blocks.indexOf(block)
        const target = direction === 'up' ? index - 1 : index + 1
        if (target < 0 || target >= article.blocks.length) return
        snapshot(article, '调整段落顺序')
        ;[article.blocks[index], article.blocks[target]] = [article.blocks[target], article.blocks[index]]
        touch(article)
      })
      return ok()
    case 'block/replace-all': {
      const find = typeof body.find === 'string' ? body.find : ''
      if (!find) throw Object.assign(new Error('请输入要查找的内容。'), { status: 400 })
      const replacement = typeof body.replace === 'string' ? body.replace : ''
      const caseSensitive = body.caseSensitive === true
      const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const regex = new RegExp(escaped, caseSensitive ? 'g' : 'gi')
      let replacedCount = 0
      let replacedBlocks = 0
      await store.update(state => {
        const article = mustFind(state, body.id)
        mustActive(article, '归档稿件不能替换正文，请先恢复。')
        notBusy(pipeline, article.id)
        const targets = body.blockId ? [mustBlock(article, body.blockId)] : article.blocks
        const updates = []
        for (const block of targets) {
          let hits = 0
          const nextText = block.text.replace(regex, () => {
            hits += 1
            return replacement
          })
          if (!hits || nextText === block.text) continue
          if (nextText.length > 20000) {
            throw Object.assign(new Error('替换后部分段落超过 20000 字符上限，请缩短替换内容。'), { status: 400 })
          }
          updates.push({ block, nextText, hits })
          replacedCount += hits
          replacedBlocks += 1
        }
        if (!updates.length) return
        snapshot(article, body.blockId ? '段落替换' : '全文替换')
        for (const { block, nextText } of updates) {
          block.text = nextText.trim()
          block.check = null
        }
        article.blocks = article.blocks.filter(block => block.text)
        touch(article)
      })
      return json(res, 200, {
        ...(await snap()),
        replaced: { count: replacedCount, blocks: replacedBlocks },
      })
    }
    case 'block/update':
      await store.update(state => {
        const article = mustFind(state, body.id)
        notBusy(pipeline, article.id)
        const block = mustBlock(article, body.blockId)
        if (typeof body.expectedText === 'string' && block.text !== body.expectedText) {
          throw Object.assign(new Error('这一段已有新版本，未保存的编辑已保留。'), { status: 409 })
        }
        const value = String(body.text ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 20000)
        if (value === block.text) return
        snapshot(article, '手动改稿')
        if (!value) article.blocks = article.blocks.filter(b => b !== block)
        else {
          const [first, ...rest] = splitMarkdown(value, { bodyOnly: true }).blocks
          block.text = first
          if (rest.length) article.blocks.splice(article.blocks.indexOf(block) + 1, 0,
            ...rest.map(text => ({ id: newId(), text, check: null })))
          // 自己动手改过的段落，旧的检测结论不再作数
          block.check = null
        }
        touch(article)
      })
      return ok()
    case 'layout/previewed': {
      // 旧 iframe 的就绪事件可能晚于正文保存。只接受渲染时对应的版本，不改变稿件排序。
      const current = mustFind(await store.read(), body.id, selection)
      const { fingerprint } = body
      if (!fingerprint || fingerprint !== layoutFingerprint(current)) return json(res, 200, { accepted: false })
      if (current.previewedLayout === fingerprint) return json(res, 200, { accepted: true })
      // 获得写锁后重新核对，防止读取与落盘之间发生改稿。
      let accepted = false
      await store.update(state => {
        const article = mustFind(state, current.id)
        if (fingerprint !== layoutFingerprint(article)) return
        article.previewedLayout = fingerprint
        accepted = true
      })
      return json(res, 200, { accepted })
    }
    case 'layout/preferences': {
      if (!STYLES.includes(body.style) || !(THEMES.includes(body.theme) || body.theme === 'custom')) {
        return json(res, 400, { error: '请选择有效的正文风格和配色。' })
      }
      const given = body.color === undefined || body.color === null ? null : normalizeHex(body.color)
      if (body.color !== undefined && body.color !== null && !given) return json(res, 400, { error: '请选择有效的自定义颜色。' })
      let badColor = false
      await store.update(state => {
        const article = mustFind(state, body.id)
        const color = given ?? normalizeHex(article.layoutPreferences?.color)
        if (body.theme === 'custom' && !color) { badColor = true; return }
        article.layoutPreferences = { style: body.style, theme: body.theme, ...(color ? { color } : {}) }
        state.lastLayoutPreferences = { ...article.layoutPreferences }
      })
      if (badColor) return json(res, 400, { error: '请选择有效的自定义颜色。' })
      return ok()
    }
    case 'layout/follow-card': {
      if (typeof body.enabled !== 'boolean') return json(res, 400, { error: '请指定是否显示文末关注卡。' })
      await store.update(state => { mustFind(state, body.id).followCard = body.enabled })
      return ok()
    }
    case 'layout/end-mark': {
      if (!END_MARK_STYLE_IDS.includes(body.style)) return json(res, 400, { error: '请选择有效的文末标识样式。' })
      await store.update(state => {
        const article = mustFind(state, body.id)
        article.endMark = body.style
        state.lastEndMark = body.style
      })
      return ok()
    }
    case 'layout/image-frame': {
      if (!IMAGE_FRAME_STYLE_IDS.includes(body.style)) return json(res, 400, { error: '请选择有效的配图外框样式。' })
      await store.update(state => {
        const article = mustFind(state, body.id)
        article.imageFrame = body.style
        state.lastImageFrame = body.style
      })
      return ok()
    }
    case 'banner/style': {
      if (!BANNER_CHOICES.includes(body.style)) throw Object.assign(new Error('没有这种横幅风格'), { status: 400 })
      const article = await store.update(state => {
        const target = mustFind(state, body.id)
        target.bannerStyle = body.style
        touch(target)
        return target
      })
      if (body.autoGenerate !== false && body.style !== 'none' && !article.banners?.[body.style] && !pipeline.job(article.id)) pipeline.banner(article.id)
      return ok()
    }
    case 'banner/generate': {
      const article = mustFind(await store.read(), body.id)
      if ((article.bannerStyle ?? DEFAULT_BANNER) === 'none') throw Object.assign(new Error('当前设置是不要横幅'), { status: 400 })
      if (!article.blocks.length) throw Object.assign(new Error('先有正文，才能做横幅'), { status: 400 })
      pipeline.banner(article.id)
      return ok()
    }
    case 'block/fix': {
      const article = mustFind(await store.read(), body.id)
      mustBlock(article, body.blockId)
      pipeline.fix(article.id, body.blockId)
      return ok()
    }
    case 'block/fix-all': {
      const article = mustFind(await store.read(), body.id)
      if (!fixPlan(article).picked.length) throw Object.assign(new Error('没有需要处理的标红段'), { status: 400 })
      pipeline.fixAll(article.id)
      return ok()
    }
    case 'job/stop':
      pipeline.stop(mustFind(await store.read(), body.id).id)
      return ok()
    case 'block/keep':
      await store.update(state => {
        const article = mustFind(state, body.id)
        const block = mustBlock(article, body.blockId)
        block.check = { ...(block.check ?? {}), status: 'kept' }
        touch(article)
      })
      return ok()
    case 'block/restore-revision':
      await store.update(state => {
        const article = mustFind(state, body.id)
        notBusy(pipeline, article.id)
        const block = mustBlock(article, body.blockId)
        const previous = article.history.findLast(entry => entry.blocks.some(item => item.id === block.id && item.text !== block.text))
          ?.blocks.find(item => item.id === block.id)?.text ?? block.prev
        if (block.text !== body.expectedText || previous !== body.previousText || previous == null || previous === block.text) {
          throw Object.assign(new Error('这段文字或对比版本已变化，请关闭后重新打开对比。'), { status: 409 })
        }
        snapshot(article, '恢复段落上一版')
        block.text = previous
        block.prev = null
        block.check = null
        touch(article)
      })
      return ok()
    case 'block/revert':
      await store.update(state => {
        const article = mustFind(state, body.id)
        notBusy(pipeline, article.id)
        const block = mustBlock(article, body.blockId)
        if (!block.prev) throw Object.assign(new Error('这一段没有上一版'), { status: 400 })
        snapshot(article, '退回上一版')
        block.text = block.prev
        block.prev = null
        block.check = { status: 'kept', round: block.check?.round }
        touch(article)
      })
      return ok()
    case 'undo':
      await store.update(state => {
        const article = mustFind(state, body.id)
        notBusy(pipeline, article.id)
        if (article.history.at(-1)?.reimportBefore && imageJobMap(store).has(article.id)) {
          throw importConflict('图片转存完成后可恢复覆盖前版本。')
        }
        const label = undo(article)
        if (label) article.notice = { text: `已撤销：${label}`, at: new Date().toISOString() }
      })
      return ok()
    case 'notice/clear':
      await store.update(state => { mustFind(state, body.id).notice = null })
      return ok()
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

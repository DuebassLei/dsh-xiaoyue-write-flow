// /dsh-xiaoyue-write-flow/chat、titles/*、headings/*、title/*、summary/*、block/*、layout/*、banner/*、job/*、notice/*、undo 接口。
import { fixPlan, layoutFingerprint, newId, snapshot, splitMarkdown, touch, undo } from './article.js'
import { BANNER_CHOICES, DEFAULT_BANNER } from './banner.js'
import { normalizeHex } from './custom-theme.js'
import { importConflict, mustActive, mustBlock, mustFind, notBusy } from './guards.js'
import { json } from './http-utils.js'
import { imageJobMap } from './job-stores.js'
import { END_MARK_STYLE_IDS, IMAGE_FRAME_STYLE_IDS, STYLES, THEMES } from './layout.js'
import { extractH2Sections } from './section-subtitles.js'
import { MAX_DIGEST, sliceUtf16Safe } from './wechat-meta.js'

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

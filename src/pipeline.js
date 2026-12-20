// 成稿流水线：写正文 → 出标题；对话改稿；按朱雀报告改标红段。
// 任务在 Host 里跑，关掉页面不会中断；同一篇文章同时只跑一个任务。
import { callModel, cleanMarkdown, extractJson, loadSkill } from './ai.js'
import { applyOps, discardSnapshot, fixGroups, fixPlan, HOOK_IDS, numbered, setBody, snapshot, stripDraftPlaceholders, toMarkdown, touch } from './article.js'
import { BANNER_STYLES, bannerGuide, bannerRules, DEFAULT_BANNER, normalizeSpec } from './banner.js'
import { checkBanner, detectionText } from './layout.js'
import { removeInlineImages } from './inline-assets.js'
import { acquireJobLeaseSync, createJobOwner, readActiveJobLeaseSync } from './job-lease.js'
import { applyReport, markBlocks } from './report.js'
import {
  SECTION_SUBTITLE_RULES,
  applyH2Subtitles,
  buildSectionSubtitlePrompt,
  extractH2Sections,
  extractSubtitleMap,
} from './section-subtitles.js'
import { detect, mapSegments } from './zhuque.js'
import { MAX_DIGEST, sliceUtf16Safe } from './wechat-meta.js'

const DRAFT_RULES = `# 本次输出要求
- 只输出文章本身的 Markdown，不要任何解释、前言或结语说明。
- 第一行是 \`# 标题\`，小节用 \`## 小标题 | 英文关键词\`：竖线后按该节实际内容提炼 1～2 个简短全大写英文词组（用 \` · \` 连接，如 \`LAUNCH · DISTRIBUTION\`、\`COST · CREATIVE ITERATION\`），贴合具体内容且各节不重复，不要写 \`PART 01\`、\`SUMMARY\`、\`OVERVIEW\` 这类固定编号或空泛套话。
- 只用素材里出现过的事实、数字和经历，不要编造。`

const TITLE_RULES = `# 本次输出要求
为文章写 5 个候选标题和一条精简摘要。
- 摘要严格控制在 50 字以内（建议 25～45 字），用 1 句话直击核心看点、反差或结果，短小精悍，不要复述标题、不要展开细节、不要写成内容提要。
- 从 5 个标题中选出最准确、具体且有吸引力的一条放在第一位，给出一句具体的主推理由（40 字以内）。
- 每个标题标注它用的钩子：A 自我打脸、B 反转、C 被求助、D 技术发现；都不像就填 other。
- 上面技能里若给出其它输出格式示例（如【主推标题】【备选】【配套摘要】等纯文本格式），一律以本节的 JSON 契约为准：只输出下面这个 JSON 对象，不要输出任何【】标签、序号或解释：
{"titles":[{"text":"标题一","hook":"C"},{"text":"标题二","hook":"A"},{"text":"标题三","hook":"B"},{"text":"标题四","hook":"D"},{"text":"标题五","hook":"other"}],"summary":"50字以内精简摘要","recommendationReason":"主推第一条的理由"}`

/** 解析标题模型输出：兼容 {titles:[...]}、直接数组、字符串项以及 title 字段。 */
function parseTitles(raw) {
  const parsed = extractJson(raw)
  const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.titles) ? parsed.titles : []
  const seen = new Set()
  const list = rows
    .map(row => {
      const text = typeof row === 'string' ? row : row?.text ?? row?.title ?? row?.headline ?? ''
      const hook = row && typeof row === 'object' ? row.hook : null
      return { text: String(text ?? '').trim().slice(0, 80), hook: HOOK_IDS.includes(hook) ? hook : null }
    })
    .filter(v => v.text && !seen.has(v.text) && seen.add(v.text))
    .slice(0, 8)
  return { parsed: parsed && typeof parsed === 'object' ? parsed : null, list }
}

const CHAT_RULES = `# 你现在的工作：按作者的一句话改稿
作者会给你一篇分好段、带段号的文章，和一句修改意见。你只输出 JSON，不要解释：
{"reply":"一句话说明改了什么","ops":[操作, ...]}

可用的操作：
- {"op":"rewrite","block":段号,"text":"改写后的整段 Markdown"}
- {"op":"insert_after","block":段号,"text":"新段落"}（block 填 0 表示插在最前面）
- {"op":"delete","block":段号}
- {"op":"title","text":"新标题","hook":"C"}
- {"op":"titles","list":[{"text":"候选一","hook":"C"},{"text":"候选二","hook":"A"}]}

规则：
- 只动作者点名的段落。没点名、但意见明显只针对某几段时，只改那几段。其余段落一个字都不要动。
- 段号用文章里【】中的数字，指的是修改前的位置。
- 改写时保留这一段原有的 Markdown 记号（加粗、引用、列表、代码块、二级标题的 \`| 英文关键词\` 副标题）。
- 改标题时给 hook 标注钩子：A 自我打脸、B 反转、C 被求助、D 技术发现，都不像填 other。
- 不编造作者没提供的经历、数字和原话。缺细节就写 [可补：需要什么]。
- 作者只是提问、没让你改时，ops 留空数组，在 reply 里回答。`

const FIX_RULES = `# 本次输出要求
朱雀把下面文章里的某一段标成了 AI 味偏重。按上面两份规则只改写这一段：
- 先做句法松绑：拆掉正文里的叙述冒号（改用「，就是」「也就是」「比如」顺接）和三连以上「、」顿号清单，把切碎的短句合并成 2–4 个逗号的口语呼吸链，删掉非必要的直角引号「」，允许自然的同词复现。
- 再拆结构与假口语：删掉整齐并列、对仗金句（「不是…而是…」）、元框架路标（「问题在于」「这里有个小前提」「丑话说在前面」）、AI 假接地气叠词（「老老实实」「清清楚楚」「好巧不巧」「小彩蛋」）和段尾抽象总结，用朴素直白的大白话停在事实或即时反应上。
- 不硬加口语，不用排比制造说话感，不编造经历，原文事实数字与链接零丢失。缺真实细节的地方写 [可补：需要什么]。
- 保留这一段原有的 Markdown 记号，长度和原段大致相当。
- 只输出改写后的这一段，不要解释，不要带段号。`

const BATCH_RULES = `# 本次输出要求
朱雀把下面文章里相邻的几段标成了 AI 味偏重，它们通常被判成同一个片段。按上面两份规则把这几段一起改写：
- 先做句法松绑：拆掉正文叙述冒号和「、」顿号枚举清单，把连着几句切碎的短句合并成自然呼吸链（单段 30–75 字为主、长短交错，不要揉成均匀长墙），删掉泛滥的直角引号「」，允许口语里自然的同词复现。
- 再拆跨段结构与假口语：破掉整齐并列、对仗金句、元框架路标、AI 演戏腔叠词和每段一句总结；几段之间详略不齐，不要每段长得一样。
- 不硬加口语，不用排比制造说话感，不编造经历，原文事实数字与链接零丢失。缺真实细节的地方写 [可补：需要什么]。
- 段数不变，每段保留原有的 Markdown 记号，总长度和原来大致相当。没有问题的段可以原样交回。
- 只输出 JSON，不要解释：{"paragraphs":[{"block":段号,"text":"改写后的整段"}]}，段号用下面给出的编号。`

const BATCH_CONCURRENCY = 3

export class Pipeline {
  constructor({ ctx, store, skillsDir, fetchImpl, hostLabel = 'dsh', ownerId = createJobOwner() }) {
    this.ctx = ctx
    this.store = store
    this.skillsDir = skillsDir
    this.fetchImpl = fetchImpl
    this.hostLabel = hostLabel
    this.ownerId = ownerId
    this.jobs = new Map()
  }

  job(articleId) {
    const job = this.jobs.get(articleId)
    if (job) {
      return { kind: job.kind, label: job.label, text: job.text, target: job.target ?? null, targets: job.targets ? [...job.targets] : [], progress: job.progress ?? null, stopping: Boolean(job.stopping) }
    }
    const remote = readActiveJobLeaseSync(this.store?.root, articleId, 'pipeline', this.ownerId)
    if (!remote) return null
    return {
      kind: remote.kind || 'pipeline',
      label: remote.label || '后台任务',
      text: '',
      target: null,
      targets: [],
      progress: null,
      stopping: false,
      remote: true,
      host: remote.host || 'other',
    }
  }

  /** 让正在跑的一键处理在当前这几组改完后停下。已经改好的段保留。 */
  stop(articleId) {
    const job = this.jobs.get(articleId)
    if (!job || job.kind !== 'fixall') return false
    job.stopping = true
    return true
  }

  /** 起一个后台任务。同一篇文章已经有任务在跑（本进程或其他宿主）时拒绝。 */
  start(articleId, kind, label, work, extra = {}) {
    if (this.jobs.has(articleId)) throw Object.assign(new Error('这篇文章还有任务在跑，等它结束再试。'), { status: 409 })
    const leaseHandle = this.store?.root
      ? acquireJobLeaseSync(this.store.root, articleId, 'pipeline', {
        ownerId: this.ownerId,
        host: this.hostLabel,
        label,
        kind,
      })
      : null
    const job = { kind, label, text: '', ...extra }
    this.jobs.set(articleId, job)
    const done = work(job)
      .catch(err => this.store.update(state => {
        const article = state.articles.find(a => a.id === articleId)
        if (article) article.notice = { error: true, text: `${job.label || label}失败：${err.message}`, at: new Date().toISOString() }
      }))
      .finally(() => {
        this.jobs.delete(articleId)
        leaseHandle?.release()
      })
    job.done = done
    return done
  }

  async article(articleId) {
    const state = await this.store.read()
    const article = state.articles.find(a => a.id === articleId)
    if (!article) throw Object.assign(new Error('文章不存在'), { status: 404 })
    return article
  }

  /** 按选题和素材写正文，写完接着出标题。 */
  draft(articleId, { attemptNote = '', draftPlaceholders = false, screenshotPlaceholders = false } = {}) {
    return this.start(articleId, 'draft', '写正文', async job => {
      const article = await this.article(articleId)
      const placeholderRule = draftPlaceholders
        ? '- 本次启用待补标记。仅在缺少支撑核心观点的真实细节、数据或经历时，用 `[可补：具体要补什么]` 标出。'
        : '- 本次关闭待补标记，此设置优先于写作风格。缺少事实时基于现有材料自然收束，省略无法证实的细节，不留 `[可补：…]`、`[可选：…]` 或其他待补标记。'
      const screenshotRule = screenshotPlaceholders
        ? '- 本次启用截图提示。仅在读者需要看见操作界面、配置或结果的位置，用 `[截图：画面内容说明]` 标出。'
        : '- 本次关闭截图提示，不输出 `[截图：…]` 占位；如素材中有图片线索，改用文字说明，不编造图片内容。'
      const system = `${await loadSkill('writer', this.skillsDir)}\n\n${DRAFT_RULES}\n${placeholderRule}\n${screenshotRule}`
      const cleanAttempt = String(attemptNote ?? '').trim().slice(0, 400)
      const user = [
        `选题：${article.topic || '（作者没有写选题，请从素材里提炼）'}`,
        cleanAttempt ? `本次写作要试的改法（作者主动勾选）：\n${cleanAttempt}` : '',
        `素材：\n${article.material || '（没有额外素材）'}`,
      ].filter(Boolean).join('\n\n')
      const text = await callModel(this.ctx, { system, user, task: 'draft', maxTokens: 12000, onText: delta => { job.text += delta } })
      const discarded = await this.store.update(state => {
        const target = state.articles.find(a => a.id === articleId)
        if (!target) return []
        const previous = target.inlineDiagrams ?? []
        const markdown = cleanMarkdown(text)
        setBody(target, stripDraftPlaceholders(markdown, { draftPlaceholders, screenshotPlaceholders }))
        target.notice = null
        touch(target)
        return previous
      })
      await removeInlineImages(this.store.root, discarded).catch(() => {})
      job.kind = 'titles'
      job.label = '出标题'
      job.text = ''
      await this.writeTitles(articleId)
    })
  }

  titles(articleId, { attemptNote = '' } = {}) {
    return this.start(articleId, 'titles', '出标题', () => this.writeTitles(articleId, { attemptNote }))
  }

  /** 根据各小节正文内容，为文章全部二级标题（##）批量生成或刷新英文副标题（| KEYWORD · KEYWORD）。 */
  sectionSubtitles(articleId) {
    return this.start(articleId, 'subtitles', '生成小节副标题', async () => {
      const article = await this.article(articleId)
      const sections = extractH2Sections(article)
      if (!sections.length) throw new Error('正文里还没有二级标题（##），先分好小节再生成。')
      const user = buildSectionSubtitlePrompt(article, sections)
      const raw = await callModel(this.ctx, { system: SECTION_SUBTITLE_RULES, user, task: 'subtitles', maxTokens: 2000 })
      const parsed = extractJson(raw)
      const subtitleMap = extractSubtitleMap(parsed, sections)
      if (!subtitleMap.size) throw new Error('模型没有给出可用的小节英文副标题')
      await this.store.update(state => {
        const target = state.articles.find(a => a.id === articleId)
        if (!target) return
        const snapToken = snapshot(target, '生成小节英文副标题')
        const { total, updated } = applyH2Subtitles(target, subtitleMap, sections)
        if (!updated) {
          discardSnapshot(target, snapToken)
          target.notice = { text: '小节英文副标题已是最新，没有需要更新的标题。', at: new Date().toISOString() }
          return
        }
        target.notice = { text: `已为 ${updated}/${total} 个小节生成英文副标题，可撤销。`, at: new Date().toISOString() }
        touch(target)
      })
    })
  }

  async writeTitles(articleId, { attemptNote = '' } = {}) {
    const article = await this.article(articleId)
    const system = `${await loadSkill('headline', this.skillsDir)}\n\n${TITLE_RULES}`
    const cleanAttempt = String(attemptNote ?? '').trim().slice(0, 400)
    const baseUser = cleanAttempt
      ? `${toMarkdown(article)}\n\n# 本次拟标题要试的改法（作者主动勾选）\n${cleanAttempt}`
      : toMarkdown(article)
    let finishKind
    let raw = await callModel(this.ctx, { system, user: baseUser, task: 'titles', maxTokens: 4000, onFinish: kind => { finishKind = kind } })
    let { parsed, list } = parseTitles(raw)
    if (!list.length) {
      const lastProblem = finishKind === 'length'
        ? '上一次回复因长度限制被截断，没有输出完整 JSON。'
        : '上一次回复没有输出可解析的 JSON，或 titles 为空。'
      raw = await callModel(this.ctx, {
        system,
        user: `${baseUser}\n\n# 上一次输出不合格\n${lastProblem}请只输出一个 JSON 对象，格式为 {"titles":[{"text":"标题","hook":"C"}],"summary":"摘要","recommendationReason":"理由"}，不要输出任何解释或【】标签。`,
        task: 'titles',
        maxTokens: 6000,
        onFinish: kind => { finishKind = kind },
      })
      ;({ parsed, list } = parseTitles(raw))
    }
    if (!list.length) {
      const reason = finishKind === 'length'
        ? '模型输出被截断，没有生成完整的标题 JSON'
        : parsed
          ? '模型返回的 JSON 里没有可用的 titles 字段，或标题内容为空'
          : '模型返回的内容不是可解析的 JSON'
      throw new Error(`模型没有给出可用的标题（${reason}）`)
    }
    await this.store.update(state => {
      const target = state.articles.find(a => a.id === articleId)
      if (!target) return
      snapshot(target, '出标题')
      const reason = typeof parsed.recommendationReason === 'string' ? parsed.recommendationReason.trim().slice(0, 80) : ''
      target.titles = list.map((v, index) => ({
        text: v.text,
        hook: v.hook,
        ...(index === 0 && reason ? { recommended: true, reason } : {}),
      }))
      if (typeof parsed.summary === 'string') target.summary = sliceUtf16Safe(parsed.summary.replace(/\s+/g, ' ').trim(), MAX_DIGEST)
      if (!target.title) {
        target.title = list[0].text
        target.hook = list[0].hook
      }
      touch(target)
    })
  }

  /** 对话改稿：模型只给结构化的修改，落稿走 applyOps。 */
  chat(articleId, message) {
    return this.start(articleId, 'chat', '改稿', async () => {
      const article = await this.article(articleId)
      const history = article.chat.slice(-6).map(turn => `${turn.role === 'user' ? '作者' : '你'}：${turn.text}`).join('\n')
      const system = `${await loadSkill('writer', this.skillsDir)}\n\n${CHAT_RULES}`
      const user = `# 当前标题\n${article.title || '（还没有）'}\n\n# 标题候选\n${article.titles.map(t => `- ${t.text}`).join('\n') || '（还没有）'}\n\n# 正文\n${numbered(article)}\n\n# 之前的对话\n${history || '（无）'}\n\n# 作者这次说\n${message}`
      const raw = await callModel(this.ctx, { system, user, task: 'chat', maxTokens: 12000 })
      const parsed = extractJson(raw)
      await this.store.update(state => {
        const target = state.articles.find(a => a.id === articleId)
        if (!target) return
        const reply = typeof parsed?.reply === 'string' ? parsed.reply.trim().slice(0, 600) : ''
        if (!parsed) {
          target.chat.push({ role: 'assistant', text: '这次没能读懂模型的回复，稿子没有改动。换个说法再试一次。', error: true })
          return
        }
        const snapToken = snapshot(target, message.slice(0, 30))
        const { receipts } = applyOps(target, parsed.ops)
        if (!receipts.length) discardSnapshot(target, snapToken)
        target.chat.push({ role: 'assistant', text: reply || (receipts.length ? '改好了。' : '这次没有改动。'), receipts, undoable: receipts.length > 0 })
        if (target.chat.length > 60) target.chat.splice(0, target.chat.length - 60)
      })
    })
  }

  /** 改写一个被朱雀标红的段落。上一版留在 block.prev，分数变差时可以退回。 */
  fix(articleId, blockId) {
    return this.start(articleId, 'fix', '改标红段', async () => {
      const article = await this.article(articleId)
      const index = article.blocks.findIndex(b => b.id === blockId)
      if (index === -1) throw new Error('这一段已经不在了')
      const block = article.blocks[index]
      const system = `${await loadSkill('humanizer', this.skillsDir)}\n\n---\n\n${await loadSkill('zhuque', this.skillsDir)}\n\n${FIX_RULES}`
      const score = typeof block.check?.score === 'number' ? `朱雀给它的 AIGC 值是 ${block.check.score}。` : ''
      const user = `# 全文（供你了解上下文，不要改别的段）\n${numbered(article)}\n\n# 要改写的是第 ${index + 1} 段\n${score}\n${block.text}`
      const text = cleanMarkdown(await callModel(this.ctx, { system, user, task: 'fix', maxTokens: 4000 })).replace(/^【\d+】/, '').trim()
      if (!text) throw new Error('模型没有给出改写结果')
      await this.store.update(state => {
        const target = state.articles.find(a => a.id === articleId)
        const current = target?.blocks.find(b => b.id === blockId)
        if (!current) return
        snapshot(target, `改写第 ${index + 1} 段`)
        current.prev = current.text
        current.text = text
        current.check = { status: 'fixed', score: current.check?.score ?? null, level: current.check?.level, source: current.check?.source, round: current.check?.round ?? target.zhuque?.round ?? 0, fixes: (current.check?.fixes ?? 0) + 1 }
        touch(target)
      })
    }, { target: blockId })
  }

  /**
   * 一键处理：按 zhuque skill 的顺序成组改写所有标红段，同时跑三组。
   * 整批开始前存一个快照，撤销一次就全部退回。某一组失败不影响其他组。
   */
  fixAll(articleId) {
    return this.start(articleId, 'fixall', '一键处理', async job => {
      const original = await this.article(articleId)
      const { picked, skipped } = fixPlan(original)
      if (!picked.length) throw new Error('没有需要处理的标红段')
      const groups = fixGroups(original, picked)
      const ids = groups.map(group => group.map(i => original.blocks[i].id))
      job.progress = { done: 0, total: picked.length }
      job.targets = new Set()
      let snapToken = null
      await this.store.update(state => {
        const target = state.articles.find(a => a.id === articleId)
        if (target) snapToken = snapshot(target, `一键处理 ${picked.length} 段`)
      })
      const system = `${await loadSkill('humanizer', this.skillsDir)}\n\n---\n\n${await loadSkill('zhuque', this.skillsDir)}\n\n${BATCH_RULES}`
      let changed = 0
      let failed = 0
      let next = 0
      const runGroup = async groupIds => {
        groupIds.forEach(id => job.targets.add(id))
        try {
          const article = await this.article(articleId)
          const numbers = groupIds.map(id => article.blocks.findIndex(b => b.id === id) + 1).filter(n => n > 0)
          if (!numbers.length) return
          const parts = numbers.map(n => {
            const check = article.blocks[n - 1].check
            const note = check?.source === 'api' ? `朱雀判为${check.level === 'ai' ? 'AI 特征' : '疑似 AI'}` : `AIGC 值 ${check?.score}`
            return `【${n}】（${note}）\n${article.blocks[n - 1].text}`
          }).join('\n\n')
          const user = `# 全文（供你了解上下文，只改下面点名的段）\n${numbered(article)}\n\n# 要一起改写的段\n${parts}`
          const parsed = extractJson(await callModel(this.ctx, { system, user, task: 'fixall', maxTokens: 6000 }))
          const rows = Array.isArray(parsed?.paragraphs) ? parsed.paragraphs : []
          const byNumber = new Map(rows.filter(r => Number.isInteger(r?.block) && typeof r.text === 'string').map(r => [r.block, cleanMarkdown(r.text).replace(/^【\d+】/, '').trim()]))
          if (!byNumber.size) throw new Error('模型没有给出可用的改写')
          await this.store.update(state => {
            const target = state.articles.find(a => a.id === articleId)
            if (!target) return
            numbers.forEach((n, k) => {
              const block = target.blocks.find(b => b.id === groupIds[k])
              const text = byNumber.get(n)
              // 只认点名的段；原样交回的段算处理过，但不计入改写轮数
              if (!block || !text || text.length > 20000) return
              const rewritten = text !== block.text
              if (rewritten) {
                block.prev = block.text
                block.text = text
                changed += 1
              }
              block.check = { status: 'fixed', score: block.check?.score ?? null, level: block.check?.level, source: block.check?.source, round: block.check?.round ?? target.zhuque?.round ?? 0, fixes: (block.check?.fixes ?? 0) + (rewritten ? 1 : 0) }
            })
            touch(target)
          })
        } catch {
          failed += groupIds.length
        } finally {
          groupIds.forEach(id => job.targets.delete(id))
          job.progress.done += groupIds.length
        }
      }
      const worker = async () => {
        while (next < ids.length && !job.stopping) await runGroup(ids[next++])
      }
      await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, ids.length) }, worker))
      const left = picked.length - job.progress.done
      await this.store.update(state => {
        const target = state.articles.find(a => a.id === articleId)
        if (!target) return
        const todo = target.blocks.map((b, i) => (/\[可补[：:]/.test(b.text) && b.check?.status === 'fixed' ? i + 1 : 0)).filter(Boolean)
        const notes = []
        notes.push(job.stopping ? `已停止：处理了 ${job.progress.done} 段，改写 ${changed} 段，还有 ${left} 段没动。` : `一键处理完：改写了 ${changed} 段。`)
        if (failed) notes.push(`${failed} 段这次没改成，可以再点一次。`)
        const skip = [skipped.twice && `${skipped.twice} 段改过两轮，留给你自己重说`, skipped.worse && `${skipped.worse} 段建议退回上一版`, skipped.noise && `${skipped.noise} 段在噪声带`].filter(Boolean)
        if (skip.length) notes.push(`跳过：${skip.join('，')}。`)
        if (todo.length) notes.push(`第 ${todo.join('、')} 段留了 [可补]，要你补真实细节。`)
        notes.push('再检测一轮看效果。')
        target.notice = { error: !changed && failed > 0, text: notes.join(''), at: new Date().toISOString() }
        if (!changed) discardSnapshot(target, snapToken)
      })
    })
  }

  /**
   * 按文章写开头横幅的规格，用横幅脚本自带的检查过一遍；有问题让模型照着问题改一次。
   * 规格按风格分别存，切回之前的风格不用重做。
   */
  banner(articleId) {
    return this.start(articleId, 'banner', '做开头横幅', async () => {
      const article = await this.article(articleId)
      const style = article.bannerStyle ?? DEFAULT_BANNER
      if (!BANNER_STYLES[style]) return
      const system = `${bannerGuide(await loadSkill('banner', this.skillsDir), style)}\n\n${bannerRules(style)}`
      const body = toMarkdown(article).slice(0, 30000)
      const ask = async user => normalizeSpec(extractJson(await callModel(this.ctx, { system, user, task: 'banner', maxTokens: 3000 })), style)
      let spec = await ask(body)
      if (!spec) throw new Error('模型没有给出可用的横幅规格')
      let warnings = await checkBanner(spec)
      if (warnings.length) {
        const retry = await ask(`${body}\n\n# 你上一次写的规格\n${JSON.stringify(spec)}\n\n# 横幅脚本检查出的问题，逐条改掉，其余不动\n${warnings.map(w => `- ${w}`).join('\n')}`)
        if (retry) {
          const again = await checkBanner(retry)
          if (again.length < warnings.length) {
            spec = retry
            warnings = again
          }
        }
      }
      await this.store.update(state => {
        const target = state.articles.find(a => a.id === articleId)
        if (!target) return
        target.banners = { ...(target.banners ?? {}), [style]: { spec, warnings, at: new Date().toISOString() } }
        touch(target)
      })
    })
  }

  /** 把一轮检测结果写回文章。检测期间正文被改过的话段落对不上，放弃这次结果。 */
  commitCheck(articleId, stamp, checked, result, extra = '') {
    return this.store.update(state => {
      const target = state.articles.find(a => a.id === articleId)
      if (!target) return
      if (target.updatedAt !== stamp || target.blocks.length !== checked.blocks.length) throw new Error('检测期间稿子被改过，请重新检测一次')
      target.blocks.forEach((block, i) => { block.check = checked.blocks[i].check })
      target.zhuque = checked.zhuque
      const head = `朱雀第 ${checked.zhuque.round} 轮：`
      const body = result.flagged ? `${result.flagged} 段要处理，${result.passed} 段通过。` : `${result.passed} 段全部通过。`
      const loose = result.unmatched ? `另有 ${result.unmatched} 段没对上检测结果，没有下结论。` : ''
      target.notice = { text: head + body + loose + extra, at: checked.zhuque.lastAt }
      touch(target)
    })
  }

  /** 读一份朱雀报告 PDF 的文字，给段落打上标红或通过。 */
  report(articleId, reportText) {
    return this.start(articleId, 'report', '读朱雀报告', async () => {
      const original = await this.article(articleId)
      const stamp = original.updatedAt
      const article = structuredClone(original)
      const result = await applyReport(this.ctx, article, reportText)
      await this.commitCheck(articleId, stamp, article, result)
    })
  }

  /** 直接调朱雀 API 检测全文，按片段原文对回段落。 */
  detect(articleId, { key, endpoint, fixedLines }) {
    return this.start(articleId, 'report', '朱雀检测', async () => {
      const original = await this.article(articleId)
      const stamp = original.updatedAt
      const article = structuredClone(original)
      const text = await detectionText(toMarkdown(article), fixedLines)
      const found = await detect(text, { key, endpoint, fetchImpl: this.fetchImpl })
      const mapped = mapSegments(article, found.segments)
      if (!mapped.covered.size) throw new Error('朱雀返回的片段和文章段落一段都没对上，这次结果没有采用')
      const result = markBlocks(article, { ...mapped, overall: found.overall }, 'api')
      await this.commitCheck(articleId, stamp, article, result, found.tokens !== null ? `本次用了 ${found.tokens} token。` : '')
    })
  }
}

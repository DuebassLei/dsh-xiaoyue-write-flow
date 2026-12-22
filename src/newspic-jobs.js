// 独立贴图后台渐进渲染任务引擎：按作品加租约、并发页按页合并、晚到结果拒绝、取消与仅补绘失败页。
import { callModel } from './ai.js'
import { newspicDeckStyle, renderNewspicCardWithModel } from './derive.js'
import { acquireJobLeaseSync, readActiveJobLeaseSync } from './job-lease.js'
import { newspicAssetUrl, SHA256_RE } from './newspic-assets.js'
import { computePageFingerprints } from './newspic-diff.js'
import { isImagePage } from './newspic-model.js'
import { qrcodeSlotStyles, resolveBrandElementsForPage } from './newspic-brand.js'
import { resolveTrustedOriginalSlot } from './newspic-input.js'
import { canDeliver } from './newspic-service.js'
import { resolveXhsRunStyleMeta } from './xhs-style-kits.js'

export const NEWSPIC_JOB_SCOPE = 'newspic-work'

function bad(message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra })
}

export const canApply = (job, result) => Boolean(
  job
  && !job.cancelled
  && result
  && job.id === result.id
  && job.hash === result.hash,
)

// 版本大纲快照里还在的 AI 页 id；没有快照返回 null（不过滤）
function liveAiPageIds(run) {
  const pages = run?.outlineSnapshot?.pages
  return pages?.length ? new Set(pages.filter(p => !isImagePage(p)).map(p => p.id)) : null
}

export function assertWorkDeliverable(workOrDetail) {
  const work = workOrDetail?.work ?? workOrDetail
  if (!work) throw bad('作品不存在', 404)
  const incomplete = () => bad('当前作品仍有未完成或失败的页面，请先补绘完成后再导出或推送', 409, { code: 'WORK_INCOMPLETE' })
  const runs = Array.isArray(workOrDetail?.runs) ? workOrDetail.runs : null
  const activeRun = runs ? (runs.find(r => r.id === work.activeRunId) ?? runs.at(-1)) : null
  const activeJob = work.jobs?.active
  // 任务状态是本机专属的；同步过来的作品（本机无任务）靠落盘的 error 状态同样拦住半成品
  if (work.status === 'error' && !activeJob) throw incomplete()
  if (activeJob && activeJob.status !== 'completed') {
    // 只看当前版本里还在的页：失败后被删掉的页不再拦交付
    const live = activeRun && activeJob.runId === activeRun.id ? liveAiPageIds(activeRun) : null
    const pageStates = Object.entries(activeJob.pages ?? {}).filter(([id]) => !live || live.has(id)).map(([, s]) => s)
    if (!canDeliver({ pages: pageStates })) throw incomplete()
  }
  if (runs && !activeRun?.payload?.cards?.length) {
    throw bad('当前版本没有可交付的图卡页面', 409, { code: 'WORK_EMPTY' })
  }
  return true
}

async function runWithConcurrency(items, concurrency, worker) {
  const limit = Math.max(1, Math.min(items.length || 1, Number(concurrency) || 2))
  let cursor = 0
  await Promise.all(Array.from({ length: limit }, async () => {
    while (cursor < items.length) {
      const idx = cursor++
      await worker(items[idx], idx)
    }
  }))
}

async function executeRenderPages({
  root,
  newspicStore,
  workId,
  runId = null,
  targetPageIds = null,
  cardPrompt = '',
  renderPage,
  concurrency = 2,
  host = 'dsh',
  ownerId = null,
  background = false,
  restyle = null,
  lease: givenLease = null,
  planStartedAt = null,
  now = () => new Date().toISOString(),
}) {
  if (typeof renderPage !== 'function') {
    givenLease?.release()
    throw bad('缺少页面渲染执行器', 503)
  }
  // 传入的租约（两阶段生成里策划阶段已取）由本函数接手并负责释放
  const lease = givenLease ?? acquireJobLeaseSync(root, workId, NEWSPIC_JOB_SCOPE, {
    ownerId,
    host,
    label: '生成贴图页面',
    kind: NEWSPIC_JOB_SCOPE,
  })
  const jobId = lease.lease.jobId
  let handedOff = false

  try {
    // 换风格在拿到租约后再改大纲：不会改到正在生成的那一套
    if (restyle && !targetPageIds) await restyle()
    const initialWork = await newspicStore.get(workId)

    // 整套生成永远产出新版本，旧版本（含用户手改）原样保留；只有按页补绘/重绘才在既有版本上逐页合并
    const isFullRender = !targetPageIds
    const resolvedRunId = runId
      || (!isFullRender && initialWork.activeRunId)
      || `run_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
    const existingRun = await newspicStore.getRun(workId, resolvedRunId)
    // 在既有版本上按页重绘时以该版本自己的大纲快照为准：当前大纲已改动也不会丢掉这一版的其他页
    const outline = (!isFullRender && existingRun?.outlineSnapshot?.pages?.length)
      ? existingRun.outlineSnapshot
      : initialWork.outline
    if (!outline?.pages?.length) {
      // 旧版迁移来的作品只有图卡没有大纲：交给前端先按现有图卡整理成待确认大纲
      if (initialWork.activeRunId || initialWork.runSummaries?.length) {
        throw bad('这是旧版作品，还没有大纲：请先按现有图卡整理大纲并确认后再重新生成', 409, { code: 'NEWSPIC_OUTLINE_MISSING' })
      }
      throw bad('请先完成大纲策划后再开始设计', 400)
    }
    // 依据作品当前大纲渲染时，写回前要确认这一页在大纲里没被改过（按版本快照重绘则以快照为准，无需比对）
    const outlineFromWork = outline === initialWork.outline
    const unknownPageIds = (targetPageIds ?? []).filter(id => !outline.pages.some(p => p.id === id))
    if (unknownPageIds.length) throw bad(`要重绘的页不在该版本大纲中：${unknownPageIds.join('、')}`, 400)
    const imagePageIds = (targetPageIds ?? []).filter(id => isImagePage(outline.pages.find(p => p.id === id)))
    if (imagePageIds.length) throw bad('图片页不需要 AI 出图', 400)
    // 没有 HTML 的占位卡片视为缺失
    const existingCardsById = new Map(
      (existingRun?.payload?.cards ?? []).filter(card => card?.html).map(card => [card.id, card]),
    )

    const total = outline.pages.length
    const targetSet = targetPageIds ? new Set(targetPageIds) : new Set(outline.pages.map(p => p.id))
    const pageMeta = {}
    // 与最小重绘同一套页指纹（含模板、品牌、风格与页位），并随版本记下每页依据的输入
    const pageHashes = computePageFingerprints(outline)
    outline.pages.forEach(page => {
      const hash = pageHashes[page.id]
      const alreadyReady = isImagePage(page) || (!targetSet.has(page.id) && existingCardsById.has(page.id))
      pageMeta[page.id] = {
        state: alreadyReady ? 'ready' : 'pending',
        hash,
        error: null,
      }
    })

    const countReady = pagesObj => Object.values(pagesObj).filter(p => p.state === 'ready').length
    // 任务状态只写本机 .jobs 文件，不碰 work.json：不推进修订号，也不随同步漂到其他设备
    // 策划阶段写下的同 id 任务若已被取消、或已被新任务取代（取消时租约已放）：不改写、不出图
    const stale = prev => Boolean(prev && (givenLease ? prev.id !== jobId || prev.cancelled : prev.id === jobId && prev.cancelled))
    const written = await newspicStore.updateJob(workId, prev => (stale(prev) ? null : ({
      id: jobId,
      workId,
      runId: resolvedRunId,
      // 按页重绘/补绘的任务：画布照常停留在该版本上，不切进度页
      targetPageIds: targetPageIds ? [...targetPageIds] : null,
      status: 'running',
      phase: 'rendering',
      cancelled: false,
      pages: pageMeta,
      completedPages: countReady(pageMeta),
      totalPages: total,
      startedAt: now(),
      ...(planStartedAt ? { planStartedAt } : {}),
    })))
    if (written?.id !== jobId || written.cancelled) {
      return { jobId, runId: null, status: 'cancelled', failedPageIds: [] }
    }
    const isCurrentJob = (job, pageId, hash) => canApply(
      job ? { id: job.id, cancelled: Boolean(job.cancelled), hash: job.pages?.[pageId]?.hash } : null,
      { id: jobId, hash },
    )

    const renderAll = async () => {
      const pagesToRender = outline.pages
        .map((page, index) => ({ page, index, hash: pageHashes[page.id] }))
        .filter(item => targetSet.has(item.page.id) && !isImagePage(item.page))

      const failedPageIds = []
      let writeChain = Promise.resolve()

      const serializeWrite = fn => {
        const next = writeChain.then(fn, fn)
        writeChain = next.catch(() => {})
        return next
      }

      await runWithConcurrency(pagesToRender, concurrency, async ({ page, index, hash }) => {
        // 渲染前先检查是否已取消或被新任务取代
        const preJob = await newspicStore.readJob(workId)
        if (preJob?.id !== jobId || preJob?.cancelled) return
        const pre = await newspicStore.get(workId)

        let renderedCard = null
        let pageError = null
        try {
          renderedCard = await renderPage({ work: pre, outline, page, index, total, runId: resolvedRunId, cardPrompt })
        } catch (err) {
          pageError = err?.message || '单页生成失败'
        }

        // 逐页原子合并写回，严格校验 jobId、cancelled 与 pageInputHash（单次锁内同时更新 run 与 work）
        await serializeWrite(async () => {
          if (pageError) {
            failedPageIds.push(page.id)
            await newspicStore.updateJob(workId, job => {
              if (!isCurrentJob(job, page.id, hash)) return null
              job.pages[page.id] = { state: 'failed', hash, error: pageError }
              job.completedPages = countReady(job.pages)
              return job
            })
            return
          }

          const mergeIntoRun = existingRunNow => {
            const deckStyle = newspicDeckStyle(outline)
            const baseRun = existingRunNow ?? {
              id: resolvedRunId,
              workId,
              // 风格 id / 名称按大纲冻结的风格推出（和生成历史、作品库显示一致）
              ...resolveXhsRunStyleMeta({ ...deckStyle, styleId: deckStyle.kitId || '' }),
              createdAt: now(),
              outlineSnapshot: structuredClone(outline),
              templateSnapshot: outline.templateSnapshot ? structuredClone(outline.templateSnapshot) : null,
              brandSnapshot: outline.brandSnapshot ? structuredClone(outline.brandSnapshot) : null,
              payload: {
                title: outline.title,
                body: outline.publishCopy || '',
                tags: outline.tags ?? [],
                cards: [],
                // 画布与导出按 payload 的模式、风格、配色、视觉方向与模板快照还原整套视觉
                ...structuredClone(deckStyle),
              },
            }
            baseRun.payload ||= { cards: [] }
            const cardsById = new Map((baseRun.payload.cards ?? []).map(c => [c.id, c]))
            cardsById.set(page.id, { ...renderedCard, id: page.id })
            baseRun.payload.cards = outline.pages
              .map(p => cardsById.get(p.id))
              .filter(Boolean)
            baseRun.outlineSnapshot = structuredClone(outline)
            baseRun.pageFingerprints = { ...(baseRun.pageFingerprints ?? {}), [page.id]: hash }
            baseRun.editedAt = now()
            return baseRun
          }

          let outlineChanged = false
          await newspicStore.saveRunAndMutateWork(workId, {
            allowUnchecked: true,
            runId: resolvedRunId,
            run: mergeIntoRun,
            setActive: true,
            mutateJob(job, _run, currentWork) {
              if (!isCurrentJob(job, page.id, hash)) return false
              if (outlineFromWork && computePageFingerprints(currentWork?.outline)[page.id] !== hash) {
                outlineChanged = true
                return false
              }
              job.pages[page.id] = { state: 'ready', hash, error: null }
              job.completedPages = countReady(job.pages)
              return true
            },
            now: now(),
          })
          if (outlineChanged) {
            failedPageIds.push(page.id)
            await newspicStore.updateJob(workId, job => {
              if (!isCurrentJob(job, page.id, hash)) return null
              job.pages[page.id] = { state: 'failed', hash, error: '生成期间这一页的大纲已改动，旧结果未写回，请补绘' }
              job.completedPages = countReady(job.pages)
              return job
            })
          }
        })
      })

      // 锁内收尾任务状态，再把结果落成 work.json 上的作品状态（error 随同步传播，其他设备据此拦截交付）
      let finalOutcome = { jobId, runId: resolvedRunId, status: 'superseded', failedPageIds }
      await newspicStore.updateJob(workId, job => {
        if (!job || job.id !== jobId) return null
        if (job.cancelled) {
          finalOutcome = { jobId, runId: resolvedRunId, status: 'cancelled', failedPageIds }
          return { ...job, status: 'cancelled', finishedAt: now() }
        }
        const remainingFailed = Object.entries(job.pages ?? {}).filter(([, s]) => s.state !== 'ready').map(([id]) => id)
        const finalStatus = remainingFailed.length === 0 ? 'completed' : 'partial'
        finalOutcome = { jobId, runId: resolvedRunId, status: finalStatus, failedPageIds: remainingFailed }
        return { ...job, status: finalStatus, completedPages: countReady(job.pages ?? {}), finishedAt: now() }
      })
      if (finalOutcome.status !== 'superseded') {
        await settleWorkStatus(newspicStore, workId, finalOutcome.status, now())
      }

      return finalOutcome
    }

    if (!background) return await renderAll()
    // 后台跑：请求只等到任务建好就返回，页面按任务文件轮询进度；租约随任务结束释放
    handedOff = true
    void renderAll()
      .catch(err => failRenderJob({ newspicStore, workId, jobId, err, now }))
      .finally(() => lease.release())
    return { jobId, runId: resolvedRunId, status: 'running', failedPageIds: [] }
  } finally {
    if (!handedOff) lease.release()
  }
}

// 后台任务意外中断：任务记为 interrupted 并把作品落成 error，补绘入口可接着补
export async function failRenderJob({ newspicStore, workId, jobId, err, now }) {
  let mine = false
  let planning = false
  await newspicStore.updateJob(workId, job => {
    if (!job || job.id !== jobId || job.status !== 'running') return null
    mine = true
    planning = job.phase === 'planning'
    return { ...job, status: 'interrupted', error: err?.message || '生成任务中断', finishedAt: now() }
  }).catch(() => {})
  // 策划阶段中断：作品还是草稿，输入都在，不落成 error
  if (mine && !planning) await settleWorkStatus(newspicStore, workId, 'interrupted', now()).catch(() => {})
}

// 任务结束后作品落盘状态：部分失败/中断为 error，其余回到可编辑或待确认（覆盖策划阶段写下的 generating）
async function settleWorkStatus(newspicStore, workId, jobStatus, now) {
  await newspicStore.save(workId, {
    keepRev: true,
    mutate(draft) {
      if (jobStatus === 'partial' || jobStatus === 'interrupted') draft.status = 'error'
      else if (jobStatus === 'completed') draft.status = 'editing'
      else if (draft.status === 'generating' || draft.status === 'error') {
        draft.status = draft.runSummaries?.length ? 'editing' : 'awaiting-review'
      }
    },
    now,
  })
}

export async function startRenderJob(params) {
  return executeRenderPages(params)
}

export async function retryFailedPages({ root, newspicStore, workId, renderPage, concurrency = 2, host = 'dsh', ownerId = null, background = false } = {}) {
  const work = await newspicStore.get(workId)
  const activeJob = work.jobs?.active
  const runId = activeJob?.runId ?? work.activeRunId
  // 以这次补绘实际依据的大纲为准（版本已有快照用快照，否则用作品当前大纲，与 executeRenderPages 一致）：
  // 补其中旧任务没成功的页和版本里缺卡的页。首轮失败后大纲增删过页、或本机没有任务记录（同步来的作品）也能一次补齐
  const run = runId ? await newspicStore.getRun(workId, runId) : null
  const outline = run?.outlineSnapshot?.pages?.length ? run.outlineSnapshot : work.outline
  const have = new Set((run?.payload?.cards ?? []).filter(c => c?.html).map(c => c.id))
  const unfinished = new Set(Object.entries(activeJob?.pages ?? {}).filter(([, meta]) => meta.state !== 'ready').map(([id]) => id))
  const targetPageIds = (outline?.pages ?? []).filter(p => !isImagePage(p)).map(p => p.id).filter(id => unfinished.has(id) || !have.has(id))
  if (!targetPageIds.length) {
    const now = new Date().toISOString()
    // 失败页已被删掉：任务按版本里还在的页收尾为完成
    const live = new Set((outline?.pages ?? []).map(p => p.id))
    await newspicStore.updateJob(workId, job => {
      if (!job || job.runId !== runId || !['partial', 'interrupted'].includes(job.status)) return null
      const pages = Object.fromEntries(Object.entries(job.pages ?? {}).filter(([id]) => live.has(id)))
      return { ...job, status: 'completed', pages, completedPages: Object.keys(pages).length, totalPages: live.size, finishedAt: now }
    })
    if (work.status === 'error') await settleWorkStatus(newspicStore, workId, 'completed', now)
    return { status: 'completed', runId, failedPageIds: [] }
  }
  return executeRenderPages({
    root,
    newspicStore,
    workId,
    runId,
    targetPageIds,
    renderPage,
    concurrency,
    host,
    ownerId,
    background,
  })
}

export async function cancelRenderJob({ newspicStore, workId, now = new Date().toISOString() } = {}) {
  let cancelled = false
  await newspicStore.updateJob(workId, job => {
    if (!job || job.status !== 'running') return null
    cancelled = true
    return { ...job, cancelled: true, status: 'cancelled', cancelledAt: now }
  })
  return { cancelled, work: await newspicStore.get(workId) }
}

function escapeAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/**
 * 默认单页渲染执行器：调用宿主模型设计本页 1080×1440 卡片 HTML（失败即抛错，由任务记为失败页），
 * 再将本页绑定的受控原图与品牌固定元素以受保护标记（data-trusted-original / data-fixed-brand）注入，供前端与 CLI 缺图校验。
 */
const ORIGINAL_SLOT_RE = /<figure\b[^>]*\bclass="[^"]*\bws-original-slot\b[^"]*"[^>]*>\s*<\/figure>/

export function createDefaultPageRenderer({ ctx = null, root = null, callModelFn = callModel } = {}) {
  return async function defaultPageRenderer({ work, outline, page, index, cardPrompt = '' }) {
    const cardModel = {
      id: page.id,
      kind: page.kind || (index === 0 ? 'cover' : 'list'),
      heading: page.heading || outline?.title || `第 ${index + 1} 页`,
      body: page.body || '',
      // 画布文案面板按 xhs 卡片读 lines，缺了会整页白屏
      lines: String(page.body || '').split(/\n+/).map(s => s.trim()).filter(Boolean),
    }
    const { html: baseHtml, pageCss } = await renderNewspicCardWithModel(ctx, { work, outline, index, root, callModelFn, cardPrompt })

    const boundRefs = Array.isArray(work?.input?.refs) ? work.input.refs : []
    const originalTags = (Array.isArray(page.assetIds) ? page.assetIds : [])
      .filter(assetId => boundRefs.some(r => (r?.id === assetId || r?.hash === assetId) && r?.hash))
      .map(assetId => {
        const slot = resolveTrustedOriginalSlot({ pageId: page.id, assetId, boundRefs })
        return `<figure class="ws-trusted-original"><img data-trusted-original="1" data-page-id="${escapeAttr(page.id)}" data-asset-id="${escapeAttr(slot.assetId)}" src="${escapeAttr(slot.src)}" alt="${escapeAttr(slot.alt)}" style="object-fit:${escapeAttr(slot.fit)};max-width:100%;" /></figure>`
      })

    const pageIds = (outline?.pages ?? []).map(p => p.id)
    const brandEls = resolveBrandElementsForPage(outline?.brandSnapshot, page.id, pageIds)
    // 品牌快照可能来自旧数据或其他设备：坏摘要的元素跳过，不能让这一页整页渲染失败
    const brandFigure = (el, style = null) => {
      const src = newspicAssetUrl(el.hash)
      const figStyle = style ? ` style="${style.figure}"` : ''
      const imgStyle = style ? ` style="${style.img}"` : ''
      return `<figure class="ws-fixed-brand" data-kind="${escapeAttr(el.kind || 'logo')}"${figStyle}><img data-fixed-brand="1" data-page-id="${escapeAttr(page.id)}" data-asset-id="${escapeAttr(el.id || el.hash)}" src="${escapeAttr(src)}" alt="${escapeAttr(el.label || el.kind || '品牌元素')}"${imgStyle} /></figure>`
    }
    const validEls = brandEls.filter(el => typeof el?.hash === 'string' && SHA256_RE.test(el.hash))
    const brandTags = validEls.filter(el => el.kind !== 'qrcode').map(el => brandFigure(el))
    // 二维码固定版位：放在模型根容器之外、直接挂在画板上，按画板右下角定位，不随模型布局漂移或被裁切
    const qrTags = validEls.filter(el => el.kind === 'qrcode').map(el => brandFigure(el, qrcodeSlotStyles()))

    // 原图优先填进模型留的图位，没留图位的才和品牌元素一起追加到根容器末尾；多余的空图位去掉
    let slotted = baseHtml
    const leftover = originalTags.filter(tag => {
      const next = slotted.replace(ORIGINAL_SLOT_RE, tag)
      if (next === slotted) return true
      slotted = next
      return false
    })
    slotted = slotted.replace(new RegExp(ORIGINAL_SLOT_RE.source, 'g'), '')
    const injected = [...leftover, ...brandTags].join('')
    const html = (injected
      ? (slotted.includes('</div>') ? slotted.replace(/<\/div>\s*$/, `${injected}</div>`) : `${slotted}${injected}`)
      : slotted) + qrTags.join('')

    return {
      ...cardModel,
      html,
      pageCss,
    }
  }
}

/** 宿主重启后扫描本机 running 但无活跃租约的独立贴图任务，标记为可恢复的 interrupted。只看本机任务文件，不会误伤同步来的作品。 */
export async function reconcileInterruptedWorkJobs({ root, newspicStore, now = new Date().toISOString() } = {}) {
  let interruptedCount = 0
  for (const workId of await newspicStore.listJobWorkIds()) {
    if (readActiveJobLeaseSync(root, workId, NEWSPIC_JOB_SCOPE)) continue
    try {
      let marked = false
      let planning = false
      await newspicStore.updateJob(workId, job => {
        if (job?.status !== 'running') return null
        marked = true
        planning = job.phase === 'planning'
        return { ...job, status: 'interrupted', interruptedAt: now }
      })
      if (!marked) continue
      if (!planning) await settleWorkStatus(newspicStore, workId, 'interrupted', now)
      interruptedCount += 1
    } catch {}
  }
  return { interruptedCount }
}

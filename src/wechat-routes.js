// src/wechat-routes.js
// /dsh-xiaoyue-write-flow/wechat/* 接口。host.js 在 route() 里分流到这里。
import { cacheMpHeadImg, readSettings } from './settings.js'
import { latestCover, pushWechatDraft, verifyCredentials } from './wechat.js'
import { readCover } from './cover.js'
import { xhsNewspicContent } from './derive-shared.js'
import { xhsRunsView } from './derive.js'
import { mpAccountSettings, mustFind } from './guards.js'
import { MAX_NEWSPIC_ZIP, json, readBuffer } from './http-utils.js'
import { draftJobMap, newspicJobMap } from './job-stores.js'
import { getNewspicStore } from './newspic-service.js'
import { assertWorkDeliverable } from './newspic-jobs.js'
import { planWorkAccountPush, recordWorkDelivery } from './newspic-delivery.js'
import { parseNewspicZipPayload, startWechatDraftJob, startWechatNewspicJob } from './wechat-jobs.js'

export function isWechatPath(path) {
  return path.startsWith('wechat/')
}

export async function routeWechat(deps, req, res, path, url, helpers) {
  const { store, selection = null } = deps
  const { snap, readBody } = helpers

  if (path === 'wechat/newspic/start') {
    let zipBuffer
    try {
      zipBuffer = await readBuffer(req, MAX_NEWSPIC_ZIP)
    } catch (err) {
      if (err.status === 413) return json(res, 413, { error: '贴图打包体积超过 40 MB，请精简卡片内嵌图片后重试。' })
      throw err
    }
    const parsed = await parseNewspicZipPayload(zipBuffer)
    const state = await store.read()
    const settings = await readSettings(store.root)

    // 作品模式：独立贴图作品的推送，manifest 带 workId，无 article 上下文。
    const workId = parsed.workId || url.searchParams.get('workId') || ''
    if (workId) {
      const ns = getNewspicStore(deps)
      const detail = await ns.get(workId, { includeRuns: true })
      assertWorkDeliverable(detail)
      const runs = Array.isArray(detail.runs) ? detail.runs : []
      const matchedRun = (parsed.runId ? runs.find(r => r.id === parsed.runId) : null)
        || runs.find(r => r.id === detail.activeRunId)
        || runs.at(-1)
        || null
      const resolvedRunId = parsed.runId || matchedRun?.id || ''
      const resolvedTitle = parsed.title || matchedRun?.payload?.title || detail.title || '未命名'
      const resolvedContent = parsed.content || xhsNewspicContent({
        body: matchedRun?.payload?.body ?? '',
        tags: matchedRun?.payload?.tags ?? [],
        fallbackTitle: resolvedTitle,
      })
      const accountPick = mpAccountSettings(settings, url.searchParams.get('accountId') ?? '')
      const activeSettings = accountPick.settings
      const appId = activeSettings.mp?.appId || ''
      const pushPlan = appId && resolvedRunId
        ? planWorkAccountPush({ work: detail, runId: resolvedRunId, appId, forceNew: parsed.forceNew })
        : { existingMediaId: null, mode: 'create', key: '' }
      if (pushPlan.mode === 'create' && parsed.images.some(item => item.reused)) {
        return json(res, 400, { error: '当前账号尚无有效历史回执或已切换账号，请重新上传卡片素材后再推送。' })
      }
      // 复用的素材必须是本账号这一版本推送回执里的，不能拿任意 media_id 拼进草稿
      const ownedMediaIds = new Set(Object.values(detail.deliveries?.[pushPlan.key]?.cardReceipts ?? {}).map(r => r?.mediaId).filter(Boolean))
      if (parsed.images.some(item => item.reused && !ownedMediaIds.has(item.mediaId))) {
        return json(res, 400, { error: '复用的贴图素材不在当前账号的推送回执里，请重新上传卡片素材后再推送。' })
      }
      const job = await startWechatNewspicJob(deps, {
        article: null,
        ownerKey: detail.id,
        leaseScope: 'newspic-work',
        leaseKey: detail.id,
        receiptWriter: ({ mediaId, appId: pushedAppId, pushedAt, cards }) => recordWorkDelivery({
          newspicStore: ns,
          workId: detail.id,
          expectedRev: detail.rev,
          allowUnchecked: true,
          runId: resolvedRunId,
          appId: pushedAppId,
          mediaId,
          cardReceipts: Object.fromEntries((cards ?? []).map(card => [card.pageId ?? '', card])),
          contentHash: '',
          now: new Date(pushedAt ?? Date.now()).toISOString(),
        }),
        receiptsCleaner: null,
        title: resolvedTitle,
        content: resolvedContent,
        images: parsed.images,
        settings: activeSettings,
        accountId: accountPick.account?.id ?? '',
        existingMediaId: pushPlan.existingMediaId,
        clientWarnings: parsed.warnings,
      })
      return json(res, 200, { ok: true, jobId: job.id, workId: detail.id })
    }

    const article = mustFind(state, parsed.id || url.searchParams.get('id'), selection)
    const accountPick = mpAccountSettings(settings, url.searchParams.get('accountId') ?? '')
    const activeSettings = accountPick.settings
    const runs = xhsRunsView(article)
    const matchedRun = (parsed.runId ? runs.find(r => r.id === parsed.runId) : null)
      || runs.find(r => r.active)
      || runs.at(-1)
      || null
    const resolvedRunId = parsed.runId || matchedRun?.id || ''
    const resolvedTitle = parsed.title || matchedRun?.payload?.title || article.title || '未命名'
    const resolvedContent = parsed.content || xhsNewspicContent({
      body: matchedRun?.payload?.body ?? '',
      tags: matchedRun?.payload?.tags ?? [],
      fallbackTitle: resolvedTitle,
    })
    const savedNewspic = matchedRun?.wechatNewspic ?? null
    const sameAccount = Boolean(!savedNewspic?.appId || !activeSettings.mp?.appId || savedNewspic.appId === activeSettings.mp.appId)
    if (!sameAccount && parsed.images.some(item => item.reused)) {
      return json(res, 400, { error: '当前公众号账号已切换，请重新推送贴图以重新上传卡片素材。' })
    }
    const existingMediaId = !parsed.forceNew
      && savedNewspic?.mediaId
      && sameAccount
      ? savedNewspic.mediaId
      : null
    const job = await startWechatNewspicJob(deps, {
      article,
      runId: resolvedRunId,
      title: resolvedTitle,
      content: resolvedContent,
      images: parsed.images,
      settings: activeSettings,
      accountId: accountPick.account?.id ?? '',
      existingMediaId,
      clientWarnings: parsed.warnings,
    })
    return json(res, 200, { ...(await snap()), ok: true, jobId: job.id })
  }

  const body = await readBody()
  switch (path) {
    case 'wechat/verify': {
      // 验证公众号凭证能不能换到 access_token。填了新的就用新的，没填就用已保存的。
      const settings = await readSettings(store.root)
      const accountId = typeof body.accountId === 'string' ? body.accountId.trim() : ''
      const account = accountId ? (settings.mpAccounts ?? []).find(item => item.id === accountId) : null
      const appId = typeof body.mpAppId === 'string' && body.mpAppId.trim() ? body.mpAppId.trim() : (account?.appId || settings.mp.appId)
      const appSecret = typeof body.mpAppSecret === 'string' && body.mpAppSecret.trim() ? body.mpAppSecret.trim() : (account?.appSecret || settings.mp.appSecret)
      if (!appId || !appSecret) throw Object.assign(new Error('请先填写 AppID 和 AppSecret 再验证。'), { status: 400 })
      const { nickname, headImg } = await verifyCredentials(appId, appSecret, deps.fetchImpl)
      if (headImg) {
        await cacheMpHeadImg(store.root, appId, headImg)
      }
      return json(res, 200, { ok: true, nickname, headImg })
    }
    case 'wechat/draft/start': {
      const article = mustFind(await store.read(), body.id)
      if (typeof body.html !== 'string' || !body.html.trim()) throw Object.assign(new Error('没有要推送的正文，先回到排版预览再推送。'), { status: 400 })
      const settings = await readSettings(store.root)
      const accountPick = mpAccountSettings(settings, body.accountId)
      const cover = latestCover(article)
      let coverImage = null
      if (cover) {
        try {
          coverImage = { buffer: await readCover(store.root, cover.id, cover.format), format: cover.format }
        } catch {
          // 本地封面文件缺失时降级用占位图，推送照常进行
        }
      }
      const existingMediaId = typeof body.existingMediaId === 'string' && body.existingMediaId.trim()
        ? body.existingMediaId.trim()
        : null
      const job = await startWechatDraftJob(deps, {
        article,
        html: body.html,
        settings: accountPick.settings,
        cover: coverImage,
        existingMediaId,
        accountId: accountPick.account?.id ?? '',
      })
      return json(res, 200, { ...(await snap()), ok: true, jobId: job.id })
    }
    case 'wechat/draft/dismiss': {
      const articleId = String(body.id ?? '').trim()
      if (articleId) {
        const map = draftJobMap(store)
        const existing = map.get(articleId)
        if (existing && existing.status !== 'running' && (!body.jobId || existing.id === body.jobId)) {
          map.delete(articleId)
        }
      }
      return json(res, 200, { ...(await snap()), ok: true })
    }
    case 'wechat/newspic/dismiss': {
      const articleId = String(body.id ?? '').trim()
      if (articleId) {
        const map = newspicJobMap(store)
        const existing = map.get(articleId)
        if (existing && existing.status !== 'running' && (!body.jobId || existing.id === body.jobId)) {
          map.delete(articleId)
        }
      }
      return json(res, 200, { ...(await snap()), ok: true })
    }
    case 'wechat/draft': {
      // 页面把排版好的 HTML（横幅 + 正文，和复制到公众号的同一份）发上来，推到草稿箱。
      const article = mustFind(await store.read(), body.id)
      if (typeof body.html !== 'string' || !body.html.trim()) throw Object.assign(new Error('没有要推送的正文，先回到排版预览再推送。'), { status: 400 })
      const settings = await readSettings(store.root)
      const accountPick = mpAccountSettings(settings, body.accountId)
      const cover = latestCover(article)
      let coverImage = null
      if (cover) {
        try {
          coverImage = { buffer: await readCover(store.root, cover.id, cover.format), format: cover.format }
        } catch {
          // 本地封面文件缺失时降级用占位图，推送照常进行
        }
      }
      const result = await pushWechatDraft({ article, html: body.html, settings: accountPick.settings, cover: coverImage, fetchImpl: deps.fetchImpl })
      const warnings = Array.isArray(result.warnings) ? [...result.warnings] : []
      try {
        await store.update(state => {
          const current = state.articles.find(item => item.id === article.id)
          if (current) current.wechatDraftPushedAt = new Date().toISOString()
        })
      } catch {
        warnings.push('公众号草稿已成功推送，但本地未能记录推送状态。')
      }
      // 返回完整快照和其它 act 一样，warnings 让页面在推送成功后也能看到占位封面这类提醒
      return json(res, 200, { ...(await snap()), ok: true, mediaId: result.mediaId, warnings })
    }
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

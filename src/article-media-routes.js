// /dsh-xiaoyue-write-flow/images/*、svg-cards/*、zhuque/* 接口。
import { MAX_LOCAL_IMAGE } from './cloudinary.js'
import { mustFind, notBusy } from './guards.js'
import { MAX_PDF, json, readBuffer } from './http-utils.js'
import { imageHost, uploadLocalImage } from './image-host.js'
import { pdfToText } from './report.js'
import { readSettings } from './settings.js'
import { draftSvgCard, insertSvgCard, previewSvgCard } from './svg-cards.js'
import { detect } from './zhuque.js'

export async function routeArticleMedia(deps, req, res, path, url, helpers) {
  const { ctx, pipeline, store } = deps
  const { ok } = helpers
  if (path === 'zhuque/report') {
    const state = await store.read()
    const article = mustFind(state, url.searchParams.get('id'))
    notBusy(pipeline, article.id)
    const text = await pdfToText(await readBuffer(req, MAX_PDF))
    pipeline.report(article.id, text)
    return ok()
  }
  if (path === 'images/upload') {
    const article = mustFind(await store.read(), url.searchParams.get('id'))
    if (article.archivedAt) return json(res, 409, { error: '归档稿件不能上传图片，请先恢复。' })
    const image = await readBuffer(req, MAX_LOCAL_IMAGE)
    const settings = await readSettings(store.root)
    const publicUrl = await uploadLocalImage(image, imageHost(settings), deps.fetchImpl, { articleId: article.id })
    return json(res, 200, { url: publicUrl })
  }
  const body = await helpers.readBody()
  switch (path) {
    case 'svg-cards/draft':
      return json(res, 200, await draftSvgCard(ctx, store, body))
    case 'svg-cards/preview':
      return json(res, 200, await previewSvgCard(store, body, await readSettings(store.root)))
    case 'svg-cards/insert':
      await insertSvgCard(store, body)
      return ok()
    case 'zhuque/test': {
      // 用一句固定的话试一次，确认密钥和接口地址能用。填了新密钥就试新的，没填就试已保存的。
      const settings = await readSettings(store.root)
      const key = typeof body.zhuqueKey === 'string' && body.zhuqueKey.trim() ? body.zhuqueKey.trim() : settings.zhuqueKey
      const endpoint = typeof body.zhuqueEndpoint === 'string' && body.zhuqueEndpoint.trim() ? body.zhuqueEndpoint.trim() : settings.zhuqueEndpoint
      const result = await detect('今天下楼取快递的时候，发现小区门口新开了一家面馆，排队的人不少，我就没进去。', { key, endpoint, fetchImpl: deps.fetchImpl })
      return json(res, 200, { ok: true, tokens: result.tokens })
    }
    case 'zhuque/detect': {
      const article = mustFind(await store.read(), body.id)
      if (!article.blocks.length) throw Object.assign(new Error('这篇文章还没有正文'), { status: 400 })
      const settings = await readSettings(store.root)
      if (!settings.zhuqueKey) throw Object.assign(new Error('还没有设置朱雀 API Key，点右上角的齿轮去设置'), { status: 400 })
      pipeline.detect(article.id, { key: settings.zhuqueKey, endpoint: settings.zhuqueEndpoint, fixedLines: settings.fixedLines })
      return ok()
    }
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

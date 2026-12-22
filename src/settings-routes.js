// src/settings-routes.js
// /dsh-xiaoyue-write-flow/settings、chatgpt-sub、模型兼容性等设置接口 接口。host.js 在 route() 里分流到这里。
import { MAX_LOCAL_IMAGE } from './cloudinary.js'
import { beginChatGPTSubLogin, logoutChatGPTSub, testChatGPTSubConnection } from './chatgpt-sub.js'
import { imageHost, uploadLocalImage } from './image-host.js'
import { listCompatModels } from './compat-models.js'
import { readPublicSettings, readSettings, updateSettings } from './settings.js'
import { setModelOverride, setModelSlotOverrides } from './ai.js'
import { json, readBuffer } from './http-utils.js'
import { VERSION } from './plugin-meta.js'

export function isSettingsPath(path) {
  return path === 'settings' || path.startsWith('settings/') || path.startsWith('chatgpt-sub/') || path.startsWith('image-compat/') || path.startsWith('llm-compat/')
}

export async function routeSettings(deps, req, res, path, url, helpers) {
  const { store } = deps
  const { readBody } = helpers

  if (path === 'settings/portrait') {
    const image = await readBuffer(req, MAX_LOCAL_IMAGE)
    // 生图接口的参考图不收动图；uploadLocalImage 为正文图片保留了 GIF，这里单独挡掉
    if (['GIF87a', 'GIF89a'].includes(image.toString('ascii', 0, 6))) return json(res, 400, { error: '参考照片请用 PNG、JPEG 或 WebP。' })
    const settings = await readSettings(store.root)
    return json(res, 200, { url: await uploadLocalImage(image, imageHost(settings), deps.fetchImpl) })
  }

  const body = await readBody()
  switch (path) {
    case 'settings': {
      const patch = deps.isolateModel ? (({ model: _ignored, modelSlots: _ignoredSlots, ...rest }) => rest)(body) : body
      const next = await updateSettings(store.root, patch)
      if (!deps.isolateModel) {
        setModelOverride(next.model)
        setModelSlotOverrides(next.modelSlots)
      }
      // 桌面端改了自定义接入配置时立即热生效（独立 CLI 上下文才有 setConfig）。
      if (typeof deps.ctx.get('llm')?.setConfig === 'function') {
        deps.ctx.get('llm').setConfig({ apiKey: next.llmApiKey, baseUrl: next.llmBaseUrl, model: next.llmModel })
      }
      return json(res, 200, { ...(await readPublicSettings(store.root, next)), version: VERSION })
    }
    case 'chatgpt-sub/login': {
      const started = await beginChatGPTSubLogin(store.root, { fetchImpl: deps.fetchImpl })
      return json(res, 200, { ok: true, url: started.url })
    }
    case 'chatgpt-sub/logout': {
      await logoutChatGPTSub(store.root)
      return json(res, 200, { ok: true, loggedIn: false, email: '' })
    }
    case 'chatgpt-sub/test': {
      const result = await testChatGPTSubConnection(store.root)
      return json(res, 200, result)
    }
    case 'image-compat/test':
    case 'image-compat/models': {
      // 草稿里填了就用草稿值，没填用已保存的；地址同样经过协议校验。
      const settings = await readSettings(store.root)
      const pick = (field) => typeof body[field] === 'string' && body[field].trim() ? body[field].trim() : settings[field]
      const baseUrl = pick('compatBaseUrl')
      const apiKey = pick('compatKey')
      if (!baseUrl || !apiKey) throw Object.assign(new Error('请先填写自定义生图接口的地址和 API Key。'), { status: 400 })
      const result = await listCompatModels({ baseUrl, apiKey, fetchImpl: deps.fetchImpl })
      if (path === 'image-compat/models') return json(res, 200, result)
      const model = pick('compatModel')
      return json(res, 200, {
        ok: true,
        count: result.count,
        unsupported: Boolean(result.unsupported),
        modelFound: result.unsupported || !model ? null : result.models.includes(model),
      })
    }
    case 'llm-compat/models': {
      // 桌面端自定义文本模型接入：草稿里填了就用草稿值，没填用已保存的。
      // 复用生图接口的连通性测试（同一个 /models 协议），但文案面向聊天模型。
      const settings = await readSettings(store.root)
      const profile = typeof body.profileId === 'string'
        ? settings.llmProfiles?.find(item => item.id === body.profileId)
        : null
      const pick = (field) => typeof body[field] === 'string' && body[field].trim()
        ? body[field].trim()
        : (profile?.[field] ?? settings[field])
      const baseUrl = pick('llmBaseUrl')
      const apiKey = pick('llmApiKey')
      if (!baseUrl || !apiKey) throw Object.assign(new Error('请先填写自定义模型接口的地址和 API Key。'), { status: 400 })
      const result = await listCompatModels({ baseUrl, apiKey, fetchImpl: deps.fetchImpl, label: '自定义模型接口' })
      return json(res, 200, { ok: true, models: result.models, count: result.count, unsupported: Boolean(result.unsupported) })
    }
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

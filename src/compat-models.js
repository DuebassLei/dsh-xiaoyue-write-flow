// 自定义（OpenAI 兼容）生图接口的连通性测试与模型列表：GET {base}/models。
import { normalizeCompatBaseUrl } from './cover.js'

const MODELS_TIMEOUT_MS = 15_000
const MAX_MODELS = 500
const IMAGE_MODEL_HINT = /image|img|flux|seedream|qwen-image|wan|kolors|sd|dall|kontext|imagen|cogview|hidream/i

const redact = (text, apiKey) => {
  let value = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (apiKey) value = value.split(apiKey).join('[已隐藏]')
  return value.replace(/Bearer\s+\S+/gi, 'Bearer [已隐藏]').slice(0, 200)
}

/** 去重后把名字像生图模型的排在前面，组内保持原顺序。 */
export function rankImageModels(ids) {
  const unique = [...new Set(ids.filter(id => typeof id === 'string' && id.trim()).map(id => id.trim()))]
  return [...unique.filter(id => IMAGE_MODEL_HINT.test(id)), ...unique.filter(id => !IMAGE_MODEL_HINT.test(id))]
}

export async function listCompatModels({ baseUrl, apiKey, fetchImpl = fetch, label = '自定义生图接口' }) {
  const base = normalizeCompatBaseUrl(baseUrl)
  if (!apiKey) throw Object.assign(new Error(`请先填写${label}的 API Key。`), { status: 400 })
  let res
  try {
    res = await fetchImpl(`${base}/models`, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
      headers: { authorization: `Bearer ${apiKey}` },
    })
  } catch (err) {
    const reason = err?.name === 'TimeoutError' ? '15 秒内没有响应' : redact(err?.message, apiKey)
    throw Object.assign(new Error(`连不上${label}：${reason || '网络错误'}。请检查接口地址和网络。`), { status: 502 })
  }
  const text = await res.text().catch(() => '')
  if (res.status === 404) return { ok: true, models: [], count: 0, unsupported: true }
  if (res.status === 401 || res.status === 403) {
    throw Object.assign(new Error(`${label}鉴权失败（HTTP ${res.status}），请检查 API Key。`), { status: 400 })
  }
  if (!res.ok) {
    let detail = ''
    try {
      const body = JSON.parse(text)
      detail = body?.error?.message ?? body?.message ?? ''
    } catch {
      detail = /^\s*</.test(text) ? '返回了网页，接口地址可能填错了' : text
    }
    detail = redact(detail, apiKey)
    throw Object.assign(new Error(`${label}返回 HTTP ${res.status}${detail ? `：${detail}` : ''}`), { status: 502 })
  }
  let body
  try {
    body = JSON.parse(text)
  } catch {
    throw Object.assign(new Error(/^\s*</.test(text)
      ? `${label}返回了网页而不是 JSON，接口地址可能填错了，通常应以 /v1 结尾。`
      : `${label}的模型列表不是 JSON。`), { status: 502 })
  }
  const list = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : Array.isArray(body) ? body : []
  const ids = list.map(item => (typeof item === 'string' ? item : item?.id ?? item?.name ?? ''))
  const ranked = rankImageModels(ids)
  return { ok: true, models: ranked.slice(0, MAX_MODELS), count: ranked.length }
}

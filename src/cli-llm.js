// 独立 CLI 运行时的 OpenAI 兼容模型适配器：实现 src/ai.js 消费的 ctx.get('llm') / agentDefaultModel 契约。
const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1'
const DEFAULT_MODEL = 'deepseek-chat'
const TIMEOUT_MS = 120_000

const ENV_STUDIO_KEY = ['XIAOYUE', 'WRITE', 'FLOW', 'API', 'KEY'].join('_')
const ENV_STUDIO_BASE = ['XIAOYUE', 'WRITE', 'FLOW', 'BASE', 'URL'].join('_')
const ENV_STUDIO_MODEL = ['XIAOYUE', 'WRITE', 'FLOW', 'MODEL'].join('_')
const ENV_OPENAI_KEY = ['OPENAI', 'API', 'KEY'].join('_')
const ENV_OPENAI_BASE = ['OPENAI', 'BASE', 'URL'].join('_')
const ENV_OPENAI_MODEL = ['OPENAI', 'MODEL'].join('_')

function trimSlash(url) {
  return String(url ?? '').trim().replace(/\/+$/, '')
}

function scrub(text, key) {
  let out = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (key) out = out.split(key).join('[已隐藏]')
  return out.replace(/Bearer\s+\S+/gi, 'Bearer [已隐藏]').slice(0, 400)
}

function validateBaseUrl(raw) {
  let url
  try {
    url = new URL(raw)
  } catch {
    throw Object.assign(new Error('模型接口地址不是有效的 URL。'), { status: 400 })
  }
  const localHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
  if (url.protocol === 'https:') return trimSlash(url.toString())
  if (url.protocol === 'http:' && localHosts.has(url.hostname)) return trimSlash(url.toString())
  throw Object.assign(new Error('模型接口地址必须使用 https://（仅本机调试允许 http://localhost 或 127.0.0.1）。'), { status: 400 })
}

export function resolveStandaloneLlmConfig(env = process.env, overrides = {}) {
  const apiKey = String(overrides.apiKey ?? env[ENV_STUDIO_KEY] ?? env[ENV_OPENAI_KEY] ?? '').trim()
  const baseUrl = trimSlash(overrides.baseUrl ?? env[ENV_STUDIO_BASE] ?? env[ENV_OPENAI_BASE] ?? DEFAULT_BASE_URL)
  const model = String(overrides.model ?? env[ENV_STUDIO_MODEL] ?? env[ENV_OPENAI_MODEL] ?? DEFAULT_MODEL).trim()
  const ownKey = String(overrides.apiKey ?? env[ENV_STUDIO_KEY] ?? '').trim()
  const explicitBase = String(overrides.baseUrl ?? env[ENV_STUDIO_BASE] ?? env[ENV_OPENAI_BASE] ?? '').trim()
  return {
    provider: 'openai-compatible',
    apiKey,
    baseUrl,
    model,
    // Key 借自通用的 OPENAI_API_KEY 且没人指定接口地址：默认地址只是猜测，Key 未必属于它
    baseIsGuess: Boolean(apiKey) && !ownKey && !explicitBase,
  }
}

function extractUserMessages(messages) {
  const out = []
  for (const msg of messages ?? []) {
    if (typeof msg?.content === 'string') {
      out.push({ role: msg.role || 'user', content: msg.content })
    } else if (Array.isArray(msg?.content)) {
      const hasImages = msg.content.some(part => part?.type === 'image' && typeof part.data === 'string')
      if (!hasImages) {
        const text = msg.content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('')
        out.push({ role: msg.role || 'user', content: text })
      } else {
        const parts = []
        for (const part of msg.content) {
          if (part?.type === 'text' && typeof part.text === 'string') {
            parts.push({ type: 'text', text: part.text })
          } else if (part?.type === 'image' && typeof part.data === 'string') {
            const mime = part.mediaType || part.mimeType || 'image/jpeg'
            parts.push({
              type: 'image_url',
              image_url: { url: `data:${mime};base64,${part.data}` },
            })
          }
        }
        out.push({ role: msg.role || 'user', content: parts })
      }
    }
  }
  return out
}

function parseSseData(line) {
  if (!line.startsWith('data:')) return null
  const payload = line.slice(5).trim()
  if (!payload || payload === '[DONE]') return { done: true }
  try {
    const parsed = JSON.parse(payload)
    if (parsed?.error) return { error: parsed.error?.message || String(parsed.error) }
    const choice = parsed?.choices?.[0]
    if (!choice) return null
    if (choice.finish_reason === 'error') return { error: '服务商中止了本次生成' }
    const delta = choice.delta?.content
    return {
      text: typeof delta === 'string' ? delta : '',
      truncated: choice.finish_reason === 'length',
      finished: Boolean(choice.finish_reason),
    }
  } catch {
    return null
  }
}

export function createStandaloneCtx({ apiKey = '', baseUrl = DEFAULT_BASE_URL, model = DEFAULT_MODEL, fetchImpl = fetch } = {}) {
  // 配置放进可变对象：桌面端可以在界面里改模型（setConfig），下一次调用立即生效。
  const cfg = {
    apiKey: String(apiKey ?? '').trim(),
    baseUrl: String(baseUrl ?? DEFAULT_BASE_URL).trim() || DEFAULT_BASE_URL,
    model: String(model ?? '').trim() || DEFAULT_MODEL,
  }

  const llm = {
    /** 热替换模型配置：只接受非空值，避免把界面误清空当成「要改」。 */
    setConfig(next = {}) {
      if (typeof next.apiKey === 'string') cfg.apiKey = next.apiKey.trim()
      if (typeof next.baseUrl === 'string' && next.baseUrl.trim()) cfg.baseUrl = next.baseUrl.trim()
      if (typeof next.model === 'string' && next.model.trim()) cfg.model = next.model.trim()
    },
    async listProviders() {
      return [{ id: 'openai-compatible', name: 'OpenAI Compatible' }]
    },
    /** 配了 Key 和地址就拉真实模型列表；失败或没配则回落到当前配置的模型名。 */
    async listModels(_provider) {
      const fallback = [{ id: cfg.model, name: cfg.model }]
      if (!cfg.apiKey || !cfg.baseUrl) return fallback
      try {
        const res = await fetchImpl(`${validateBaseUrl(cfg.baseUrl)}/models`, {
          headers: { authorization: `Bearer ${cfg.apiKey}` },
          signal: AbortSignal.timeout(30_000),
        })
        if (!res.ok) return fallback
        const data = await res.json()
        const items = Array.isArray(data?.data) ? data.data : []
        const models = items
          .map(m => ({ id: String(m?.id ?? '').trim(), name: String(m?.id ?? '').trim() }))
          .filter(m => m.id)
        return models.length ? models : fallback
      } catch {
        return fallback
      }
    },
    async prepareCall({ model: reqModel, maxTokens = 8000 } = {}, _signal, cb) {
      const cleanKey = cfg.apiKey
      if (!cleanKey) {
        throw Object.assign(new Error(`缺少模型 API Key：请在「AI 模型 → 自定义接入」里填写，或设置环境变量 ${ENV_STUDIO_KEY}（或 ${ENV_OPENAI_KEY}）。`), { status: 400 })
      }
      const normalizedBase = validateBaseUrl(cfg.baseUrl)
      const endpoint = normalizedBase.endsWith('/chat/completions') ? normalizedBase : `${normalizedBase}/chat/completions`
      const targetModel = String(reqModel ?? '').trim() || cfg.model
      const controls = {
        config: { model: targetModel, maxTokens },
        async *stream(req) {
          const messages = []
          if (req.system) messages.push({ role: 'system', content: String(req.system) })
          messages.push(...extractUserMessages(req.messages))

          const signal = req.signal ?? AbortSignal.timeout(TIMEOUT_MS)
          let res
          try {
            res = await fetchImpl(endpoint, {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${cleanKey}`,
              },
              body: JSON.stringify({
                model: targetModel,
                max_tokens: req.maxTokens ?? maxTokens,
                stream: true,
                messages,
              }),
              signal,
            })
          } catch (err) {
            if (err?.name === 'AbortError') throw err
            throw new Error(`连不上模型接口：${scrub(err?.message ?? err, cleanKey)}`)
          }

          if (!res.ok) {
            const raw = await res.text().catch(() => '')
            let detail = ''
            try {
              const parsed = JSON.parse(raw)
              detail = parsed?.error?.message || parsed?.message || raw
            } catch {
              detail = raw
            }
            const cleanDetail = scrub(detail, cleanKey)
            if (res.status === 401 || res.status === 403) {
              throw new Error(`模型鉴权失败（HTTP ${res.status}）${cleanDetail ? `：${cleanDetail}` : ''}`)
            }
            throw new Error(`模型接口报错（HTTP ${res.status}）${cleanDetail ? `：${cleanDetail}` : ''}`)
          }

          const contentType = (res.headers?.get?.('content-type') ?? '').toLowerCase()
          if (contentType.includes('application/json') || !res.body) {
            const data = await res.json()
            const content = data?.choices?.[0]?.message?.content
            if (typeof content === 'string' && content) {
              yield { type: 'text-delta', text: content }
            }
            yield { type: 'finish', reason: { kind: data?.choices?.[0]?.finish_reason === 'length' ? 'max-tokens' : 'stop' } }
            return
          }

          const decoder = new TextDecoder()
          let buffer = ''
          let finishKind = 'stop'
          let finished = false
          const failOnError = parsed => {
            if (parsed?.error) throw new Error(`模型接口中途报错：${scrub(parsed.error, cleanKey)}`)
          }
          for await (const chunk of res.body) {
            buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })
            const lines = buffer.split(/\r?\n/)
            buffer = lines.pop() ?? ''
            for (const line of lines) {
              const parsed = parseSseData(line.trim())
              if (!parsed) continue
              failOnError(parsed)
              if (parsed.done) {
                yield { type: 'finish', reason: { kind: finishKind } }
                return
              }
              if (parsed.truncated) finishKind = 'max-tokens'
              if (parsed.finished) finished = true
              if (parsed.text) yield { type: 'text-delta', text: parsed.text }
            }
          }
          buffer += decoder.decode()
          for (const line of buffer.split(/\r?\n/)) {
            const parsed = parseSseData(line.trim())
            failOnError(parsed)
            if (parsed?.done || parsed?.finished) finished = true
            if (parsed?.truncated) finishKind = 'max-tokens'
            if (parsed?.text) yield { type: 'text-delta', text: parsed.text }
          }
          // 连接正常关闭不代表说完了：既没有 [DONE] 也没有 finish_reason 就是半截
          if (!finished) throw new Error('模型输出中途断开，内容不完整，请重试。')
          yield { type: 'finish', reason: { kind: finishKind } }
        },
      }
      return typeof cb === 'function' ? cb(controls) : controls
    },
  }

  const agentDefaultModel = {
    currentSelection: () => ({ provider: 'openai-compatible', model: cfg.model }),
  }

  return {
    get(name) {
      if (name === 'llm') return llm
      if (name === 'agentDefaultModel') return agentDefaultModel
      return null
    },
  }
}

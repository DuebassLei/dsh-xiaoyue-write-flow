// 上游模型报错翻译成白话：服务端 callModel、Chrome 扩展与前端展示共用。零 node: / DOM 依赖。
// 认得的错误（风控、额度、限流、鉴权、上下文超长、繁忙超时）给白话 + 下一步动作；
// 认不得的去掉 JSON 壳只留精简 message；我们自己的中文报错原样保留。

const MAX_DETAIL = 160
const CJK = /[一-鿿]/

const CATEGORIES = [
  {
    re: /new_sensitive|content[_ ]?filter|content_policy_violation|PROHIBITED_CONTENT|\bSAFETY\b|sensitive|blockReason|\b1027\b/i,
    text: code => `上游模型内容风控拦截${code ? `（${code}）` : ''}，建议点击重试、微调措辞或切换其他模型`,
  },
  {
    re: /\b401\b|authentication_error|invalid_api_key|invalid x-api-key|incorrect api key|unauthori[sz]ed|\b1004\b/i,
    text: () => '模型接口密钥无效或已过期，请在「模型」设置中核对 API Key',
  },
  {
    re: /insufficient_quota|\bquota\b|billing|credit balance|arrearage|insufficient balance|\b1008\b/i,
    text: () => '当前模型额度不足或余额已耗尽，请检查账户余额或切换其他模型',
  },
  {
    re: /\b429\b|rate[_ ]?limit|too[_ ]many[_ ]requests|RESOURCE_EXHAUSTED|\b1002\b/i,
    text: () => '上游模型触发频率限流，请稍候几秒后重试',
  },
  {
    re: /context_length_exceeded|maximum context length|too many tokens|prompt is too long/i,
    text: () => '输入素材过长，超出当前模型上下文上限，请精简素材或切换长上下文模型',
  },
  {
    re: /overloaded|\b50[234]\b|service unavailable|bad gateway|gateway timeout|timeout|timed out|ETIMEDOUT|ECONNRESET|fetch failed/i,
    text: () => '上游模型服务暂时繁忙或网络超时，请点击重试',
  },
]

// 从第一个 { 起取出能解析的 JSON：容忍前缀（HTTP 400: / 中文说明）和尾随杂字
function splitJson(text) {
  const start = text.indexOf('{')
  if (start === -1) return null
  const end = text.lastIndexOf('}')
  for (const candidate of [text.slice(start), end > start ? text.slice(start, end + 1) : '']) {
    if (!candidate) continue
    try {
      const value = JSON.parse(candidate)
      if (value && typeof value === 'object') return { prefix: text.slice(0, start).trim(), value }
    } catch {
      // 不是完整 JSON：当普通文本处理
    }
  }
  return null
}

function innerMessage(value) {
  const err = value?.error
  const candidates = [
    typeof err === 'string' ? err : err?.message,
    value?.message,
    value?.base_resp?.status_msg,
    value?.status_msg,
  ]
  const hit = candidates.find(v => typeof v === 'string' && v.trim())
  return hit ? hit.trim() : ''
}

// 风控码只认括号里的数字或 MiniMax 的 status_code，避免把 HTTP 400 当成错误码
function errorCode(text) {
  return /\((\d{3,6})\)/.exec(text)?.[1] || /"status_code"\s*:\s*(\d{3,6})/.exec(text)?.[1] || ''
}

const clip = text => (text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL)}…` : text)

/** 把上游报错（字符串或 Error）翻译成给用户看的一句话。 */
export function formatModelErrorMessage(raw) {
  const text = String((raw && typeof raw === 'object' ? raw.message : raw) ?? '').trim()
  if (!text) return ''
  const json = splitJson(text)
  // JSON 前面的中文说明（如「第 2 页设计失败：」）保留，HTTP 400: 这类英文前缀去掉
  const lead = json?.prefix && CJK.test(json.prefix) ? json.prefix : ''
  const category = CATEGORIES.find(c => c.re.test(text))
  if (category) return `${lead}${category.text(errorCode(text))}`
  if (!json) return text
  const detail = innerMessage(json.value)
  return `${lead}${detail ? clip(detail) : '模型调用失败'}`
}

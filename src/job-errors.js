export function minimaxTimeoutHint(err, provider, action, stage = null) {
  if (provider !== 'minimax') return null
  const inGeneration = stage === null || stage === 'generating'
  if (err.code === 'MINIMAX_TIMEOUT') return { message: err.message, terminal: true }
  if (inGeneration && err.name === 'TimeoutError') return { message: `MiniMax ${action}已等待 600 秒并断开，服务端仍可能完成并计费；请避免立即重复提交。`, terminal: true }
  return null
}

export function inlineError(err, action, provider = null) {
  const timeout = minimaxTimeoutHint(err, provider, action)
  if (timeout) return timeout.message
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return `${action}超时，请重试。`
  return err.message || `${action}失败，请重试。`
}

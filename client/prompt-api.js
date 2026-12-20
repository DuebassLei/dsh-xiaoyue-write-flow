import { postJson, request } from './state.js'

export function promptApi(action = '', body) {
  if (action === 'state') return request('studio/state')
  const path = `studio/prompts${action ? `/${action}` : ''}`
  if (action === 'detail') return request(`${path}?${new URLSearchParams({ id: body.id })}`)
  return body === undefined ? request(path) : postJson(path, body)
}

const placeholder = /\{\{\s*([^{}\r\n]+?)\s*\}\}/gu

export function variableNames(content) {
  return [...new Set(Array.from(String(content).matchAll(placeholder), match => match[1].trim()).filter(Boolean))]
}

export function resolvePrompt(content, values) {
  return String(content).replace(placeholder, (_, key) => Object.hasOwn(values, key.trim()) ? values[key.trim()] ?? '' : '')
}

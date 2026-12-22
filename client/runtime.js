// 客户端运行时适配层：保持 DSH 相对路径 `dsh-xiaoyue-write-flow/` 与原生 fetch 行为。
import { wechatImageProxyPath } from '../src/wechat-image-url.js'

const DEFAULT_API_BASE = 'dsh-xiaoyue-write-flow/'
let apiBase = DEFAULT_API_BASE
let apiTransport = null
let hostKind = 'dsh'
let hostBridge = null

export function setApiBase(prefix) {
  const clean = String(prefix ?? '').trim()
  apiBase = clean ? (clean.endsWith('/') ? clean : `${clean}/`) : DEFAULT_API_BASE
}

export function getApiBase() {
  return apiBase
}

export function apiUrl(path) {
  const raw = String(path ?? '')
  if (!raw) return apiBase
  if (/^(?:https?:|data:|blob:)/i.test(raw)) return raw
  const normalized = raw.replace(/^\/?dsh-xiaoyue-write-flow\//, '').replace(/^\/+/, '')
  return apiBase + normalized
}

export function wechatImageFetchUrl(src) {
  return apiUrl(wechatImageProxyPath(src) ?? src)
}

export function normalizeApiUrl(url) {
  const raw = String(url ?? '')
  if (!raw || apiBase === DEFAULT_API_BASE) return raw
  if (raw.startsWith(apiBase)) return DEFAULT_API_BASE + raw.slice(apiBase.length)
  return raw
}

export function resolveHtmlAssetUrls(html) {
  if (typeof html !== 'string' || !html || apiBase === DEFAULT_API_BASE) return html
  if (!html.includes('dsh-xiaoyue-write-flow/')) return html
  return html.replace(/(src|href)=(['"])\/?dsh-xiaoyue-write-flow\//g, `$1=$2${apiBase}`)
}

export function normalizeHtmlAssetUrls(html) {
  if (typeof html !== 'string' || !html || apiBase === DEFAULT_API_BASE) return html
  if (!html.includes(apiBase)) return html
  const escaped = apiBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return html.replace(new RegExp(`(src|href)=(['"])${escaped}`, 'g'), `$1=$2${DEFAULT_API_BASE}`)
}

export function setApiTransport(fn) {
  apiTransport = typeof fn === 'function' ? fn : null
}

export function getApiTransport() {
  return apiTransport
}

/** 宿主桥接层（可选）：需要额外域名授权、外部浏览器打开或自带下载的宿主可注入。 */
export function setHostKind(kind) {
  hostKind = kind === 'antigravity' || kind === 'chrome' ? kind : 'dsh'
}

export function getHostKind() {
  return hostKind
}

export function setHostBridge(bridge) {
  hostBridge = bridge && typeof bridge === 'object' ? bridge : null
}

export function getHostBridge() {
  return hostBridge
}

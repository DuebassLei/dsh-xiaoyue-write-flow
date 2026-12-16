import * as cloudinary from './cloudinary.js'
import * as r2 from './r2.js'

/**
 * 按设置选出当前图床：imageHost === 'r2' 用 R2，否则用 Cloudinary；未配置完整返回 null。
 * @returns {{ kind: 'cloudinary'|'r2', config: object } | null}
 */
export function imageHost(settings) {
  if (settings?.imageHost === 'r2') return r2.r2Ready(settings.r2) ? { kind: 'r2', config: settings.r2 } : null
  const c = settings?.cloudinary
  return c?.cloudName && c.apiKey && c.apiSecret ? { kind: 'cloudinary', config: c } : null
}

// host 为 null 时落到 Cloudinary 模块，沿用它“请先配置”的报错。
const mod = host => (host?.kind === 'r2' ? r2 : cloudinary)

export const uploadInlineImage = (image, host, ids, fetchImpl) => mod(host).uploadInlineImage(image, host?.config, ids, fetchImpl)
// scope.articleId 决定 R2 目录；Cloudinary 忽略它
export const uploadLocalImage = (image, host, fetchImpl, scope) => mod(host).uploadLocalImage(image, host?.config, fetchImpl, scope)
export const transferFeishuImages = (urls, host, progress, fetchImpl, scope) => mod(host).transferFeishuImages(urls, host?.config, progress, fetchImpl, scope)

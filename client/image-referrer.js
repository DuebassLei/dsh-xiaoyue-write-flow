import { isWechatImageUrl } from '../src/wechat-image-url.js'

/** Referer policy for a normal preview <img>; only WeChat CDN URLs need stripping. */
export function wechatReferrerPolicy(src) {
  return isWechatImageUrl(src) ? 'no-referrer' : undefined
}

/** Only WeChat CDN images need their Referer stripped; leave third-party referrer policies alone. */
export function protectWechatImages(root) {
  if (!root?.querySelectorAll) return
  for (const img of root.querySelectorAll('img')) {
    if (isWechatImageUrl(img.getAttribute?.('src') || '')) img.referrerPolicy = 'no-referrer'
  }
}

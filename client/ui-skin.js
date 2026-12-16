import { DEFAULT_UI_PALETTE, DEFAULT_UI_SKIN, normalizeUiPalette, normalizeUiSkin } from '../src/ui-skin-shared.js'

const CACHE_KEY = 'ws-ui-skin'
const PALETTE_KEY = 'ws-ui-palette'

export function readCachedUiPalette(storage) {
  try {
    return normalizeUiPalette((storage ?? globalThis.localStorage)?.getItem(PALETTE_KEY))
  } catch {
    return DEFAULT_UI_PALETTE
  }
}

export function writeCachedUiPalette(palette, storage) {
  try {
    (storage ?? globalThis.localStorage)?.setItem(PALETTE_KEY, normalizeUiPalette(palette))
  } catch {
    // Settings on the host remain authoritative when storage is unavailable.
  }
}

export function readCachedUiSkin(storage) {
  try {
    return normalizeUiSkin((storage ?? globalThis.localStorage)?.getItem(CACHE_KEY))
  } catch {
    return DEFAULT_UI_SKIN
  }
}

export function writeCachedUiSkin(skin, storage) {
  try {
    (storage ?? globalThis.localStorage)?.setItem(CACHE_KEY, normalizeUiSkin(skin))
  } catch {
    // The host's saved preference is available even when this cache is blocked.
  }
}

export function formatColophon(name) {
  const trimmed = typeof name === 'string' ? name.trim() : ''
  return trimmed ? `${trimmed} · 编辑部` : ''
}

/** 备稿、稿面和图库共用本地日期，稿面另加时段和时间。 */
export function formatMastheadDate(now = Date.now()) {
  const d = new Date(now)
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 · 星期${'日一二三四五六'[d.getDay()]}`
}

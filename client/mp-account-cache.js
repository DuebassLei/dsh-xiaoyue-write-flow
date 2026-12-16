// 记住上次选择的公众号账号：只存账号 id，凭证本身仍然只在服务端 settings.json 里。
const CACHE_KEY = 'ws-mp-account'

export function readCachedMpAccountId(storage) {
  try {
    const raw = (storage ?? globalThis.localStorage)?.getItem(CACHE_KEY)
    return typeof raw === 'string' ? raw : ''
  } catch {
    return ''
  }
}

export function writeCachedMpAccountId(id, storage) {
  try {
    const value = typeof id === 'string' ? id : ''
    if (value) (storage ?? globalThis.localStorage)?.setItem(CACHE_KEY, value)
    else (storage ?? globalThis.localStorage)?.removeItem(CACHE_KEY)
  } catch {
    // 本地缓存不可用时，仍按默认账号发布。
  }
}

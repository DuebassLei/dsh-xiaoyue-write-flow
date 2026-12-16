// 公众号多账号的纯视图模型：就绪判断、发布时的账号选择、设置页草稿的增删改与补丁构造。
// 不依赖 React 或浏览器 DOM，供单测直接验证。

export const MP_ACCOUNT_LIMIT = 20

const clean = value => (typeof value === 'string' ? value.trim() : '')

/** 账号是否已配齐 AppID 与 AppSecret，可以直接推送。 */
export function isMpAccountReady(account) {
  return Boolean(clean(account?.appId) && account?.appSecretSet)
}

export function readyMpAccounts(accounts = []) {
  return (Array.isArray(accounts) ? accounts : []).filter(isMpAccountReady)
}

/** 账号显示名：名称 → 草稿作者 → AppID 尾号 → 未命名公众号。 */
export function mpAccountLabel(account) {
  const name = clean(account?.name)
  if (name) return name
  const author = clean(account?.author)
  if (author) return author
  const appId = clean(account?.appId)
  if (appId) return `AppID …${appId.slice(-6)}`
  return '未命名公众号'
}

export function mpAccountCaption(account) {
  const appId = clean(account?.appId)
  if (!appId) return '尚未填写 AppID'
  return account?.appSecretSet ? `AppID · ${appId}` : `AppID · ${appId}（缺少 AppSecret）`
}

/**
 * 决定发布时用哪个账号：优先沿用上次选择，其次默认账号，再退回第一个可用账号。
 * @param {Array} accounts - 公开账号列表（含 appSecretSet）。
 * @param {{ preferredId?: string, defaultId?: string }} options
 */
export function pickMpAccountId(accounts = [], { preferredId = '', defaultId = '' } = {}) {
  const list = Array.isArray(accounts) ? accounts : []
  if (!list.length) return ''
  // 用户显式选过的账号优先（即使还没配齐凭证，也要让选择生效并提示去补）
  const preferred = clean(preferredId)
  if (preferred && list.some(account => account.id === preferred)) return preferred
  const ready = readyMpAccounts(list)
  const pool = ready.length ? ready : list
  const fallback = clean(defaultId)
  if (fallback && pool.some(account => account.id === fallback)) return fallback
  return pool[0].id
}

export function findMpAccountById(accounts = [], id = '') {
  const key = clean(id)
  if (!key) return null
  return (Array.isArray(accounts) ? accounts : []).find(account => account.id === key) ?? null
}

/**
 * 默认账号（服务端 mpDefaultId）不可用时，发布选择器仍要给出可用账号。
 * 返回 { id, account, accounts }，accounts 是给选择器渲染的列表。
 */
export function resolveMpPicker(accounts = [], { preferredId = '', defaultId = '' } = {}) {
  const list = Array.isArray(accounts) ? accounts : []
  const id = pickMpAccountId(list, { preferredId, defaultId })
  return { id, account: findMpAccountById(list, id), accounts: list }
}

let mpIdSeq = 0

/** 新增账号的临时 ID：优先用 crypto.randomUUID，老环境退回时间戳计数。 */
export function newMpAccountId() {
  const cryptoApi = globalThis.crypto
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return `mp-${cryptoApi.randomUUID()}`
  mpIdSeq += 1
  return `mp-${Date.now().toString(36)}-${mpIdSeq}`
}

/** 从已保存的公开设置复制出一份可编辑草稿（AppSecret 永远以空串开始，留空表示不修改）。 */
export function mpAccountsDraft(settings) {
  const list = Array.isArray(settings?.mpAccounts) ? settings.mpAccounts : []
  return list.map(account => ({
    id: account.id,
    name: account.name ?? '',
    author: account.author ?? '',
    appId: account.appId ?? '',
    headImg: account.headImg ?? '',
    appSecretSet: Boolean(account.appSecretSet),
    appSecret: '',
  }))
}

export function createMpAccountDraft({ author = '' } = {}) {
  return {
    id: newMpAccountId(),
    name: '',
    author,
    appId: '',
    headImg: '',
    appSecretSet: false,
    appSecret: '',
  }
}

const sameAccountFields = (saved, draft) => (
  clean(saved?.name) === clean(draft?.name)
  && clean(saved?.author) === clean(draft?.author)
  && clean(saved?.appId) === clean(draft?.appId)
  && clean(saved?.headImg) === clean(draft?.headImg)
)

/** 设置页「公众号凭证」是否有未保存的改动。 */
export function isMpAccountsDirty(settings, draftAccounts, draftDefaultId) {
  if (!Array.isArray(draftAccounts)) return false
  const savedAccounts = Array.isArray(settings?.mpAccounts) ? settings.mpAccounts : []
  if (draftAccounts.length !== savedAccounts.length) return true
  const savedById = new Map(savedAccounts.map(account => [account.id, account]))
  for (const draft of draftAccounts) {
    const saved = savedById.get(draft.id)
    if (!saved) return true
    if (!sameAccountFields(saved, draft)) return true
    if (clean(draft.appSecret)) return true
  }
  const savedDefault = clean(settings?.mpDefaultId)
  if (draftDefaultId !== null && draftDefaultId !== undefined && clean(draftDefaultId) !== savedDefault) return true
  return false
}

/**
 * 构造发给后端的账号补丁。AppSecret 只在填了新值时提交（留空表示沿用已保存值）。
 * @param {Array} draftAccounts
 * @param {string} draftDefaultId
 */
export function buildMpAccountsPatch(draftAccounts, draftDefaultId = '') {
  const list = (Array.isArray(draftAccounts) ? draftAccounts : []).map(account => {
    const secret = clean(account.appSecret)
    return {
      id: account.id,
      name: clean(account.name),
      author: clean(account.author),
      appId: clean(account.appId),
      headImg: clean(account.headImg),
      ...(secret ? { appSecret: secret } : {}),
    }
  })
  return { mpAccounts: list, mpDefaultId: clean(draftDefaultId) }
}

/** 校验草稿：返回中文错误文案，空串表示通过。 */
export function validateMpAccounts(draftAccounts = [], draftDefaultId = '') {
  const list = Array.isArray(draftAccounts) ? draftAccounts : []
  if (list.length > MP_ACCOUNT_LIMIT) return `公众号账号最多配置 ${MP_ACCOUNT_LIMIT} 个。`
  const appIds = new Map()
  for (const account of list) {
    const secret = clean(account.appSecret)
    if (secret && !/^[a-f0-9]{32}$/i.test(secret)) return 'AppSecret 是 32 位十六进制字符串，请复制完整的一串。'
    const appId = clean(account.appId)
    if (!appId) continue
    if (appIds.has(appId)) return '两个公众号账号使用了同一个 AppID，请检查后再保存。'
    appIds.set(appId, account.id)
  }
  if (draftDefaultId && !list.some(account => account.id === draftDefaultId)) return '默认公众号账号已不存在，请重新选择。'
  return ''
}

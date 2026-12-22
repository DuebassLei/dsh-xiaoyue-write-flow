// 工作区公共多品牌档案、白名单快照与固定元素校验。
import { JsonStore } from './store.js'

const BRANDS_EMPTY = { v: 1, defaultBrandId: null, profiles: [] }
const SNAPSHOT_ALLOWLIST = [
  'id', 'rev', 'name', 'avatarHash', 'logoHash', 'qrHash',
  'primaryColor', 'accentColor', 'colorMode', 'signature', 'cta',
  'assets', 'elements', 'updatedAt',
]

function bad(message, status = 400) {
  return Object.assign(new Error(message), { status })
}

export function brandSnapshot(profile) {
  if (profile == null) return null
  if (typeof profile !== 'object') return null
  const out = {}
  for (const key of SNAPSHOT_ALLOWLIST) {
    if (profile[key] !== undefined) out[key] = structuredClone(profile[key])
  }
  return out
}

export function defaultBrandDraftFromSettings(settings = {}) {
  const legacy = settings?.brand && typeof settings.brand === 'object' ? settings.brand : {}
  const author = String(settings?.author || legacy.name || '').trim()
  const slogan = String(legacy.slogan || legacy.tagline || '').trim()
  return {
    name: author || '默认品牌',
    signature: author,
    cta: slogan,
    colorMode: 'follow-template',
    primaryColor: '',
    accentColor: '',
    avatarHash: null,
    logoHash: null,
    qrHash: null,
    elements: [],
  }
}

export function applies(scope, id, ids = []) {
  if (!Array.isArray(ids) || !ids.includes(id)) return false
  if (Array.isArray(scope)) return scope.includes(id)
  return scope === 'all'
    || (scope === 'first' && ids[0] === id)
    || (scope === 'last' && ids.at(-1) === id)
}

// 品牌二维码固定版位（画板 1080×1440 坐标）：码图 200px 见方，四周 24px 白色静区
// （常见公众号码 29~37 模块时约合 4 模块以上），整块钉在右下角、距边 48px，与画板底部内边距对齐
export const QRCODE_SLOT = { side: 200, quiet: 24, inset: 48 }
export const QRCODE_RESERVE_PX = QRCODE_SLOT.side + QRCODE_SLOT.quiet * 2 + 12

export function qrcodeSlotStyles() {
  const { side, quiet, inset } = QRCODE_SLOT
  const box = side + quiet * 2
  return {
    figure: `position:absolute;right:${inset}px;bottom:${inset}px;width:${box}px;height:${box}px;padding:${quiet}px;margin:0;background:#fff;border-radius:12px;box-sizing:border-box;z-index:5`,
    img: `display:block;width:${side}px;height:${side}px;object-fit:contain`,
  }
}

export function resolveBrandElementsForPage(brand, pageId, pageIds = []) {
  if (!brand || !Array.isArray(brand.elements)) return []
  return brand.elements.filter(el => applies(el?.scope ?? 'last', pageId, pageIds))
}

const HASH_RE = /^[a-f0-9]{64}$/
const ELEMENT_SCOPES = new Set(['all', 'first', 'last'])

// 保存前校验：固定元素渲染时按摘要取素材，非法摘要会让用到它的每一页都渲染失败
function assertValidBrandInput(input) {
  for (const key of ['avatarHash', 'logoHash', 'qrHash']) {
    const v = input[key]
    if (v != null && !(typeof v === 'string' && HASH_RE.test(v))) throw bad(`品牌素材摘要无效：${key}`, 400)
  }
  if (input.elements === undefined) return
  if (!Array.isArray(input.elements)) throw bad('固定元素必须是列表', 400)
  for (const el of input.elements) {
    if (!el || typeof el !== 'object') throw bad('固定元素格式无效', 400)
    if (typeof el.hash !== 'string' || !HASH_RE.test(el.hash)) throw bad(`固定元素「${el.label || el.id || el.kind || '未命名'}」的素材摘要无效`, 400)
    const scope = el.scope ?? 'last'
    const scopeOk = Array.isArray(scope) ? scope.every(id => typeof id === 'string' && id) : ELEMENT_SCOPES.has(scope)
    if (!scopeOk) throw bad(`固定元素「${el.label || el.id || el.kind || '未命名'}」的出现范围无效`, 400)
  }
}

export class BrandStore {
  constructor(root) {
    this.root = root
    this.store = new JsonStore(root, { file: 'newspic/brands.json', empty: BRANDS_EMPTY })
  }

  reset() {
    this.store.reset()
  }

  async list() {
    const state = await this.store.read()
    return {
      defaultBrandId: state.defaultBrandId ?? null,
      profiles: Array.isArray(state.profiles) ? state.profiles : [],
    }
  }

  async get(brandId) {
    const { profiles } = await this.list()
    return profiles.find(p => p.id === brandId) ?? null
  }

  async saveProfile(input = {}, { now = new Date().toISOString() } = {}) {
    const name = String(input.name ?? '').trim()
    if (!name) throw bad('品牌名称不能为空', 400)
    assertValidBrandInput(input)
    return this.store.update(state => {
      state.v = 1
      state.profiles ||= []
      if (input.id) {
        const idx = state.profiles.findIndex(p => p.id === input.id)
        if (idx === -1) throw bad(`品牌档案不存在：${input.id}`, 404)
        const prev = state.profiles[idx]
        if (input.expectedRev !== undefined && prev.rev !== input.expectedRev) {
          throw bad('品牌档案已被更新，请刷新后重试', 409)
        }
        const next = {
          ...prev,
          ...brandSnapshot(input),
          id: prev.id,
          rev: prev.rev + 1,
          name,
          updatedAt: now,
        }
        state.profiles[idx] = next
        if (input.setDefault) state.defaultBrandId = next.id
        return next
      }
      const created = {
        ...brandSnapshot(input),
        id: `brand_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        rev: 1,
        name,
        colorMode: input.colorMode || 'follow-template',
        elements: Array.isArray(input.elements) ? structuredClone(input.elements) : [],
        createdAt: now,
        updatedAt: now,
      }
      state.profiles.push(created)
      if (!state.defaultBrandId || input.setDefault) state.defaultBrandId = created.id
      return created
    })
  }

  async deleteProfile(brandId) {
    return this.store.update(state => {
      state.profiles = (state.profiles ?? []).filter(p => p.id !== brandId)
      if (state.defaultBrandId === brandId) {
        state.defaultBrandId = state.profiles[0]?.id ?? null
      }
      return { ok: true, id: brandId }
    })
  }
}

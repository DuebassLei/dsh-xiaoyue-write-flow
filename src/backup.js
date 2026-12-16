// Workspace .zip backup & restore over the disk vfs from backup-disk.js.
// No node: imports: this module is shared with the browser-side client.
import { createZip } from './zip.js'
import { readZipEntries } from './zip-reader.js'

const FORMAT = 'dsh-xiaoyue-write-flow-backup'
const SCHEMA_VERSION = 1
const MANIFEST = 'backup-manifest.json'
const WS = '/workspace'
const STAGING = '.restore-staging'
const SETTINGS = '/workspace/settings.json'
const MB = 1024 * 1024
// Shared by export (pre-check) and restore (zip-reader caps): anything we can export, we can restore.
// Per file > image library max (24 MB, src/image-library.js) with margin; entries > 2000 library assets + thumbnails + drafts;
// total stays under the 4 GiB offsets of src/zip.js (no zip64) and fits one in-memory archive.
export const BACKUP_LIMITS = Object.freeze({ maxEntries: 20000, maxFileBytes: 64 * MB, maxTotalBytes: 2048 * MB })

// Real on-disk shape is grouped (zhuque.key, image.<id>.key; see src/settings.js groupedSettings); flat names are legacy.
const SECRET_LABELS = {
  'zhuque.key': '朱雀 Key',
  zhuqueKey: '朱雀 Key', arkKey: '火山方舟 Key', bailianKey: '百炼 Key', minimaxKey: 'MiniMax Key',
  geminiKey: 'Gemini Key', openaiKey: 'OpenAI Key', compatKey: '兼容生图 Key',
  'cloudinary.apiSecret': 'Cloudinary Secret', 'mp.appSecret': '公众号 AppSecret', 'r2.secretAccessKey': 'R2 Secret Access Key',
}
// Sidecars of atomic JSON writes (src/fs-json.js) and locks may hold old full settings: never export or restore them.
export const isSidecar = path => /(\.bak|\.tmp|\.lock)$|\.corrupt-/.test(path.slice(path.lastIndexOf('/') + 1))
// Per-machine state that must neither travel nor be wiped by a restore: job leases, restore scratch dirs,
// Host-local scratch files (.jobs, restore temp, cloud sync state) never travel in a backup.
export const isHostLocal = rel => /^\.(?:jobs|restore-[^/]*|sync-[^/]*|DS_Store)(?:\/|$)/.test(rel) || rel.endsWith('/.DS_Store')
// Whole files that are secrets (DSH ChatGPT subscription OAuth tokens): exported only with secrets.
export const SECRET_FILES = { 'chatgpt-sub-auth.json': 'ChatGPT 订阅登录' }
const isObj = v => v && typeof v === 'object' && !Array.isArray(v)
// 路径遍历要同时穿过对象和数组（mpAccounts[i].appSecret 这类按账号存的密钥）。
const isContainer = v => Boolean(v) && typeof v === 'object'
const isIndexSegment = k => typeof k === 'string' && /^\d+$/.test(k)
const bad = message => Object.assign(new Error(message), { status: 400 })
const enc = new TextEncoder()
const dec = new TextDecoder()

// Secret paths present in `obj` (fixed list + image.*.key).
export function secretPaths(obj) {
  const paths = Object.keys(SECRET_LABELS).map(p => p.split('.'))
  if (isObj(obj?.image)) for (const k of Object.keys(obj.image)) paths.push(['image', k, 'key'])
  if (Array.isArray(obj?.mpAccounts)) {
    obj.mpAccounts.forEach((_, index) => paths.push(['mpAccounts', String(index), 'appSecret']))
  }
  return paths
}
const getAt = (obj, path) => path.reduce((o, k) => (isContainer(o) ? o[k] : undefined), obj)
function deleteAt(obj, path) {
  const parent = getAt(obj, path.slice(0, -1))
  if (!isContainer(parent)) return
  const leaf = path.at(-1)
  if (isIndexSegment(leaf) && Array.isArray(parent)) return // 不删账号本身，只删账号里的密钥字段
  delete parent[leaf]
}
function setAt(obj, path, value) {
  let o = obj
  for (const k of path.slice(0, -1)) {
    if (isContainer(o[k])) { o = o[k]; continue }
    o[k] = isIndexSegment(k) ? [] : {}
    o = o[k]
  }
  o[path.at(-1)] = value
}
// A kept local secret must keep travelling to the local endpoint, never to one taken from the backup.
// R2: the secret signs for its own account + key id, so those travel with it.
export const ENDPOINT_OF = {
  'zhuque.key': [['zhuque', 'endpoint']], zhuqueKey: [['zhuqueEndpoint']], geminiKey: [['geminiBaseUrl']],
  openaiKey: [['openaiBaseUrl']], compatKey: [['compatBaseUrl']], 'r2.secretAccessKey': [['r2', 'accountId'], ['r2', 'accessKeyId']],
}
// mpAccounts.<i>.appSecret 的「端点」是同一账号的 AppID：换机同步时用它确认下标仍指向同一个号。
const endpointsOf = path => {
  const fixed = ENDPOINT_OF[path.join('.')]
  if (fixed) return fixed
  if (path[0] === 'image' && path.length === 3) return [['image', path[1], 'baseUrl']]
  if (path[0] === 'mpAccounts' && path.length === 3) return [['mpAccounts', path[1], 'appId']]
  return []
}
const labelOf = path => (path[0] === 'mpAccounts' ? '公众号 AppSecret' : (SECRET_LABELS[path.join('.')] ?? `生图 Key（${path[1]}）`))

export function stripSecrets(settings) {
  const out = structuredClone(settings)
  for (const p of secretPaths(out)) deleteAt(out, p)
  return out
}
// 公众号账号按 AppID 对齐：备份里的下标可能和本机不同，密钥只能写回同一个号。
function sameMpAccount(out, local, path) {
  const index = Number(path[1])
  const incomingAccount = Array.isArray(out.mpAccounts) ? out.mpAccounts[index] : undefined
  const localAccount = Array.isArray(local.mpAccounts) ? local.mpAccounts[index] : undefined
  const incomingAppId = typeof incomingAccount?.appId === 'string' ? incomingAccount.appId : ''
  const localAppId = typeof localAccount?.appId === 'string' ? localAccount.appId : ''
  if (!incomingAccount || !localAccount) return false
  return Boolean(incomingAppId && localAppId && incomingAppId === localAppId)
}
// Backup settings with every secret replaced by the local value (or removed if local has none).
export function keepLocalSecrets(incoming, local) {
  const out = stripSecrets(incoming)
  for (const p of secretPaths(local)) {
    const v = getAt(local, p)
    if (v === undefined) continue
    if (p[0] === 'mpAccounts' && !sameMpAccount(out, local, p)) continue
    setAt(out, p, v)
    for (const ep of endpointsOf(p)) {
      const localEp = getAt(local, ep)
      if (localEp === undefined) deleteAt(out, ep)
      else setAt(out, ep, localEp)
    }
  }
  return out
}
const parseJson = bytes => { try { return JSON.parse(dec.decode(bytes)) } catch { return undefined } }
const stamp = d => {
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`
}

const fmtMb = n => `${Math.round(n / MB)} MB`
const tooBig = msg => bad(`${msg}，无法生成可恢复的备份。请先清理图库或旧稿件后再导出。`)

export async function exportWorkspaceBackup({ vfs, includeSecrets = false, version, host = 'dsh', limits = BACKUP_LIMITS }) {
  const files = (await vfs.listFiles(WS)).filter(p => !isHostLocal(p.slice(WS.length + 1)) && !isSidecar(p))
    .filter(p => includeSecrets || !SECRET_FILES[p.slice(WS.length + 1)])
  if (files.length + 1 > limits.maxEntries) throw tooBig(`工作区文件数（${files.length}）超过备份上限 ${limits.maxEntries - 1} 个`)
  const entries = []
  let total = 0
  for (const path of files) {
    let data = Uint8Array.from(await vfs.readFile(path))
    if (data.length > limits.maxFileBytes) throw tooBig(`文件 ${path.slice(WS.length + 1)} 超过单文件上限 ${fmtMb(limits.maxFileBytes)}`)
    total += data.length
    if (total > limits.maxTotalBytes) throw tooBig(`工作区总大小超过备份上限 ${fmtMb(limits.maxTotalBytes)}`)
    if (path === SETTINGS && !includeSecrets) {
      const s = parseJson(data)
      if (!isObj(s)) continue // unparseable: cannot be sanitized, drop rather than export raw
      data = enc.encode(JSON.stringify(stripSecrets(s)))
    }
    entries.push({ name: `workspace/${path.slice(WS.length + 1)}`, data })
  }
  if (total + 4096 > limits.maxTotalBytes) throw tooBig(`工作区总大小超过备份上限 ${fmtMb(limits.maxTotalBytes)}`)
  const manifest = {
    format: FORMAT, schemaVersion: SCHEMA_VERSION, appVersion: version ?? '', host,
    exportedAt: new Date().toISOString(), includesSecrets: Boolean(includeSecrets), fileCount: entries.length,
  }
  const bytes = createZip([
    { name: MANIFEST, data: enc.encode(JSON.stringify(manifest)) },
    ...entries,
  ])
  return { bytes, filename: `dsh-xiaoyue-write-flow-backup-${stamp(new Date())}.zip`, fileCount: entries.length, includesSecrets: manifest.includesSecrets }
}

// Validate the whole archive without touching any state.
async function readBackup(zipBytes, limits = BACKUP_LIMITS) {
  const { maxEntries, maxFileBytes, maxTotalBytes } = limits
  const entries = await readZipEntries(zipBytes, { maxEntries, maxFileBytes, maxTotalBytes })
  const manifestBytes = entries.get(MANIFEST)
  const manifest = manifestBytes && parseJson(manifestBytes)
  if (!isObj(manifest)) throw bad('备份清单（manifest）缺失或损坏，不是有效的备份文件。')
  if (manifest.format !== FORMAT) throw bad('备份清单（manifest）格式不匹配。')
  if (manifest.schemaVersion !== SCHEMA_VERSION) throw bad(`不支持的备份版本：${manifest.schemaVersion}。`)
  const files = new Map()
  for (const [name, data] of entries) {
    if (name === MANIFEST || isSidecar(name)) continue
    const rel = name.startsWith('workspace/') ? name.slice(10) : ''
    if (!rel || rel.split('/').some(s => !s || s === '.' || s === STAGING)) throw bad(`备份内含不允许的路径：${name}`)
    if (isHostLocal(rel)) continue
    files.set(rel, data)
  }
  const host = manifest.host === 'dsh' ? 'dsh' : ''
  return { manifest, host, files }
}

export async function inspectWorkspaceBackup(zipBytes, { limits } = {}) {
  const { manifest, host, files } = await readBackup(zipBytes, limits)
  const includesSecrets = manifest.includesSecrets === true
  const secretLabels = []
  if (includesSecrets) {
    const s = parseJson(files.get('settings.json') ?? new Uint8Array())
    if (isObj(s)) for (const p of secretPaths(s)) if (getAt(s, p)) secretLabels.push(labelOf(p))
    for (const [file, label] of Object.entries(SECRET_FILES)) if (files.has(file)) secretLabels.push(label)
  }
  return {
    version: String(manifest.appVersion ?? ''), exportedAt: String(manifest.exportedAt ?? ''), host,
    includesSecrets, fileCount: files.size, secretLabels,
  }
}

/**
 * Restore. A backup flagged includesSecrets is only applied with secrets when allowSecrets is true;
 * otherwise it is treated like a key-less backup (local secrets kept).
 * Safety: the archive is fully validated first; the new tree is staged inside /workspace and then swapped in by
 * vfs.replaceTree in ONE IndexedDB transaction, so a failure (quota, crash, closed page) at any point leaves either the
 * old or the new workspace, never a mix. A leftover staging dir is therefore never the only copy and is safe to drop.
 */
export async function restoreWorkspaceBackup(zipBytes, { vfs, allowSecrets = false, limits, isBusy = () => false }) {
  const { manifest, files } = await readBackup(zipBytes, limits)
  const withSecrets = manifest.includesSecrets === true && allowSecrets === true
  const refuseIfBusy = () => {
    if (isBusy()) throw Object.assign(new Error('有任务正在生成，请等待完成后再恢复'), { status: 409 })
  }
  refuseIfBusy()

  return vfs.withLock('workspace-write', async (txVfs = vfs) => {
    const settingsBytes = files.get('settings.json')
    const incoming = settingsBytes && parseJson(settingsBytes)
    if (!withSecrets) {
      let local = await vfs.readFile(SETTINGS).then(parseJson, () => undefined)
      if (!isObj(local)) local = await vfs.readFile(`${SETTINGS}.bak`).then(parseJson, () => undefined)
      const base = isObj(incoming) ? incoming : {}
      if (isObj(incoming) || isObj(local)) {
        files.set('settings.json', enc.encode(JSON.stringify(isObj(local) ? keepLocalSecrets(base, local) : stripSecrets(base))))
      }
    }
    // Secret files: key-less restore keeps the local copy; a keyed backup without one keeps the local copy too.
    for (const file of Object.keys(SECRET_FILES)) {
      if (withSecrets && files.has(file)) continue
      files.delete(file)
      const local = await vfs.readFile(`${WS}/${file}`).catch(() => undefined)
      if (local) files.set(file, Uint8Array.from(local))
    }

    const staging = `${WS}/${STAGING}`
    await vfs.rm(staging, { recursive: true, force: true })
    try {
      await vfs.mkdir(staging, { recursive: true })
      for (const [rel, data] of files) {
        const dest = `${staging}/${rel}`
        await vfs.mkdir(dest.slice(0, dest.lastIndexOf('/')), { recursive: true })
        await vfs.writeFile(dest, data)
      }
    } catch (err) {
      await vfs.rm(staging, { recursive: true, force: true }).catch(() => {})
      throw err
    }
    try {
      refuseIfBusy() // a job may have started in another window while staging
      // Staging writes stay on vfs (outside inWorkspace, preserving vfs.writeFile spy hooks); replaceTree targets WS so it uses txVfs.
      await txVfs.replaceTree(staging, WS, { keep: isHostLocal })
    } catch (err) {
      await vfs.rm(staging, { recursive: true, force: true }).catch(() => {})
      throw err
    }

    vfs.notifyChange({ restored: true })
    return { restoredFiles: files.size, restoredSecrets: withSecrets }
  })
}

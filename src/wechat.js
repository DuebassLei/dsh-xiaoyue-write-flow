// 微信公众号 API：凭证校验、IP 白名单识别、草稿箱推送。
// 只用 Node 自带的 fetch 和 FormData，不给插件加运行时依赖。
// AppSecret 只存在本机 settings.json（600 权限），接口从不回传明文。
import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { isIP } from 'node:net'
import { computeWechatCrop1x1, coverSquareFocusOf, deriveDigest, deriveDraftTitle, latestCover, MAX_TITLE, sliceUtf16Safe, sliceWechatAuthor } from './wechat-meta.js'
import { imageDimensions } from './image-meta.js'
import { detectImageFormat } from './cloudinary.js'

export { latestCover }

const API = 'https://api.weixin.qq.com'

const TIMEOUT_MS = 30_000
// 微信 /cgi-bin/media/uploadimg 只收 1MB 内的 JPG/PNG（不支持 GIF）
const MAX_CONTENT_IMAGE_BYTES = 1_000_000
// 下载上限：超 1MB 的 JPG/PNG 会先压成 JPEG；GIF 走 add_material，上限 10MB
const MAX_FETCH_IMAGE_BYTES = 10 * 1024 * 1024
// 微信永久图片素材（/cgi-bin/material/add_material?type=image）单张上限 10MB
const MAX_PERMANENT_IMAGE_BYTES = 10_000_000
export const MAX_NEWSPIC_IMAGES = 20
const MAX_NEWSPIC_CONTENT_CHARS = 20_000
const MAX_CONTENT_IMAGES = 50
const MAX_REDIRECTS = 3
// 2 路并发既能提速约 2 倍，又避免高并发打满代理/微信图床连接导致瞬断
const DEFAULT_IMAGE_CONCURRENCY = 2
const DEFAULT_IMAGE_RETRIES = 3
const DEFAULT_RETRY_DELAY_MS = 650
const WORKER_STAGGER_MS = 180
const RETRYABLE_HTTP_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504])
const PRE_SEND_CONNECT_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'])
const FETCH_IMAGE_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

function safeEmit(onProgress, event) {
  if (typeof onProgress !== 'function') return
  try {
    onProgress(event)
  } catch {
    // 进度回调异常不影响实际推送流程
  }
}

function yieldToEventLoop() {
  return new Promise(resolve => setTimeout(resolve, 0))
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, Math.max(0, ms)))
}

function networkCauseCode(err) {
  return String(err?.cause?.code ?? err?.code ?? '').trim()
}

/** 把 Node fetch 的裸「fetch failed」等网络异常解包成人类可读的原因。 */
export function describeNetworkError(err) {
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return '请求超时'
  const code = networkCauseCode(err)
  if (code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT' || code === 'ETIMEDOUT') {
    return '连接超时'
  }
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET' || code === 'EPIPE') return '网络连接被重置'
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return '域名解析失败'
  if (code === 'ECONNREFUSED') return '连接被拒绝'
  if (code.startsWith('ERR_TLS_') || code.startsWith('CERT_')) return `TLS 握手失败（${code}）`
  const causeMsg = String(err?.cause?.message ?? '').trim()
  const rawMsg = String(err?.message ?? '').trim()
  if (code) return `网络异常（${code}）`
  if (causeMsg && causeMsg !== rawMsg) return causeMsg
  if (!rawMsg || rawMsg === 'fetch failed') return '网络请求中断'
  return rawMsg
}

async function withTransientRetry(fn, { retries = DEFAULT_IMAGE_RETRIES, retryDelayMs = DEFAULT_RETRY_DELAY_MS, canRetry = err => Boolean(err?.retryable) } = {}) {
  const maxAttempts = Math.max(1, 1 + Math.max(0, Math.floor(Number(retries) || 0)))
  let lastErr = null
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn(attempt, maxAttempts)
    } catch (err) {
      lastErr = err
      if (attempt >= maxAttempts || !canRetry(err)) throw err
      await sleep(retryDelayMs * attempt)
    }
  }
  throw lastErr
}

/** 把微信返回的错误翻成给用户看的话。40164 是 IP 不在白名单，要把 IP 报出来让用户去加。 */
export function friendlyWechatError(errcode, errmsg) {
  const detail = String(errmsg ?? '').trim()
  if (errcode === 40164) {
    const ip = detail.match(/invalid ip ([0-9a-fA-F:.]+)/)?.[1]
    return '接口拒绝了请求：本机出口 IP 不在公众号的 IP 白名单里。'
      + (ip ? `请到微信开发者平台（developers.weixin.qq.com/platform）「我的业务 → 公众号/服务号 → 基础信息 → 开发密钥 → IP 白名单」，把这个 IP 加进去再试：${ip}` : '请到微信开发者平台「我的业务 → 公众号/服务号 → 基础信息 → 开发密钥 → IP 白名单」加上提示里的 IP 再试。')
  }
  if (errcode === 40013) return 'AppID 不对，请到微信开发者平台「我的业务 → 公众号/服务号 → 基础信息」核对开发者 ID。'
  if (errcode === 40001 || errcode === 40125) return 'AppSecret 不对或者已经重置过，请到微信开发者平台「我的业务 → 公众号/服务号 → 基础信息 → 开发密钥」重新生成并填进来。'
  if (errcode === 40002) return '凭证类型不对，请确认这是公众号（服务号或订阅号）而不是小程序的 AppID。'
  if (errcode === 48001) return '这个公众号没有草稿箱接口权限，未认证的订阅号需要先完成微信认证。'
  if (errcode === 40007) return '图片或草稿素材 ID 已失效，请重新推送草稿。'
  if (errcode === 45110) return '作者名超过微信草稿接口上限，请将「设置 → 公众号凭证 → 草稿作者」控制在 8 个字以内（英文、数字等半角字符按 0.5 字计算）后重试。'
  if (errcode === 45166) return '贴图正文内容不符合微信规范，请检查是否包含异常控制字符后重试。'
  return detail ? `微信接口报错（${errcode}）：${detail}` : `微信接口报错（${errcode}）`
}

function wechatFailure(data) {
  const err = new Error(friendlyWechatError(data.errcode, data.errmsg))
  err.errcode = data.errcode
  err.status = 502
  if (data.errcode === -1) err.retryable = true
  return err
}

async function callWechat(path, options = {}, fetchImpl = fetch) {
  let res
  try {
    res = await fetchImpl(`${API}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS), ...options })
  } catch (err) {
    const code = networkCauseCode(err)
    throw Object.assign(new Error(`连不上微信接口：${describeNetworkError(err)}`), {
      status: 502,
      retryable: true,
      preSendConnectError: PRE_SEND_CONNECT_CODES.has(code),
    })
  }
  let data
  try {
    data = await res.json()
  } catch {
    throw Object.assign(new Error(`微信接口返回了看不懂的内容（${res.status}）`), {
      status: 502,
      retryable: RETRYABLE_HTTP_STATUSES.has(res.status),
    })
  }
  if (data.errcode && data.errcode !== 0) throw wechatFailure(data)
  return data
}

/** 用 AppID + AppSecret 换 access_token。 */
export async function fetchAccessToken(appId, appSecret, fetchImpl = fetch) {
  const query = new URLSearchParams({ grant_type: 'client_credential', appid: appId, secret: appSecret })
  const data = await callWechat(`/cgi-bin/token?${query}`, {}, fetchImpl)
  return data.access_token
}

/**
 * 验证一对凭证能不能用。能换到 access_token 且能读到账号信息就算通过。
 * @returns {Promise<{nickname: string, headImg: string}>} 公众号昵称和头像，读不到信息时是空字符串。
 */
export async function verifyCredentials(appId, appSecret, fetchImpl = fetch) {
  const token = await fetchAccessToken(appId, appSecret, fetchImpl)
  let nickname = '', headImg = ''
  try {
    const data = await callWechat(`/cgi-bin/account/getaccountinfo?access_token=${encodeURIComponent(token)}`, {}, fetchImpl)
    nickname = String(data.nick_name ?? '')
    headImg = String(data.head_img ?? '')
  } catch {
    // 读账号信息失败不影响验证结果：token 已经换到了
  }
  return { nickname, headImg }
}

async function uploadImage(token, path, buffer, filename, mime, fetchImpl, query = '') {
  const form = new FormData()
  form.append('media', new Blob([buffer], { type: mime }), filename)
  return callWechat(`${path}?access_token=${encodeURIComponent(token)}${query ? `&${query}` : ''}`, { method: 'POST', body: form }, fetchImpl)
}

/** 把封面图传成公众号永久素材，拿 thumb_media_id。add_material 必须带 type=image（thumb 只支持 64KB JPG，会卡住插件生成的 2K 封面）。 */
export async function uploadThumb(token, buffer, format, fetchImpl = fetch) {
  const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png'
  const data = await uploadImage(token, '/cgi-bin/material/add_material', buffer, `cover.${format}`, mime, fetchImpl, 'type=image')
  return data.media_id
}

/** 把图片传成公众号永久图片素材，拿永久 media_id 与微信图床 URL。 */
export async function uploadPermanentImage(token, buffer, format, fetchImpl = fetch) {
  const cleanFormat = format === 'gif' ? 'gif' : (format === 'jpeg' || format === 'jpg' ? 'jpg' : 'png')
  const mime = cleanFormat === 'gif' ? 'image/gif' : cleanFormat === 'jpg' ? 'image/jpeg' : 'image/png'
  const data = await uploadImage(token, '/cgi-bin/material/add_material', buffer, `card.${cleanFormat}`, mime, fetchImpl, 'type=image')
  if (!data.media_id) throw new Error('微信没有返回永久素材 media_id')
  return { mediaId: String(data.media_id), url: String(data.url ?? '') }
}

export function computeMaterialCacheKey(buffer) {
  return `material:sha256:${createHash('sha256').update(buffer).digest('hex')}`
}

/** 把正文里的图传成公众号图文素材，换回 mmbiz 域名的地址。 */
export async function uploadContentImage(token, buffer, mime, fetchImpl = fetch) {
  const extension = mime === 'image/jpeg' ? 'jpg' : 'png'
  const data = await uploadImage(token, '/cgi-bin/media/uploadimg', buffer, `img.${extension}`, mime, fetchImpl)
  return data.url
}

/** 超限的 JPG/PNG：透明处铺白，宽度逐级缩小、降质量，压到目标字节上限内的 JPEG。 */
async function shrinkToJpeg(buffer, maxBytes = MAX_CONTENT_IMAGE_BYTES, widths = [1280, 1080, 800, 640]) {
  const { decodeImage, resizeBilinear, encodeImage } = await import('../dist/image-ops.mjs')
  const img = decodeImage(buffer)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255
    if (a < 1) for (let k = 0; k < 3; k++) d[i + k] = Math.round(d[i + k] * a + 255 * (1 - a))
  }
  for (const width of widths) {
    const scaled = img.width > width ? resizeBilinear(img, width, Math.max(1, Math.round(img.height * width / img.width))) : img
    for (const quality of [85, 70, 55]) {
      const out = encodeImage(scaled, 'jpeg', quality)
      if (out.length <= maxBytes) return out
    }
  }
  const limitMb = (maxBytes / 1_000_000).toFixed(maxBytes % 1_000_000 === 0 ? 0 : 1)
  throw new Error(`图片压缩后仍超过 ${limitMb} MB`)
}

async function preparePermanentImage(buffer, maxBytes, onImageProgress) {
  const format = detectImageFormat(buffer)
  const originalBytes = buffer.length
  if (format?.ext === 'gif') {
    if (originalBytes > maxBytes) {
      throw new Error('动图卡片超过 10 MB 微信永久素材上限，请压缩动图后重试')
    }
    return {
      payload: buffer,
      format: 'gif',
      originalBytes,
      finalBytes: originalBytes,
      compressed: false,
    }
  }
  if (format?.ext !== 'png' && format?.ext !== 'jpg') {
    throw new Error('贴图仅支持 PNG/JPG/GIF 格式')
  }
  if (originalBytes > maxBytes) {
    onImageProgress?.({ status: 'compressing', format: format.ext, originalBytes })
    await yieldToEventLoop()
    const compressed = await shrinkToJpeg(buffer, maxBytes, [2160, 1620, 1280, 1080, 800, 640])
    return {
      payload: compressed,
      format: 'jpg',
      originalBytes,
      finalBytes: compressed.length,
      compressed: true,
    }
  }
  return {
    payload: buffer,
    format: format.ext,
    originalBytes,
    finalBytes: originalBytes,
    compressed: false,
  }
}

/** 按图片实际字节预处理：识别格式、超 1MB 的 JPG/PNG 先压缩，便于上传瞬断时复用压缩结果而不重复下载/压图。 */
async function prepareContentImage(buffer, onImageProgress) {
  const format = detectImageFormat(buffer)
  const originalBytes = buffer.length
  if (format?.ext === 'gif') {
    return {
      uploadKind: 'gif',
      payload: buffer,
      mime: 'image/gif',
      format: 'gif',
      originalBytes,
      finalBytes: originalBytes,
      compressed: false,
    }
  }
  if (format?.ext !== 'png' && format?.ext !== 'jpg') {
    throw new Error('微信正文图片只支持 JPG/PNG/GIF，WebP 等格式请换图')
  }
  if (originalBytes > MAX_CONTENT_IMAGE_BYTES) {
    onImageProgress?.({ status: 'compressing', format: format.ext, originalBytes })
    await yieldToEventLoop()
    const compressed = await shrinkToJpeg(buffer)
    return {
      uploadKind: 'img',
      payload: compressed,
      mime: 'image/jpeg',
      format: 'jpg',
      originalBytes,
      finalBytes: compressed.length,
      compressed: true,
    }
  }
  return {
    uploadKind: 'img',
    payload: buffer,
    mime: format.mimeType,
    format: format.ext,
    originalBytes,
    finalBytes: originalBytes,
    compressed: false,
  }
}

async function sendPreparedContentImage(token, prepared, fetchImpl) {
  if (prepared.uploadKind === 'gif') {
    const data = await uploadImage(token, '/cgi-bin/material/add_material', prepared.payload, 'img.gif', 'image/gif', fetchImpl, 'type=image')
    if (!data.url) throw new Error('微信没有返回 GIF 地址')
    return data.url
  }
  return uploadContentImage(token, prepared.payload, prepared.mime, fetchImpl)
}

function isPrivateAddress(host) {
  // IPv4 私网/回环/链路本地/CGNAT/组播保留段
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    return a >= 224
  }
  // IPv6：未指定/回环/唯一本地 fc00::/7/链路本地 fe80::/10/IPv4 映射地址
  const lower = host.toLowerCase()
  if (lower === '::' || lower === '::1') return true
  if (/^f[cd][0-9a-f]{2}:/.test(lower)) return true
  if (/^fe[89ab]/.test(lower)) return true
  if (lower.startsWith('::ffff:')) return isPrivateAddress(lower.slice(7))
  return false
}

/** 正文图片只许拉公网 http(s) 地址，挡住内网/回环目标，避免导入外部稿件时触发 SSRF。 */
function assertPublicHttpUrl(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('图片地址无效')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('图片地址必须是 http(s) 链接')
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host) throw new Error('图片地址缺少主机名')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('图片地址不允许指向内网')
  }
  if (isIP(host) && isPrivateAddress(host)) throw new Error('图片地址不允许指向内网')
  return parsed
}

async function fetchRemoteImage(url, fetchImpl, { freshSocket = false } = {}) {
  // 手动跟进重定向，每一跳都重新做公网校验，防止 302 绕到内网
  let target = url
  let res
  const headers = {
    accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    'user-agent': FETCH_IMAGE_UA,
    ...(freshSocket ? { connection: 'close' } : {}),
  }
  for (let redirects = 0; ; redirects++) {
    assertPublicHttpUrl(target)
    try {
      res = await fetchImpl(target, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'manual', headers })
    } catch (err) {
      throw Object.assign(new Error(`下载图片失败（${describeNetworkError(err)}）`), { retryable: true })
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      if (redirects >= MAX_REDIRECTS) throw new Error('图片下载重定向次数太多')
      const location = res.headers.get('location')
      if (!location) throw new Error('图片下载的重定向缺少目标地址')
      target = new URL(location, target).href
      continue
    }
    break
  }
  if (!res.ok) {
    throw Object.assign(new Error(`下载图片失败（${res.status}）`), {
      retryable: RETRYABLE_HTTP_STATUSES.has(res.status),
    })
  }
  let buffer
  try {
    buffer = Buffer.from(await res.arrayBuffer())
  } catch (err) {
    throw Object.assign(new Error(`读取图片数据中断（${describeNetworkError(err)}）`), { retryable: true })
  }
  if (buffer.length > MAX_FETCH_IMAGE_BYTES) throw new Error('图片超过 10 MB，无法转存')
  return buffer
}

/** 判断 URL 是否已经是微信公众号官方图床域名（兼容历史 mmbiz.qpic.cn 与新版 mmecoa.qpic.cn 等 *.qpic.cn / *.qlogo.cn）。 */
export function isWechatImageUrl(url) {
  try {
    const parsed = new URL(String(url ?? '').trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    return host === 'qpic.cn' || host.endsWith('.qpic.cn') || host === 'qlogo.cn' || host.endsWith('.qlogo.cn')
  } catch {
    return false
  }
}

/** 从排版 HTML 里挑出要转存的图：http(s) 地址、不是公众号自己的图、不是 data: 内联图。 */
export function contentImageUrls(html) {
  const urls = new Set()
  for (const match of String(html).matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    const url = match[1].trim()
    if (/^https?:\/\//.test(url) && !isWechatImageUrl(url) && !urls.has(url) && urls.size < MAX_CONTENT_IMAGES) urls.add(url)
  }
  return [...urls]
}

/** 正文里不是公众号域名的图都换成 uploadimg 返回的地址；换不动的保持原样并汇报。支持已传缓存复用、本地原图直读、有限并发与瞬断自动重试。 */
export async function rewriteContentImages(html, {
  token,
  fetchImpl = fetch,
  concurrency = DEFAULT_IMAGE_CONCURRENCY,
  retries = DEFAULT_IMAGE_RETRIES,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  uploadedCache = null,
  resolveLocalImage = null,
  onProgress,
} = {}) {
  const urls = contentImageUrls(html)
  safeEmit(onProgress, { type: 'images:init', total: urls.length, urls })
  if (!urls.length) return { content: html, warnings: [] }
  safeEmit(onProgress, { type: 'stage', stage: 'images', total: urls.length })

  const results = new Array(urls.length)
  const limit = Math.max(1, Math.min(urls.length, Number.isFinite(Number(concurrency)) ? Math.floor(Number(concurrency)) : DEFAULT_IMAGE_CONCURRENCY))
  const maxAttempts = Math.max(1, 1 + Math.max(0, Math.floor(Number(retries) || 0)))
  const baseDelay = Math.max(0, Number.isFinite(Number(retryDelayMs)) ? Number(retryDelayMs) : DEFAULT_RETRY_DELAY_MS)
  let cursor = 0

  const worker = async workerIndex => {
    // 错峰启动第二个 worker，避免冷建连瞬间同时冲击同一 CDN 边缘节点触发 RST
    if (workerIndex > 0 && baseDelay > 0) {
      await sleep(Math.min(WORKER_STAGGER_MS * workerIndex, baseDelay))
    }
    while (cursor < urls.length) {
      const index = cursor++
      const url = urls[index]
      // src 是 HTML 转义过的，下载前还原 &amp;
      const decodedUrl = url.replace(/&amp;/g, '&')

      // 优先命中同公众号已上传的永久微信图床缓存（兼容 mmbiz.qpic.cn / mmecoa.qpic.cn）：补传或再次推送时 0ms 直接复用
      const cached = uploadedCache?.get?.(decodedUrl) ?? null
      if (cached?.url && isWechatImageUrl(cached.url)) {
        results[index] = { ok: true, from: url, to: cached.url }
        safeEmit(onProgress, {
          type: 'image',
          index,
          url,
          status: 'done',
          cached: true,
          attempt: 1,
          maxAttempts,
          retried: false,
          format: cached.format ?? null,
          originalBytes: cached.originalBytes ?? null,
          finalBytes: cached.finalBytes ?? null,
          compressed: Boolean(cached.compressed),
        })
        continue
      }

      let prepared = null

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          if (!prepared) {
            safeEmit(onProgress, { type: 'image', index, url, status: 'fetching', attempt, maxAttempts })
            let rawBuffer = null
            if (typeof resolveLocalImage === 'function') {
              try {
                rawBuffer = await resolveLocalImage(decodedUrl)
              } catch {
                rawBuffer = null
              }
            }
            if (!Buffer.isBuffer(rawBuffer) || !rawBuffer.length) {
              rawBuffer = await fetchRemoteImage(decodedUrl, fetchImpl, { freshSocket: attempt > 1 })
            }
            prepared = await prepareContentImage(rawBuffer, patch => {
              safeEmit(onProgress, { type: 'image', index, url, attempt, maxAttempts, ...patch })
            })
          }
          safeEmit(onProgress, {
            type: 'image',
            index,
            url,
            status: 'uploading',
            attempt,
            maxAttempts,
            format: prepared.format,
            originalBytes: prepared.originalBytes,
            finalBytes: prepared.finalBytes,
            compressed: prepared.compressed,
          })
          const uploadedUrl = await sendPreparedContentImage(token, prepared, fetchImpl)
          results[index] = { ok: true, from: url, to: uploadedUrl }
          try {
            uploadedCache?.set?.(decodedUrl, {
              url: uploadedUrl,
              format: prepared.format,
              originalBytes: prepared.originalBytes,
              finalBytes: prepared.finalBytes,
              compressed: prepared.compressed,
            })
          } catch {
            // 缓存写入异常不影响推送结果
          }
          safeEmit(onProgress, {
            type: 'image',
            index,
            url,
            status: 'done',
            cached: false,
            attempt,
            maxAttempts,
            retried: attempt > 1,
            format: prepared.format,
            originalBytes: prepared.originalBytes,
            finalBytes: prepared.finalBytes,
            compressed: prepared.compressed,
          })
          break
        } catch (err) {
          if (attempt < maxAttempts && err?.retryable) {
            safeEmit(onProgress, {
              type: 'image',
              index,
              url,
              status: 'retrying',
              attempt: attempt + 1,
              maxAttempts,
              error: err.message,
            })
            const jitter = baseDelay > 0 ? Math.round(Math.random() * Math.min(250, baseDelay * 0.3)) : 0
            await sleep(baseDelay * attempt + jitter)
            continue
          }
          const retryNote = attempt > 1 ? `，已自动重试 ${attempt - 1} 次` : ''
          const finalError = `${err.message}${retryNote}`
          results[index] = {
            ok: false,
            warning: `第 ${index + 1} 张图没能转存（${finalError}），推送的草稿里它还是原来的地址。`,
          }
          safeEmit(onProgress, {
            type: 'image',
            index,
            url,
            status: 'failed',
            attempt,
            maxAttempts,
            error: finalError,
          })
          break
        }
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, (_, idx) => worker(idx)))

  let content = html
  const warnings = []
  for (const item of results) {
    if (!item) continue
    if (item.ok) content = content.split(item.from).join(item.to)
    else warnings.push(item.warning)
  }
  return { content, warnings }
}

// 草稿必须带封面（thumb_media_id）。没生成过封面时用一张纯色占位图，纯 Node 画 PNG，不加依赖。

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buffer) {
  let c = -1
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

function solidRows(row, height) {
  const rows = Buffer.alloc(row.length * height)
  for (let y = 0; y < height; y++) row.copy(rows, y * row.length)
  return rows
}

/**
 * 画一张纯色 PNG 当占位封面，尺寸按公众号封面比例 2.35:1。
 * @returns {Buffer}
 */
export function placeholderPng(width = 900, height = 383, [r, g, b] = [37, 42, 38]) {
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x++) {
    row[1 + x * 3] = r
    row[1 + x * 3 + 1] = g
    row[1 + x * 3 + 2] = b
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // 位深
  ihdr[9] = 2 // 真彩色
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(solidRows(row, height))),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}



/**
 * 把排版好的 HTML 推到公众号草稿箱。支持传入 existingMediaId 原地更新已有草稿（若草稿已被删则自动降级新建）。
 * @param {{article: object, html: string, settings: object, cover?: {buffer: Buffer, format: string} | null, fetchImpl?: Function, onProgress?: Function, imageConcurrency?: number, imageRetries?: number, retryDelayMs?: number, uploadedCache?: object | null, resolveLocalImage?: Function | null, existingMediaId?: string | null}} input
 *   cover 由调用方用 readCover 读好：有就用真封面，null 用占位图。
 * @returns {Promise<{mediaId: string, updated?: boolean, warnings: string[]}>}
 */
export async function pushWechatDraft({
  article,
  html,
  settings,
  cover = null,
  fetchImpl = fetch,
  onProgress,
  imageConcurrency = DEFAULT_IMAGE_CONCURRENCY,
  imageRetries = DEFAULT_IMAGE_RETRIES,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  uploadedCache = null,
  resolveLocalImage = null,
  existingMediaId = null,
}) {
  const appId = settings.mp?.appId
  const appSecret = settings.mp?.appSecret
  if (!appId || !appSecret) throw Object.assign(new Error('请先在「设置 → 公众号凭证」里填写并保存 AppID 和 AppSecret。'), { status: 400 })
  const content = String(html ?? '').trim()
  if (!content || content.length > 1_000_000) throw Object.assign(new Error('正文内容是空的或者太大，先回到排版预览再推送。'), { status: 400 })

  safeEmit(onProgress, { type: 'stage', stage: 'auth' })
  const token = await withTransientRetry(
    () => fetchAccessToken(appId, appSecret, fetchImpl),
    { retries: imageRetries, retryDelayMs },
  )

  const warnings = []
  let thumb
  let coverDims = null
  const coverBytes = cover?.buffer?.length ?? null
  safeEmit(onProgress, { type: 'stage', stage: 'cover', usingPlaceholder: !cover, bytes: coverBytes })
  safeEmit(onProgress, { type: 'cover', status: 'uploading', usingPlaceholder: !cover, bytes: coverBytes })
  try {
    if (cover) {
      thumb = await withTransientRetry(
        () => uploadThumb(token, cover.buffer, cover.format === 'jpeg' ? 'jpeg' : 'png', fetchImpl),
        { retries: imageRetries, retryDelayMs },
      )
      coverDims = imageDimensions(cover.buffer)
      safeEmit(onProgress, { type: 'cover', status: 'done', usingPlaceholder: false, bytes: coverBytes })
    } else {
      const placeholder = placeholderPng()
      thumb = await withTransientRetry(
        () => uploadThumb(token, placeholder, 'png', fetchImpl),
        { retries: imageRetries, retryDelayMs },
      )
      warnings.push('这篇还没有生成封面，草稿里放了占位图；想用真封面，先生成封面再重新推送。')
      safeEmit(onProgress, { type: 'cover', status: 'fallback', usingPlaceholder: true, bytes: placeholder.length })
    }
  } catch (err) {
    if (!cover) throw err
    const placeholder = placeholderPng()
    thumb = await withTransientRetry(
      () => uploadThumb(token, placeholder, 'png', fetchImpl),
      { retries: imageRetries, retryDelayMs },
    )
    warnings.push(`封面图没能用上（${err.message}），草稿里放了一张占位图。`)
    safeEmit(onProgress, { type: 'cover', status: 'fallback', usingPlaceholder: true, bytes: placeholder.length, error: err.message })
  }

  const { content: rewritten, warnings: imageWarnings } = await rewriteContentImages(content, {
    token,
    fetchImpl,
    concurrency: imageConcurrency,
    retries: imageRetries,
    retryDelayMs,
    uploadedCache,
    resolveLocalImage,
    onProgress,
  })
  warnings.push(...imageWarnings)

  const picCrop1x1 = coverDims
    ? computeWechatCrop1x1(coverDims.width, coverDims.height, coverSquareFocusOf(article))
    : null

  safeEmit(onProgress, { type: 'stage', stage: 'draft' })
  const draftArticle = {
    title: sliceUtf16Safe(deriveDraftTitle(article, '未命名'), MAX_TITLE),
    author: sliceWechatAuthor(settings.mp?.author),
    digest: deriveDigest(article).text,
    content: rewritten,
    content_source_url: '',
    thumb_media_id: thumb,
    ...(picCrop1x1 ? { pic_crop_1_1: picCrop1x1 } : {}),
    need_open_comment: 1,
    only_fans_can_comment: 0,
  }

  const targetMediaId = typeof existingMediaId === 'string' && existingMediaId.trim() ? existingMediaId.trim() : ''
  if (targetMediaId) {
    try {
      await withTransientRetry(
        () => callWechat(`/cgi-bin/draft/update?access_token=${encodeURIComponent(token)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ media_id: targetMediaId, index: 0, articles: draftArticle }),
        }, fetchImpl),
        {
          retries: imageRetries,
          retryDelayMs,
          canRetry: err => err?.errcode === -1 || Boolean(err?.retryable && !err?.errcode),
        },
      )
      safeEmit(onProgress, { type: 'done', mediaId: targetMediaId, updated: true, warnings: [...warnings] })
      return { mediaId: targetMediaId, updated: true, warnings }
    } catch {
      // 原草稿可能已被用户在公众号后台手动删除，平滑降级为新建草稿
    }
  }

  const data = await withTransientRetry(
    () => callWechat(`/cgi-bin/draft/add?access_token=${encodeURIComponent(token)}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ articles: [draftArticle] }),
    }, fetchImpl),
    {
      retries: imageRetries,
      retryDelayMs,
      // draft/add 是写入接口：只对微信明确返回系统繁忙(-1)或建连前失败重试，绝不冒重推重复草稿的风险
      canRetry: err => err?.errcode === -1 || Boolean(err?.preSendConnectError),
    },
  )
  safeEmit(onProgress, { type: 'done', mediaId: data.media_id, updated: false, warnings: [...warnings] })
  return { mediaId: data.media_id, updated: false, warnings }
}

/**
 * 把光栅化好的小红书 1080×1440 卡片组直推为微信公众号「贴图（图片消息 newspic）」草稿。
 * 支持：SHA-256 永久素材缓存复用、existingMediaId 原地更新（原草稿已删时降级新建）、40007 永久素材失效自愈。
 * @param {{
 *   article?: object | null,
 *   title?: string,
 *   content?: string,
 *   images: Array<{ buffer: Buffer | Uint8Array, label?: string }>,
 *   settings: object,
 *   fetchImpl?: Function,
 *   onProgress?: Function,
 *   imageConcurrency?: number,
 *   imageRetries?: number,
 *   retryDelayMs?: number,
 *   uploadedMaterialCache?: { get?: Function, set?: Function, delete?: Function } | null,
 *   existingMediaId?: string | null,
 *   maxMaterialBytes?: number,
 * }} input
 * @returns {Promise<{mediaId: string, updated: boolean, cachedCount: number, compressedCount: number, warnings: string[]}>}
 */
export async function pushWechatNewspicDraft({
  article = null,
  title = '',
  content = '',
  images = [],
  settings,
  fetchImpl = fetch,
  onProgress,
  imageConcurrency = DEFAULT_IMAGE_CONCURRENCY,
  imageRetries = DEFAULT_IMAGE_RETRIES,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  uploadedMaterialCache = null,
  existingMediaId = null,
  maxMaterialBytes = MAX_PERMANENT_IMAGE_BYTES,
}) {
  const appId = settings?.mp?.appId
  const appSecret = settings?.mp?.appSecret
  if (!appId || !appSecret) {
    throw Object.assign(new Error('请先在「设置 → 公众号凭证」里填写并保存 AppID 和 AppSecret。'), { status: 400 })
  }
  if (!Array.isArray(images) || images.length === 0) {
    throw Object.assign(new Error('贴图至少需要 1 张卡片图片。'), { status: 400 })
  }
  if (images.length > MAX_NEWSPIC_IMAGES) {
    throw Object.assign(new Error(`公众号贴图最多支持 ${MAX_NEWSPIC_IMAGES} 张图片，当前有 ${images.length} 张，请精简后再推送。`), { status: 400 })
  }

  const normalizedImages = images.map((item, idx) => {
    const label = typeof item?.label === 'string' && item.label.trim()
      ? item.label.trim()
      : `卡片 ${String(idx + 1).padStart(2, '0')}`
    const cardKey = typeof item?.cardKey === 'string' ? item.cardKey.trim().slice(0, 96) : ''
    const reuseMediaId = item?.reused && typeof item?.mediaId === 'string' ? item.mediaId.trim() : ''
    if (reuseMediaId) {
      const format = typeof item?.format === 'string' && item.format.trim() ? item.format.trim() : null
      const finalBytes = Number.isFinite(Number(item?.finalBytes)) && Number(item.finalBytes) > 0
        ? Math.round(Number(item.finalBytes))
        : null
      return {
        reused: true,
        mediaId: reuseMediaId,
        cardKey,
        label,
        format,
        finalBytes,
        compressed: Boolean(item?.compressed),
        buffer: null,
        cacheKey: null,
      }
    }
    const raw = item?.buffer ?? item
    const buffer = Buffer.isBuffer(raw) ? raw : (raw instanceof Uint8Array ? Buffer.from(raw) : null)
    if (!buffer || buffer.length === 0) {
      throw Object.assign(new Error(`第 ${idx + 1} 张卡片图片数据为空。`), { status: 400 })
    }
    return {
      reused: false,
      mediaId: '',
      cardKey,
      buffer,
      label,
      format: null,
      finalBytes: null,
      compressed: false,
      cacheKey: computeMaterialCacheKey(buffer),
    }
  })

  const textOnly = normalizedImages.every(item => item.reused && item.mediaId)

  const rawTitle = String(title ?? '').trim() || deriveDraftTitle(article, '未命名')
  const resolvedTitle = sliceUtf16Safe(rawTitle, MAX_TITLE)
  const resolvedContent = String(content ?? '').trim() || resolvedTitle
  if (resolvedContent.length > MAX_NEWSPIC_CONTENT_CHARS) {
    throw Object.assign(new Error('贴图正文超过微信 2 万字上限，请精简后再推送。'), { status: 400 })
  }
  const author = sliceWechatAuthor(settings.mp?.author)

  safeEmit(onProgress, { type: 'stage', stage: 'auth' })
  const token = await withTransientRetry(
    () => fetchAccessToken(appId, appSecret, fetchImpl),
    { retries: imageRetries, retryDelayMs },
  )

  const limit = Math.max(
    1,
    Math.min(
      normalizedImages.length,
      Number.isFinite(Number(imageConcurrency)) ? Math.floor(Number(imageConcurrency)) : DEFAULT_IMAGE_CONCURRENCY,
    ),
  )
  const maxAttempts = Math.max(1, 1 + Math.max(0, Math.floor(Number(imageRetries) || 0)))
  const baseDelay = Math.max(0, Number.isFinite(Number(retryDelayMs)) ? Number(retryDelayMs) : DEFAULT_RETRY_DELAY_MS)

  const uploadBatch = async ({ ignoreCache = false } = {}) => {
    safeEmit(onProgress, {
      type: 'images:init',
      total: normalizedImages.length,
      labels: normalizedImages.map(item => item.label),
    })
    if (!textOnly) {
      safeEmit(onProgress, { type: 'stage', stage: 'images', total: normalizedImages.length })
    }

    const results = new Array(normalizedImages.length)
    let cursor = 0

    const worker = async workerIndex => {
      if (workerIndex > 0 && baseDelay > 0 && !textOnly) {
        await sleep(Math.min(WORKER_STAGGER_MS * workerIndex, baseDelay))
      }
      while (cursor < normalizedImages.length) {
        const index = cursor++
        const item = normalizedImages[index]

        if (item.reused && item.mediaId) {
          results[index] = {
            ok: true,
            index,
            mediaId: item.mediaId,
            cached: true,
            reused: true,
            compressed: Boolean(item.compressed),
            format: item.format ?? null,
            finalBytes: item.finalBytes ?? null,
            cacheKey: null,
            cardKey: item.cardKey,
          }
          safeEmit(onProgress, {
            type: 'image',
            index,
            label: item.label,
            status: 'done',
            cached: true,
            reused: true,
            attempt: 1,
            maxAttempts,
            retried: false,
            format: item.format ?? null,
            originalBytes: item.finalBytes ?? null,
            finalBytes: item.finalBytes ?? null,
            compressed: Boolean(item.compressed),
          })
          continue
        }

        if (!ignoreCache) {
          const cached = uploadedMaterialCache?.get?.(item.cacheKey) ?? null
          if (cached?.mediaId) {
            results[index] = {
              ok: true,
              index,
              mediaId: String(cached.mediaId),
              cached: true,
              reused: false,
              compressed: Boolean(cached.compressed),
              format: cached.format ?? null,
              finalBytes: cached.finalBytes ?? item.buffer.length,
              cacheKey: item.cacheKey,
              cardKey: item.cardKey,
            }
            safeEmit(onProgress, {
              type: 'image',
              index,
              label: item.label,
              status: 'done',
              cached: true,
              reused: false,
              attempt: 1,
              maxAttempts,
              retried: false,
              format: cached.format ?? null,
              originalBytes: item.buffer.length,
              finalBytes: cached.finalBytes ?? item.buffer.length,
              compressed: Boolean(cached.compressed),
            })
            continue
          }
        }

        let prepared = null
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          try {
            if (!prepared) {
              prepared = await preparePermanentImage(item.buffer, maxMaterialBytes, patch => {
                safeEmit(onProgress, { type: 'image', index, label: item.label, attempt, maxAttempts, ...patch })
              })
            }
            safeEmit(onProgress, {
              type: 'image',
              index,
              label: item.label,
              status: 'uploading',
              attempt,
              maxAttempts,
              format: prepared.format,
              originalBytes: prepared.originalBytes,
              finalBytes: prepared.finalBytes,
              compressed: prepared.compressed,
            })
            const uploaded = await uploadPermanentImage(token, prepared.payload, prepared.format, fetchImpl)
            results[index] = {
              ok: true,
              index,
              mediaId: uploaded.mediaId,
              cached: false,
              reused: false,
              compressed: prepared.compressed,
              format: prepared.format,
              finalBytes: prepared.finalBytes,
              cacheKey: item.cacheKey,
              cardKey: item.cardKey,
            }
            try {
              uploadedMaterialCache?.set?.(item.cacheKey, {
                mediaId: uploaded.mediaId,
                url: uploaded.url,
                format: prepared.format,
                originalBytes: prepared.originalBytes,
                finalBytes: prepared.finalBytes,
                compressed: prepared.compressed,
              })
            } catch {
              // 缓存写入异常不影响推送结果
            }
            safeEmit(onProgress, {
              type: 'image',
              index,
              label: item.label,
              status: 'done',
              cached: false,
              reused: false,
              attempt,
              maxAttempts,
              retried: attempt > 1,
              format: prepared.format,
              originalBytes: prepared.originalBytes,
              finalBytes: prepared.finalBytes,
              compressed: prepared.compressed,
            })
            break
          } catch (err) {
            if (attempt < maxAttempts && err?.retryable) {
              safeEmit(onProgress, {
                type: 'image',
                index,
                label: item.label,
                status: 'retrying',
                attempt: attempt + 1,
                maxAttempts,
                error: err.message,
              })
              const jitter = baseDelay > 0 ? Math.round(Math.random() * Math.min(250, baseDelay * 0.3)) : 0
              await sleep(baseDelay * attempt + jitter)
              continue
            }
            const retryNote = attempt > 1 ? `，已自动重试 ${attempt - 1} 次` : ''
            const finalError = `${err.message}${retryNote}`
            results[index] = { ok: false, index, error: finalError }
            safeEmit(onProgress, {
              type: 'image',
              index,
              label: item.label,
              status: 'failed',
              attempt,
              maxAttempts,
              error: finalError,
            })
            break
          }
        }
      }
    }

    await Promise.all(Array.from({ length: limit }, (_, idx) => worker(idx)))

    const firstFailed = results.find(r => !r?.ok)
    if (firstFailed) {
      throw Object.assign(
        new Error(`第 ${firstFailed.index + 1} 张卡片上传失败（${firstFailed.error}），其余已传素材已缓存，可直接重新推送。`),
        { status: 502 },
      )
    }
    return results
  }

  const targetMediaId = typeof existingMediaId === 'string' && existingMediaId.trim() ? existingMediaId.trim() : ''

  const writeDraftWithBatch = async (batch, { allowSelfHeal = true } = {}) => {
    safeEmit(onProgress, { type: 'stage', stage: 'draft' })
    const draftArticle = {
      article_type: 'newspic',
      title: resolvedTitle,
      ...(author ? { author } : {}),
      content: resolvedContent,
      need_open_comment: 1,
      only_fans_can_comment: 0,
      image_info: {
        image_list: batch.map(item => ({ image_media_id: item.mediaId })),
      },
    }

    if (targetMediaId) {
      try {
        await withTransientRetry(
          () => callWechat(`/cgi-bin/draft/update?access_token=${encodeURIComponent(token)}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ media_id: targetMediaId, index: 0, articles: draftArticle }),
          }, fetchImpl),
          {
            retries: imageRetries,
            retryDelayMs,
            canRetry: err => err?.errcode === -1 || Boolean(err?.retryable && !err?.errcode),
          },
        )
        return { mediaId: targetMediaId, updated: true, batch, warnings: [] }
      } catch (updateErr) {
        // 仅当微信明确返回 40007（invalid media_id：可能是原草稿已在后台被删/发布，或某张复用/缓存素材失效）时
        // 才继续向下探明；其他错误（如正文校验、权限、网络故障）直接报错，绝不静默新建重复草稿。
        if (updateErr?.errcode !== 40007) {
          throw updateErr
        }
      }
    }

    try {
      const data = await withTransientRetry(
        () => callWechat(`/cgi-bin/draft/add?access_token=${encodeURIComponent(token)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ articles: [draftArticle] }),
        }, fetchImpl),
        {
          retries: imageRetries,
          retryDelayMs,
          canRetry: err => err?.errcode === -1 || Boolean(err?.preSendConnectError),
        },
      )
      const fallbackWarnings = targetMediaId
        ? ['原贴图草稿已在公众号后台删除或发布，已为你新建一份贴图草稿。']
        : []
      return { mediaId: data.media_id, updated: false, batch, warnings: fallbackWarnings }
    } catch (err) {
      if (err?.errcode === 40007 && batch.some(item => item.reused)) {
        throw Object.assign(
          new Error('部分已复用的贴图永久素材已在公众号素材库失效，正在自动重新制版上传。'),
          { status: 409, errcode: 40007, code: 'NEWSPIC_REUSED_MEDIA_EXPIRED' },
        )
      }
      if (allowSelfHeal && err?.errcode === 40007 && batch.some(item => item.cached && item.cacheKey)) {
        for (const item of batch) {
          if (item.cached && item.cacheKey) {
            try { uploadedMaterialCache?.delete?.(item.cacheKey) } catch {}
          }
        }
        const freshBatch = await uploadBatch({ ignoreCache: true })
        return writeDraftWithBatch(freshBatch, { allowSelfHeal: false })
      }
      throw err
    }
  }

  const initialBatch = await uploadBatch({ ignoreCache: false })
  const outcome = await writeDraftWithBatch(initialBatch, { allowSelfHeal: true })
  const cachedCount = outcome.batch.filter(item => item.cached).length
  const reusedCount = outcome.batch.filter(item => item.reused).length
  const compressedCount = outcome.batch.filter(item => item.compressed).length
  const warnings = Array.isArray(outcome.warnings) ? [...outcome.warnings] : []
  const cardReceipts = outcome.batch
    .filter(item => item.cardKey && item.mediaId)
    .map(item => ({
      cardKey: item.cardKey,
      mediaId: item.mediaId,
      ...(item.format ? { format: item.format } : {}),
      ...(item.finalBytes ? { finalBytes: item.finalBytes } : {}),
      ...(item.compressed ? { compressed: true } : {}),
    }))

  safeEmit(onProgress, {
    type: 'done',
    mediaId: outcome.mediaId,
    updated: outcome.updated,
    cachedCount,
    reusedCount,
    compressedCount,
    textOnly,
    warnings: [...warnings],
  })
  return {
    mediaId: outcome.mediaId,
    updated: outcome.updated,
    cachedCount,
    reusedCount,
    compressedCount,
    textOnly,
    cardReceipts,
    warnings,
  }
}

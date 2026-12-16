import { createHash, createHmac } from 'node:crypto'
import { detectImageFormat, MAX_LOCAL_IMAGE } from './cloudinary.js'

const fail = (message, status = 502) => Object.assign(new Error(message), { status })
const sha256 = data => createHash('sha256').update(data).digest('hex')
const hmac = (key, data) => createHmac('sha256', key).update(data).digest()

export function r2Ready(config) {
  return Boolean(config?.accountId && config.accessKeyId && config.secretAccessKey && config.bucket && config.publicBaseUrl)
}

// 一篇文章一个目录，目录名就是文章 ID；不属于文章的图片（如人物参考照）放 shared/
function objectKey(articleId, name) {
  if (articleId != null && !/^[A-Za-z0-9_-]{1,80}$/.test(articleId)) throw fail('文章 ID 无效，无法确定 R2 目录。', 400)
  return `dsh-xiaoyue-write-flow/${articleId ?? 'shared'}/${name}`
}

function requireConfig(config, action) {
  if (!r2Ready(config)) throw fail(`请先在设置中配置 R2，再${action}。`, 400)
}

/**
 * 用 S3 SigV4 签名把一个对象 PUT 到 R2，返回 publicBaseUrl 下的公网地址。
 * @param {Buffer} body - 图片字节。
 * @param {string} key - 对象键（不以 / 开头）。
 * @param {string} type - Content-Type。
 */
async function put(body, key, type, config, fetchImpl, now = new Date()) {
  const { accountId, accessKeyId, secretAccessKey, bucket, publicBaseUrl } = config
  const host = `${accountId}.r2.cloudflarestorage.com`
  const path = `/${bucket}/${key}`
  const amzDate = now.toISOString().replace(/[-:]|\.\d{3}/g, '')
  const day = amzDate.slice(0, 8)
  const payloadHash = sha256(body)
  const headers = { 'content-type': type, host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate }
  const signed = Object.keys(headers).join(';')
  const canonical = ['PUT', path, '', ...Object.entries(headers).map(([k, v]) => `${k}:${v}`), '', signed, payloadHash].join('\n')
  const scope = `${day}/auto/s3/aws4_request`
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n')
  const signingKey = ['auto', 's3', 'aws4_request'].reduce(hmac, hmac(`AWS4${secretAccessKey}`, day))
  const signature = createHmac('sha256', signingKey).update(toSign).digest('hex')
  const { host: _host, ...sendHeaders } = headers
  const res = await fetchImpl(`https://${host}${path}`, {
    method: 'PUT',
    body,
    headers: { ...sendHeaders, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}` },
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
  })
  await res.body?.cancel().catch(() => {})
  if (res.status === 401 || res.status === 403) throw fail('R2 鉴权失败，请检查 Access Key ID、Secret Access Key 和 Bucket。')
  if (!res.ok) throw fail(`R2 上传失败（HTTP ${res.status}），请重试。`)
  return `${publicBaseUrl.replace(/\/+$/, '')}/${key}`
}

export async function uploadInlineImage(image, config, { articleId, assetId }, fetchImpl = fetch) {
  requireConfig(config, '插入正文插图')
  if (!Buffer.isBuffer(image) || image.toString('hex', 0, 8) !== '89504e470d0a1a0a') {
    throw fail('本机插图文件无效，请重新生成后再试。', 400)
  }
  const key = objectKey(articleId, `inline-${sha256(`${articleId}:${assetId}`)}.png`)
  return put(image, key, 'image/png', config, fetchImpl)
}

export async function uploadLocalImage(image, config, fetchImpl = fetch, { articleId } = {}) {
  requireConfig(config, '上传本地图片')
  if (!Buffer.isBuffer(image) || image.length > MAX_LOCAL_IMAGE) throw fail('本地图片不能超过 10 MB。', 400)
  const format = detectImageFormat(image)
  if (!format) throw fail('请选择 PNG、JPEG、GIF 或 WebP 图片。', 400)
  return put(image, objectKey(articleId, `local-${sha256(image)}.${format.ext}`), format.mimeType, config, fetchImpl)
}

// R2 不会替我们拉远程图，只能先下载飞书图片再上传。
async function transferOne(url, config, fetchImpl, articleId) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(20_000) })
  if (!res.ok) {
    await res.body?.cancel().catch(() => {})
    throw fail(`下载飞书图片失败（HTTP ${res.status}）。请从飞书重新复制 Markdown 后再试。`)
  }
  const length = Number(res.headers.get('content-length'))
  if (length > MAX_LOCAL_IMAGE) {
    await res.body?.cancel().catch(() => {})
    throw fail('飞书图片超过 10 MB，无法转存。')
  }
  const image = Buffer.from(await res.arrayBuffer())
  if (image.length > MAX_LOCAL_IMAGE) throw fail('飞书图片超过 10 MB，无法转存。')
  const format = detectImageFormat(image)
  if (!format) throw fail('飞书返回的不是可识别的图片，请重新复制 Markdown 后再试。')
  return put(image, objectKey(articleId, `feishu-${sha256(url)}.${format.ext}`), format.mimeType, config, fetchImpl)
}

export async function transferFeishuImages(urls, config, progress, fetchImpl = fetch, { articleId } = {}) {
  requireConfig(config, '重试图片转存')
  let next = 0
  const failures = []
  async function worker() {
    while (next < urls.length) {
      const index = next++
      let result
      try {
        result = await transferOne(urls[index], config, fetchImpl, articleId)
      } catch (error) {
        const detail = error.status === 502 || error.code === 'HOST_PERMISSION_REQUIRED' ? error.message : '连接飞书或 R2 失败或超时，请重试。'
        failures.push({ index, detail })
      }
      progress(urls[index], result)
    }
  }
  await Promise.all(Array.from({ length: Math.min(urls.length, 4) }, worker))
  const first = failures.sort((a, b) => a.index - b.index)[0]
  return first ? `第 ${first.index + 1} 张飞书图片转存失败：${first.detail}` : null
}


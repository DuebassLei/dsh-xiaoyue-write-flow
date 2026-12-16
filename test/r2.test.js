import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { test } from 'node:test'
import { imageHost, uploadLocalImage as hostUploadLocal } from '../src/image-host.js'
import { transferFeishuImages, uploadInlineImage, uploadLocalImage } from '../src/r2.js'

const CONFIG = {
  accountId: '0123456789abcdef0123456789abcdef',
  accessKeyId: 'r2-key',
  secretAccessKey: 'r2-secret',
  bucket: 'wechat-images',
  publicBaseUrl: 'https://img.example.com/',
}
const PNG = Buffer.from('89504e470d0a1a0a00000000', 'hex')
const sha = data => createHash('sha256').update(data).digest('hex')
const hmac = (key, data) => createHmac('sha256', key).update(data).digest()

// 照 AWS SigV4 文档独立重算一遍签名
function expectedAuth(url, init) {
  const { pathname, host } = new URL(url)
  const h = { 'content-type': init.headers['content-type'], host, 'x-amz-content-sha256': init.headers['x-amz-content-sha256'], 'x-amz-date': init.headers['x-amz-date'] }
  const day = h['x-amz-date'].slice(0, 8)
  const canonical = `PUT\n${pathname}\n\n${Object.entries(h).map(([k, v]) => `${k}:${v}\n`).join('')}\ncontent-type;host;x-amz-content-sha256;x-amz-date\n${h['x-amz-content-sha256']}`
  const scope = `${day}/auto/s3/aws4_request`
  const key = hmac(hmac(hmac(hmac('AWS4r2-secret', day), 'auto'), 's3'), 'aws4_request')
  const sig = createHmac('sha256', key).update(`AWS4-HMAC-SHA256\n${h['x-amz-date']}\n${scope}\n${sha(canonical)}`).digest('hex')
  return `AWS4-HMAC-SHA256 Credential=r2-key/${scope}, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=${sig}`
}

test('本地图片放进文章 ID 目录，按内容命名，签名正确，返回公开域名地址', async () => {
  let seen
  const url = await uploadLocalImage(PNG, CONFIG, async (target, init) => {
    seen = { target, init }
    return new Response(null, { status: 200 })
  }, { articleId: 'a_mxg8m7aahau' })
  const key = `dsh-xiaoyue-write-flow/a_mxg8m7aahau/local-${sha(PNG)}.png`
  assert.equal(url, `https://img.example.com/${key}`)
  assert.equal(seen.target, `https://${CONFIG.accountId}.r2.cloudflarestorage.com/wechat-images/${key}`)
  assert.equal(seen.init.method, 'PUT')
  assert.equal(seen.init.headers['content-type'], 'image/png')
  assert.equal(seen.init.headers['x-amz-content-sha256'], sha(PNG))
  assert.match(seen.init.headers['x-amz-date'], /^\d{8}T\d{6}Z$/)
  assert.equal(seen.init.headers.authorization, expectedAuth(seen.target, seen.init))
})

test('插图按文章和素材 id 命名，重传覆盖同一对象', async () => {
  const targets = []
  const fetchImpl = async target => { targets.push(target); return new Response(null, { status: 200 }) }
  await uploadInlineImage(PNG, CONFIG, { articleId: 'a', assetId: 'x' }, fetchImpl)
  await uploadInlineImage(PNG, CONFIG, { articleId: 'a', assetId: 'x' }, fetchImpl)
  assert.equal(targets[0], targets[1])
  assert.ok(targets[0].endsWith(`/dsh-xiaoyue-write-flow/a/inline-${sha('a:x')}.png`))
})

test('不属于文章的图片放 shared/，非法文章 ID 拒绝', async () => {
  const ok = async () => new Response(null, { status: 200 })
  assert.ok((await uploadLocalImage(PNG, CONFIG, ok)).startsWith('https://img.example.com/dsh-xiaoyue-write-flow/shared/local-'))
  await assert.rejects(uploadLocalImage(PNG, CONFIG, ok, { articleId: '../x' }), /文章 ID 无效/)
})

test('R2 鉴权失败和未配置给出明确报错', async () => {
  await assert.rejects(uploadLocalImage(PNG, CONFIG, async () => new Response(null, { status: 403 })), /R2 鉴权失败/)
  await assert.rejects(uploadLocalImage(PNG, { ...CONFIG, bucket: '' }, async () => assert.fail('不应请求')), /配置 R2/)
})

test('飞书图片先下载再上传，单张失败不影响其余', async () => {
  const urls = ['https://feishu/ok', 'https://feishu/bad']
  const done = new Map()
  const error = await transferFeishuImages(urls, CONFIG, (url, result) => done.set(url, result), async (target, init) => {
    if (target === 'https://feishu/ok') return new Response(PNG)
    if (target === 'https://feishu/bad') return new Response('nope', { status: 404 })
    assert.equal(init.method, 'PUT')
    return new Response(null, { status: 200 })
  }, { articleId: 'a_1' })
  assert.equal(done.get(urls[0]), `https://img.example.com/dsh-xiaoyue-write-flow/a_1/feishu-${sha(urls[0])}.png`)
  assert.equal(done.get(urls[1]), undefined)
  assert.match(error, /第 2 张.*HTTP 404/)
})

test('飞书图片转存保留 Chrome 未授权域名错误，不吞成超时提示', async () => {
  const origin = `https://${CONFIG.accountId}.r2.cloudflarestorage.com/*`
  const err = Object.assign(new Error(`需要授权访问 ${origin} 才能继续，请点击「授权访问该域名并重试」。`), {
    code: 'HOST_PERMISSION_REQUIRED',
    origin,
    status: 403,
  })
  const error = await transferFeishuImages(['https://feishu/a'], CONFIG, () => {}, async target => {
    if (target === 'https://feishu/a') return new Response(PNG)
    throw err
  }, { articleId: 'a_1' })
  assert.match(error, /第 1 张飞书图片转存失败：需要授权访问 https:\/\/.*\.r2\.cloudflarestorage\.com\/\*/)
})

test('imageHost 按设置选择图床，未配置完整时为 null', async () => {
  const cloudinary = { cloudName: 'demo', apiKey: 'k', apiSecret: 's' }
  assert.equal(imageHost({ cloudinary }).kind, 'cloudinary')
  assert.equal(imageHost({ cloudinary, imageHost: 'r2', r2: CONFIG }).kind, 'r2')
  assert.equal(imageHost({ cloudinary, imageHost: 'r2', r2: { ...CONFIG, accountId: '' } }), null)
  assert.equal(imageHost({}), null)
  await assert.rejects(hostUploadLocal(PNG, null, async () => assert.fail('不应请求')), /配置 Cloudinary/)
  const url = await hostUploadLocal(PNG, imageHost({ imageHost: 'r2', r2: CONFIG }), async () => new Response(null, { status: 200 }))
  assert.ok(url.startsWith('https://img.example.com/'))
})

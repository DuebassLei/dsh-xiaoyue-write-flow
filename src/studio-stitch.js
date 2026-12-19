// src/studio-stitch.js
// 竖条拼长图：把画室任务里已成功的图片按序号自上而下拼成一张 PNG（白底、水平居中）。
import { readStudioItemImage } from './studio-store.js'

const MAX_STITCH_PIXELS = 4096 * 3072
const httpError = (message, status = 400) => Object.assign(new Error(message), { status })

/** 把多张图片 Buffer 竖直接成一张 PNG。 */
export async function stitchStudioImages(buffers) {
  const list = Array.isArray(buffers) ? buffers.filter(b => Buffer.isBuffer(b) && b.length) : []
  if (!list.length) throw httpError('还没有可拼接的图片。', 400)
  const ops = await import('../dist/image-ops.mjs')
  let pages = []
  for (const buffer of list) {
    let decoded
    try { decoded = ops.decodeImage(buffer) } catch { throw httpError('有图片无法解析，不能拼长图。', 400) }
    pages.push(decoded)
  }
  let width = Math.max(...pages.map(p => p.width))
  let height = pages.reduce((sum, p) => sum + p.height, 0)
  if (!(width > 0) || !(height > 0)) throw httpError('拼出的长图尺寸超出处理上限。', 400)
  // 页面较多导致拼接后超出上限时，按同一比例缩小所有页再拼，原图文件不受影响。
  while (width * height > MAX_STITCH_PIXELS) {
    const factor = Math.sqrt(MAX_STITCH_PIXELS / (width * height)) * 0.995
    pages = pages.map(p => ops.resizeBilinear(p, Math.max(1, Math.floor(p.width * factor)), Math.max(1, Math.floor(p.height * factor))))
    const nextWidth = Math.max(...pages.map(p => p.width))
    const nextHeight = pages.reduce((sum, p) => sum + p.height, 0)
    if (nextWidth >= width && nextHeight >= height) throw httpError('拼出的长图尺寸超出处理上限。', 400)
    width = nextWidth
    height = nextHeight
  }
  const data = Buffer.alloc(width * height * 4, 0xff)
  let y0 = 0
  for (const page of pages) {
    const x0 = Math.floor((width - page.width) / 2)
    const rowBytes = page.width * 4
    for (let y = 0; y < page.height; y += 1) {
      const srcStart = y * rowBytes
      const dstStart = ((y0 + y) * width + x0) * 4
      page.data.copy(data, dstStart, srcStart, srcStart + rowBytes)
    }
    y0 += page.height
  }
  const buffer = ops.encodeImage({ width, height, data }, 'png', 92)
  return {
    buffer,
    width,
    height,
    count: pages.length,
    pages: pages.map(p => ({ width: p.width, height: p.height })),
  }
}

/** 读取 job 中所有成功图片并拼接；不修改任何原图文件。 */
export async function stitchStudioJob(root, job) {
  const items = [...(job?.items ?? [])]
    .filter(it => it && it.status === 'succeeded' && it.file)
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
  if (!items.length) throw httpError('还没有可拼接的图片。', 400)
  const buffers = []
  for (const item of items) {
    try {
      const img = await readStudioItemImage(root, job.id, item.id, job)
      buffers.push(img.buffer)
    } catch { /* 跳过缺失文件 */ }
  }
  if (!buffers.length) throw httpError('还没有可拼接的图片。', 400)
  const result = await stitchStudioImages(buffers)
  return {
    ...result,
    jobId: job.id,
    mimeType: 'image/png',
    filename: `studio-${job.id.slice(0, 8)}-long.png`,
  }
}

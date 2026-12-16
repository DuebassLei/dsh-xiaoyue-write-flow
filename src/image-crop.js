import jpeg from 'jpeg-js'
import { PNG } from 'pngjs'
import { jpegDimensions, pngDimensions } from './image-meta.js'

const MAX_PIXELS = 4700 * 2000

const clamp01 = value => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0.5))

// 47:20 = 公众号封面 2.35:1。尺寸闸在完整解码前执行，避免异常图片占用过多内存。
export function cropCover(image, format, { offsetX = 0.5, offsetY = 0.5 } = {}) {
  const dimensions = format === 'jpeg' ? jpegDimensions(image) : pngDimensions(image)
  if (!dimensions) throw new Error('Invalid image dimensions')
  const { width, height } = dimensions
  const units = Math.min(Math.floor(width / 47), Math.floor(height / 20))
  if (!units || units > 100 || width * height > MAX_PIXELS) throw new Error('Invalid image dimensions')
  const decoded = format === 'jpeg' ? jpeg.decode(image) : PNG.sync.read(image)
  const { data } = decoded
  const cropWidth = units * 47
  const cropHeight = units * 20
  if (cropWidth === width && cropHeight === height) return image
  const ox = clamp01(offsetX)
  const oy = clamp01(offsetY)
  const left = ox === 0.5 ? Math.floor((width - cropWidth) / 2) : Math.round((width - cropWidth) * ox)
  const top = oy === 0.5 ? Math.floor((height - cropHeight) / 2) : Math.round((height - cropHeight) * oy)
  const out = Buffer.alloc(cropWidth * cropHeight * 4)
  const pixels = Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  for (let y = 0; y < cropHeight; y++) {
    const start = ((top + y) * width + left) * 4
    pixels.copy(out, y * cropWidth * 4, start, start + cropWidth * 4)
  }
  return format === 'jpeg'
    ? jpeg.encode({ data: out, width: cropWidth, height: cropHeight }, 90).data
    : PNG.sync.write({ data: out, width: cropWidth, height: cropHeight })
}

export function normalizeImageFormat(image, targetFormat) {
  if (!Buffer.isBuffer(image) || image.length < 8) throw new Error('Invalid image format')
  const isPng = image.toString('hex', 0, 8) === '89504e470d0a1a0a'
  const isJpeg = image.toString('hex', 0, 3) === 'ffd8ff'
  if (!isPng && !isJpeg) throw new Error('Invalid image format')
  const sourceFormat = isPng ? 'png' : 'jpeg'
  if (sourceFormat === targetFormat) return image
  const dimensions = isJpeg ? jpegDimensions(image) : pngDimensions(image)
  if (!dimensions || !dimensions.width || !dimensions.height || dimensions.width * dimensions.height > MAX_PIXELS) {
    throw new Error('Invalid image dimensions')
  }
  const decoded = isJpeg ? jpeg.decode(image) : PNG.sync.read(image)
  const data = Buffer.isBuffer(decoded.data)
    ? decoded.data
    : Buffer.from(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength)
  return targetFormat === 'jpeg'
    ? jpeg.encode({ data, width: decoded.width, height: decoded.height }, 90).data
    : PNG.sync.write({ data, width: decoded.width, height: decoded.height })
}

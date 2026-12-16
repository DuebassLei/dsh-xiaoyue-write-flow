// src/image-meta.js
// 只读文件头的图片格式与尺寸解析，不解码像素，不依赖 pngjs/jpeg-js。
const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

export function pngDimensions(image) {
  if (image.length < 24 || image.toString('hex', 0, 8) !== '89504e470d0a1a0a' || image.toString('ascii', 12, 16) !== 'IHDR') return null
  return { width: image.readUInt32BE(16), height: image.readUInt32BE(20) }
}

export function jpegDimensions(image) {
  if (image.length < 4 || image[0] !== 0xff || image[1] !== 0xd8) return null
  let offset = 2
  while (offset + 3 < image.length) {
    if (image[offset] !== 0xff) return null
    while (offset < image.length && image[offset] === 0xff) offset++
    const marker = image[offset++]
    if (marker === 0xda || marker === 0xd9) return null
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > image.length) return null
    const length = image.readUInt16BE(offset)
    if (length < 2 || offset + length > image.length) return null
    if (SOF_MARKERS.has(marker)) {
      if (length < 7) return null
      return { width: image.readUInt16BE(offset + 5), height: image.readUInt16BE(offset + 3) }
    }
    offset += length
  }
  return null
}

export function detectImageFormat(image) {
  if (!Buffer.isBuffer(image) || image.length < 8) return null
  if (image.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'png'
  if (image.toString('hex', 0, 3) === 'ffd8ff') return 'jpeg'
  return null
}

export function imageDimensions(image) {
  const format = detectImageFormat(image)
  const dims = format === 'png' ? pngDimensions(image) : format === 'jpeg' ? jpegDimensions(image) : null
  return dims ? { format, ...dims } : null
}

export const PAGE_WIDTH = 1200
export const PAGE_HEIGHT = 1500

export function missingPictures(items) {
  return items.flatMap((item, i) => item?.status === 'succeeded' && item.file ? [] : [i + 1])
}

const segmenter = typeof Intl.Segmenter === 'function' && new Intl.Segmenter('zh', { granularity: 'grapheme' })

function wrap(text, measure) {
  const lines = []
  for (const paragraph of text.split(/\r\n?|\n/)) {
    let line = ''
    const chars = segmenter ? segmenter.segment(paragraph) : paragraph
    for (const part of chars) {
      const char = part.segment ?? part
      if (line && measure(line + char) > PAGE_WIDTH - 200) {
        lines.push(line)
        line = ''
      }
      line += char
    }
    lines.push(line)
  }
  return lines
}

// Each turn is one illustration. Wrap before splitting into leaves so no glyph straddles the fold.
export function bookTurns(items, title, size, measure) {
  const cover = wrap(title, text => measure(text, 84))
  const turns = [{ cover: true, index: 0, leaves: [cover] }]
  const rows = Math.floor(540 / (size * 1.5))
  let number = 1
  items.forEach((item, index) => {
    const lines = wrap(item.text || '', text => measure(text, size))
    const columns = item.spread ? 2 : 1
    for (let start = 0; start < lines.length; start += rows * columns) {
      const chunk = lines.slice(start, start + rows * columns)
      const middle = Math.ceil(chunk.length / columns)
      const leaves = item.spread ? [chunk.slice(0, middle), chunk.slice(middle)] : [chunk]
      turns.push({ index, leaves, number })
      number += columns
    }
  })
  return turns
}

// The object table is byte-addressed. Keep JPEG blobs binary, and PDF syntax ASCII only.
export function bookPdf(images) {
  if (!images.length) throw new Error('绘本没有可导出的页面')
  const parts = ['%PDF-1.4\n%', new Uint8Array([226, 227, 207, 211]), '\n']
  let offset = new Blob(parts).size
  const offsets = [0]
  function object(...body) {
    const id = offsets.length
    offsets.push(offset)
    const blob = new Blob([`${id} 0 obj\n`, ...body, '\nendobj\n'])
    parts.push(blob)
    offset += blob.size
  }
  object('<< /Type /Catalog /Pages 2 0 R >>')
  const kids = images.map((_, i) => `${3 + i * 3} 0 R`).join(' ')
  object(`<< /Type /Pages /Count ${images.length} /Kids [${kids}] >>`)
  for (const image of images) {
    if (!image?.size || image.type !== 'image/jpeg') throw new Error('页面图像编码失败')
    const id = offsets.length
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 600] /Resources << /XObject << /Pic ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`)
    const draw = 'q\n480 0 0 600 0 0 cm\n/Pic Do\nQ\n'
    object(`<< /Length ${draw.length} >>\nstream\n${draw}endstream`)
    object(`<< /Type /XObject /Subtype /Image /Width ${PAGE_WIDTH} /Height ${PAGE_HEIGHT} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.size} >>\nstream\n`, image, '\nendstream')
  }
  // PDF 规范要求每条 xref 恰好 20 字节；用 \r\n 作为两字节行尾，避免行尾空格在源码和打包产物里留下尾随空白。
  parts.push('xref\n0 ' + offsets.length + '\n0000000000 65535 f\r\n')
  for (const address of offsets.slice(1)) parts.push(String(address).padStart(10, '0') + ' 00000 n\r\n')
  parts.push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`)
  return new Blob(parts, { type: 'application/pdf' })
}

// 把知识库 Markdown 转成最小可用的 Word 文档（.docx / OOXML），不依赖第三方库。
import { createZip } from './zip.js'
import { parseInline, parseKnowledgeMarkdown } from './knowledge-markdown.js'
import { detectImageType, isKnowledgeAssetName, readKnowledgeAsset } from './knowledge-store.js'

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const WP_NS = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const PIC_NS = 'http://schemas.openxmlformats.org/drawingml/2006/picture'
const REL_PREFIX = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const EMU_PER_PX = 9525
const MAX_IMAGE_WIDTH_PX = 528
const TABLE_WIDTH = 9000

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

function escapeXml(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function assetNameFromUrl(raw) {
  try {
    const url = new URL(String(raw ?? ''), 'http://local/')
    if (!/\/knowledge\/asset\/?$/.test(url.pathname)) return null
    const name = url.searchParams.get('name') ?? ''
    return isKnowledgeAssetName(name) ? name : null
  } catch {
    return null
  }
}

function imageSize(buffer, ext) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  try {
    if (ext === 'png' && bytes.length >= 24) {
      return { width: view.getUint32(16), height: view.getUint32(20) }
    }
    if (ext === 'gif' && bytes.length >= 10) {
      return { width: view.getUint16(6, true), height: view.getUint16(8, true) }
    }
    if (ext === 'jpg') {
      let i = 2
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) { i += 1; continue }
        const marker = bytes[i + 1]
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { width: view.getUint16(i + 7), height: view.getUint16(i + 5) }
        }
        if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue }
        const length = view.getUint16(i + 2)
        i += 2 + length
      }
    }
    if (ext === 'webp' && bytes.length >= 30) {
      const chunk = Buffer.from(bytes.subarray(12, 16)).toString('ascii')
      if (chunk === 'VP8X') {
        const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16))
        const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16))
        return { width, height }
      }
      if (chunk === 'VP8 ') {
        return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
      }
      if (chunk === 'VP8L') {
        const bits = view.getUint32(21, true)
        return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
      }
    }
  } catch {
    // 图片头损坏时退回默认尺寸
  }
  return null
}

function mediaContentType(ext) {
  return ext === 'jpg' ? 'image/jpeg' : `image/${ext}`
}

const STYLES_XML = `${XML_DECL}
<w:styles xmlns:w="${W_NS}">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei" w:cs="Calibri"/><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="320" w:after="160"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="260" w:after="140"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="220" w:after="120"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="100"/><w:outlineLvl w:val="3"/></w:pPr><w:rPr><w:b/><w:sz w:val="23"/><w:szCs w:val="23"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading5"><w:name w:val="heading 5"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="4"/></w:pPr><w:rPr><w:b/><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading6"><w:name w:val="heading 6"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="5"/></w:pPr><w:rPr><w:b/><w:color w:val="5B6470"/><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F5F6F8"/><w:spacing w:before="80" w:after="160" w:line="260" w:lineRule="auto"/><w:ind w:left="140" w:right="140"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>
</w:styles>`

export async function buildKnowledgeDocx({ markdown, store }) {
  const blocks = parseKnowledgeMarkdown(markdown)
  const rels = [{ id: 'rId1', type: `${REL_PREFIX}/styles`, target: 'styles.xml', external: false }]
  const media = []
  const imageCache = new Map()
  let relSeq = 1
  let docPrId = 1

  function addRel(type, target, external = false) {
    const id = `rId${++relSeq}`
    rels.push({ id, type, target, external })
    return id
  }

  function run(text, rPr = '') {
    return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`
  }

  function styleRPr(fmt = {}) {
    let rPr = ''
    if (fmt.code) rPr += '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>'
    if (fmt.bold) rPr += '<w:b/>'
    if (fmt.italic) rPr += '<w:i/>'
    if (fmt.strike) rPr += '<w:strike/>'
    if (fmt.code) rPr += '<w:color w:val="B8395B"/><w:shd w:val="clear" w:color="auto" w:fill="F2F3F5"/>'
    else if (fmt.link) rPr += '<w:color w:val="2563EB"/><w:u w:val="single"/>'
    else if (fmt.quote) rPr += '<w:color w:val="5B6470"/>'
    else if (fmt.muted) rPr += '<w:color w:val="8A8F98"/>'
    return rPr
  }

  async function imageRun(token, fmt) {
    const name = assetNameFromUrl(token.url)
    if (!name) return run(token.alt ? `[图片：${token.alt}]` : '[图片]', styleRPr({ ...fmt, muted: true }))
    let entry = imageCache.get(name)
    if (entry === undefined) {
      try {
        const data = await readKnowledgeAsset(store, name)
        const type = detectImageType(data)
        if (!type) throw Object.assign(new Error('unsupported'), { status: 400 })
        const index = media.length + 1
        const fileName = `image${index}.${type.ext}`
        const size = imageSize(data, type.ext) ?? { width: 640, height: 480 }
        const rid = addRel(`${REL_PREFIX}/image`, `media/${fileName}`)
        media.push({ name: `word/media/${fileName}`, data, contentType: mediaContentType(type.ext) })
        entry = { rid, width: size.width, height: size.height, fileName }
      } catch {
        entry = null
      }
      imageCache.set(name, entry)
    }
    if (!entry) return run(token.alt ? `[图片：${token.alt}]` : '[图片]', styleRPr({ ...fmt, muted: true }))
    let width = entry.width
    let height = entry.height
    if (!width || !height) { width = 640; height = 480 }
    if (width > MAX_IMAGE_WIDTH_PX) {
      height = Math.round(height * (MAX_IMAGE_WIDTH_PX / width))
      width = MAX_IMAGE_WIDTH_PX
    }
    const cx = Math.round(width * EMU_PER_PX)
    const cy = Math.round(height * EMU_PER_PX)
    const id = docPrId++
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="${PIC_NS}"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${escapeXml(entry.fileName)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${entry.rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  }

  async function inlineRuns(tokens, fmt = {}) {
    let out = ''
    for (const token of tokens) {
      switch (token.type) {
        case 'text':
          out += run(token.value, styleRPr(fmt))
          break
        case 'break':
          out += '<w:r><w:br/></w:r>'
          break
        case 'code':
          out += run(token.value, styleRPr({ ...fmt, code: true }))
          break
        case 'strong':
          out += await inlineRuns(token.children, { ...fmt, bold: true })
          break
        case 'em':
          out += await inlineRuns(token.children, { ...fmt, italic: true })
          break
        case 'strike':
          out += await inlineRuns(token.children, { ...fmt, strike: true })
          break
        case 'link': {
          const inner = await inlineRuns(token.children, { ...fmt, link: true })
          if (/^https?:|^mailto:/i.test(token.url ?? '')) {
            const rid = addRel(`${REL_PREFIX}/hyperlink`, token.url, true)
            out += `<w:hyperlink r:id="${rid}" w:history="1">${inner}</w:hyperlink>`
          } else {
            out += inner
          }
          break
        }
        case 'image':
          out += await imageRun(token, fmt)
          break
        default:
          break
      }
    }
    return out
  }

  function paragraph(runs, { style, indent = 0, align, quote = false, keepNext = false, spacingAfter } = {}) {
    let pPr = ''
    if (style) pPr += `<w:pStyle w:val="${style}"/>`
    if (keepNext) pPr += '<w:keepNext/>'
    if (quote) pPr += '<w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="C9CED6"/></w:pBdr>'
    if (indent) pPr += `<w:ind w:left="${indent}"/>`
    if (spacingAfter !== undefined) pPr += `<w:spacing w:after="${spacingAfter}"/>`
    if (align === 'center') pPr += '<w:jc w:val="center"/>'
    else if (align === 'right') pPr += '<w:jc w:val="right"/>'
    return `<w:p><w:pPr>${pPr}</w:pPr>${runs}</w:p>`
  }

  async function tableCell(text, width, align, bold, fill) {
    const xml = await inlineRuns(parseInline(text ?? ''), { bold })
    let pPr = ''
    if (align === 'center') pPr += '<w:jc w:val="center"/>'
    else if (align === 'right') pPr += '<w:jc w:val="right"/>'
    const shading = fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ''
    return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${shading}</w:tcPr><w:p><w:pPr><w:spacing w:after="0" w:line="280" w:lineRule="auto"/>${pPr}</w:pPr>${xml}</w:p></w:tc>`
  }

  async function renderTable(block) {
    const columns = Math.max(block.header.length, ...block.rows.map(row => row.length), 1)
    const width = Math.floor(TABLE_WIDTH / columns)
    const borderXml = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map(side => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="D5DAE2"/>`)
      .join('')
    let rows = '<w:tr>'
    for (let index = 0; index < columns; index += 1) {
      rows += await tableCell(block.header[index] ?? '', width, block.align[index], true, 'F3F5F8')
    }
    rows += '</w:tr>'
    for (const row of block.rows) {
      rows += '<w:tr>'
      for (let index = 0; index < columns; index += 1) {
        rows += await tableCell(row[index] ?? '', width, block.align[index], false, '')
      }
      rows += '</w:tr>'
    }
    return `<w:tbl><w:tblPr><w:tblW w:w="${TABLE_WIDTH}" w:type="dxa"/><w:tblBorders>${borderXml}</w:tblBorders><w:tblCellMar><w:top w:w="80" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${Array.from({ length: columns }, () => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${rows}</w:tbl><w:p><w:pPr><w:spacing w:after="60" w:line="240" w:lineRule="auto"/></w:pPr></w:p>`
  }

  async function renderListItems(items, ctx) {
    let out = ''
    for (const item of items) {
      const prefix = item.checked !== null
        ? (item.checked ? '☑ ' : '☐ ')
        : item.ordered ? `${item.number ?? 1}. ` : ((ctx.listDepth ?? 0) > 0 ? '◦ ' : '• ')
      const fmt = ctx.quote ? { quote: true } : {}
      const content = await inlineRuns(parseInline(item.text), fmt)
      out += paragraph(run(prefix, styleRPr(fmt)) + content, {
        indent: 360 * ((ctx.listDepth ?? 0) + 1),
        quote: Boolean(ctx.quote),
      })
      if (item.children?.length) {
        out += await renderListItems(item.children, { ...ctx, listDepth: (ctx.listDepth ?? 0) + 1 })
      }
    }
    return out
  }

  async function renderBlocks(list, ctx = {}) {
    let out = ''
    for (const block of list) out += await renderBlock(block, ctx)
    return out
  }

  async function renderBlock(block, ctx) {
    switch (block.type) {
      case 'heading': {
        const level = Math.min(Math.max(Number(block.level) || 1, 1), 6)
        const fmt = ctx.quote ? { quote: true } : {}
        return paragraph(await inlineRuns(parseInline(block.text), fmt), { style: `Heading${level}` })
      }
      case 'paragraph': {
        const tokens = parseInline(block.text)
        const onlyImages = tokens.length > 0 && tokens.every(token => token.type === 'image' || (token.type === 'text' && !token.value.trim()))
        const fmt = ctx.quote ? { quote: true } : {}
        return paragraph(await inlineRuns(tokens, fmt), {
          quote: Boolean(ctx.quote),
          align: onlyImages ? 'center' : undefined,
          indent: ctx.indent,
        })
      }
      case 'code': {
        const lines = String(block.text ?? '').split('\n')
        const rPr = '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/><w:szCs w:val="19"/>'
        const runs = lines.map(line => run(line, rPr)).join('<w:r><w:br/></w:r>')
        return paragraph(runs, { style: 'CodeBlock' })
      }
      case 'quote':
        return renderBlocks(block.blocks ?? [], { ...ctx, quote: true })
      case 'list':
        return renderListItems(block.items ?? [], { ...ctx, listDepth: 0 })
      case 'table':
        return renderTable(block)
      case 'hr':
        return `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CBD2DC"/></w:pBdr><w:spacing w:after="160"/></w:pPr></w:p>`
      default:
        return ''
    }
  }

  const body = await renderBlocks(blocks)
  const documentXml = `${XML_DECL}
<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}" xmlns:wp="${WP_NS}" xmlns:a="${A_NS}" xmlns:pic="${PIC_NS}"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:body></w:document>`

  const relItems = rels.map(rel => `<Relationship Id="${rel.id}" Type="${escapeXml(rel.type)}" Target="${escapeXml(rel.target)}"${rel.external ? ' TargetMode="External"' : ''}/>`).join('')
  const documentRels = `${XML_DECL}\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relItems}</Relationships>`

  const rootRels = `${XML_DECL}\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL_PREFIX}/officeDocument" Target="word/document.xml"/></Relationships>`

  const extensions = [...new Set(['rels', 'xml', ...media.map(item => item.name.split('.').pop())])]
  const defaults = extensions.map(ext => {
    const contentType = ext === 'rels' ? 'application/vnd.openxmlformats-package.relationships+xml'
      : ext === 'xml' ? 'application/xml'
        : mediaContentType(ext)
    return `<Default Extension="${ext}" ContentType="${contentType}"/>`
  }).join('')
  const contentTypes = `${XML_DECL}\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${defaults}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`

  const encoder = new TextEncoder()
  const files = [
    { name: '[Content_Types].xml', data: encoder.encode(contentTypes) },
    { name: '_rels/.rels', data: encoder.encode(rootRels) },
    { name: 'word/document.xml', data: encoder.encode(documentXml) },
    { name: 'word/styles.xml', data: encoder.encode(STYLES_XML) },
    { name: 'word/_rels/document.xml.rels', data: encoder.encode(documentRels) },
    ...media.map(item => ({ name: item.name, data: item.data })),
  ]
  return createZip(files)
}

// 画室测试共用夹具：最小资源包、图片字节与 mock fetch（仅测试使用，不会被打包）。
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import jpeg from 'jpeg-js'
import { PNG } from 'pngjs'

export async function makeTempRoot(prefix = 'studio-test-') {
  return mkdtemp(join(tmpdir(), prefix))
}

export async function makeTempDir(prefix = 'studio-test-') {
  return mkdtemp(join(tmpdir(), prefix))
}

export function makeWebp(size = 32) {
  const total = Math.max(size, 16)
  const buf = Buffer.alloc(total, 0)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(total - 8, 4)
  buf.write('WEBP', 8, 'ascii')
  buf.write('VP8 ', 12, 'ascii')
  buf.writeUInt32LE(total - 20, 16)
  return buf
}

// 1x1 透明 PNG（合法、可被 pngjs 解析）。
export const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
export const TINY_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9])
export const TINY_WEBP = makeWebp(24)

export function makePng(width, height, { color = [0x33, 0x66, 0x99] } = {}) {
  const w = Math.max(1, Math.round(Number(width) || 1))
  const h = Math.max(1, Math.round(Number(height) || 1))
  if (w === 1 && h === 1 && !color) return TINY_PNG
  const png = new PNG({ width: w, height: h })
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = (y * w + x) * 4
      png.data[idx] = color[0]
      png.data[idx + 1] = color[1]
      png.data[idx + 2] = color[2]
      png.data[idx + 3] = 255
    }
  }
  return PNG.sync.write(png)
}

export function makeJpeg(width, height, { color = [0x33, 0x66, 0x99], quality = 92 } = {}) {
  const w = Math.max(1, Math.round(Number(width) || 1))
  const h = Math.max(1, Math.round(Number(height) || 1))
  const data = Buffer.alloc(w * h * 4)
  for (let i = 0; i < w * h; i += 1) {
    data[i * 4] = color[0]
    data[i * 4 + 1] = color[1]
    data[i * 4 + 2] = color[2]
    data[i * 4 + 3] = 255
  }
  return jpeg.encode({ data, width: w, height: h }, quality).data
}

export const FIXTURE_PACK = {
  version: { version: 'test-1' },
  attribution: { name: 'handraw-style (test fixture)', url: 'https://github.com/yang0/handraw-style' },
  styles: [
    { id: 'FA-001', generation_name: '极简手绘', reference: '作者甲', traits: '极简手绘风格，细线条' },
    { id: 'FB-002', generation_name: '厚涂写实', reference: '作者乙', traits: '厚涂写实风格，强光影' },
  ],
  layouts: [
    { id: 'SC-001', name: '摄影图', name_en: 'Photo', category: '摄影', image: 'https://example.invalid/images/layouts/SC-001/preview.webp', prompt_zh: '真实摄影画面，自然光', prompt_en: 'photographic scene, natural light', keywords: ['摄影'] },
    { id: 'SC-021', name: '纯画面', name_en: 'Pure', category: '基础', image: 'https://example.invalid/images/layouts/SC-021/preview.webp', prompt_zh: '纯画面，无文字', prompt_en: 'pure image, no text', keywords: [] },
    { id: 'EC-001', name: '电商主图', name_en: 'Ecommerce', category: '电商', image: 'https://example.invalid/images/layouts/EC-001/preview.webp', prompt_zh: '电商主图，突出卖点', prompt_en: 'ecommerce hero image', keywords: [] },
    { id: 'SB-001', name: '四格漫画', name_en: 'Comic', category: '漫画', image: 'https://example.invalid/images/layouts/SB-001/preview.webp', prompt_zh: '漫画分镜，清晰气泡', prompt_en: 'comic panel with bubbles', keywords: [] },
  ],
  colors: [
    { id: 'C-01', category_zh: '红色系', name_zh: '赤红', name_en: 'Crimson', prompt_zh: '主题色为赤红', prompt_en: 'crimson theme' },
    { id: 'C-02', category_zh: '蓝色系', name_zh: '靛蓝', name_en: 'Indigo', prompt_zh: '主题色为靛蓝', prompt_en: 'indigo theme' },
  ],
  tones: [
    { id: 'T-01', category_zh: '影调', name_zh: '清透', name_en: 'Clear', desc_zh: '清透明亮的影调', desc_en: 'clear airy tone' },
  ],
  capabilities: {
    models: {
      'ark:default': { reference_limit: 4 },
    },
  },
  alias: { 'FA-1': 'FA-001' },
}

/** 在默认的 handraw-style 结构下写出一个本地资源包目录，返回目录路径。 */
export async function writeFixturePack(baseDir, { images = true, overrides = {} } = {}) {
  const refs = join(baseDir, 'skills', 'handdraw-style-prompter', 'references')
  await mkdir(join(refs, 'layouts'), { recursive: true })
  const data = { ...FIXTURE_PACK, ...overrides }
  await writeFile(join(refs, 'styles.json'), JSON.stringify(data.styles))
  await writeFile(join(refs, 'layouts.json'), JSON.stringify(data.layouts))
  await writeFile(join(refs, 'colors.json'), JSON.stringify(data.colors))
  await writeFile(join(refs, 'tones.json'), JSON.stringify(data.tones))
  if (data.alias) await writeFile(join(refs, 'style_alias_map.json'), JSON.stringify(data.alias))
  if (data.capabilities) await writeFile(join(refs, 'model_capabilities.json'), JSON.stringify(data.capabilities))
  if (data.attribution) await writeFile(join(refs, 'attribution.json'), JSON.stringify(data.attribution))
  if (data.version) await writeFile(join(refs, 'version.json'), JSON.stringify(data.version))
  for (const layout of data.layouts) await writeFile(join(refs, 'layouts', `${layout.id}.md`), `<!-- zh -->\n${layout.prompt_zh}\n<!-- en -->\n${layout.prompt_en}\n`)
  if (images) {
    const imagesDir = join(baseDir, 'images')
    await mkdir(join(imagesDir, 'individual', 'FA'), { recursive: true })
    await mkdir(join(imagesDir, 'individual', 'FB'), { recursive: true })
    await mkdir(join(imagesDir, 'colors'), { recursive: true })
    await mkdir(join(imagesDir, 'tones'), { recursive: true })
    await mkdir(join(imagesDir, 'layouts', 'SC-001'), { recursive: true })
    await mkdir(join(imagesDir, 'layouts', 'SC-021'), { recursive: true })
    await mkdir(join(imagesDir, 'layouts', 'EC-001'), { recursive: true })
    await mkdir(join(imagesDir, 'layouts', 'SB-001'), { recursive: true })
    await writeFile(join(imagesDir, 'individual', 'FA', 'FA-001.webp'), makeWebp(40))
    await writeFile(join(imagesDir, 'individual', 'FB', 'FB-002.webp'), makeWebp(44))
    await writeFile(join(imagesDir, 'colors', 'C-01.webp'), makeWebp(48))
    await writeFile(join(imagesDir, 'tones', 'T-01.webp'), makeWebp(52))
    for (const id of ['SC-001', 'SC-021', 'EC-001', 'SB-001']) await writeFile(join(imagesDir, 'layouts', id, 'preview.webp'), makeWebp(56))
  }
  return baseDir
}

/** 模拟官方资源（GitHub/Gitee raw）的文本内容。 */
export function packTextFiles() {
  const files = {
    'version.json': JSON.stringify(FIXTURE_PACK.version),
    'styles.json': JSON.stringify(FIXTURE_PACK.styles),
    'layouts.json': JSON.stringify(FIXTURE_PACK.layouts),
    'colors.json': JSON.stringify(FIXTURE_PACK.colors),
    'tones.json': JSON.stringify(FIXTURE_PACK.tones),
    'model_capabilities.json': JSON.stringify(FIXTURE_PACK.capabilities),
    'style_alias_map.json': JSON.stringify(FIXTURE_PACK.alias),
    'attribution.json': JSON.stringify(FIXTURE_PACK.attribution),
  }
  for (const layout of FIXTURE_PACK.layouts) files[`layouts/${layout.id}.md`] = `<!-- zh -->\n${layout.prompt_zh}\n<!-- en -->\n${layout.prompt_en}\n`
  return files
}

/** 按 URL 后缀匹配资源文件（用于 mock syncPack 的 fetch）。 */
export function makePackFetch({ fail = false, failHosts = [], files = null, imageBuffer = null } = {}) {
  const map = files ?? packTextFiles()
  return async (url) => {
    const raw = String(url)
    if (fail || failHosts.some(host => raw.includes(host))) return new Response('down', { status: 503 })
    if (raw.includes('/images/')) {
      const buf = imageBuffer ?? makeWebp(64)
      return new Response(buf, { status: 200, headers: { 'content-type': 'image/webp' } })
    }
    const refsIdx = raw.indexOf('/references/')
    const rel = refsIdx >= 0 ? raw.slice(refsIdx + '/references/'.length) : raw.split('/').pop()
    if (Object.prototype.hasOwnProperty.call(map, rel)) {
      return new Response(map[rel], { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response('not found', { status: 404 })
  }
}

/** 构造伪造生图 provider 响应，并记录每次请求。 */
export function makeImageFetch({ handler } = {}) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    let body = null
    try { body = init.body ? JSON.parse(init.body) : null } catch { body = init.body }
    const record = { url: String(url), method: init.method || 'GET', headers: init.headers || {}, body }
    calls.push(record)
    if (handler) {
      const res = await handler(record, calls.length)
      if (res) return res
    }
    // 默认返回一张 1x1 PNG 的 data URL（openai-compatible 风格）。
    return new Response(JSON.stringify({ data: [{ b64_json: TINY_PNG.toString('base64') }] }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  fetchImpl.calls = calls
  return fetchImpl
}

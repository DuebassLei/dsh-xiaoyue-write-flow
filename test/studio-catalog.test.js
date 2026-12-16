import assert from 'node:assert/strict'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  STUDIO_PACK_SOURCES,
  canonicalStyleId,
  loadCatalog,
  offlineCatalog,
  packCounts,
  readPackImage,
  resolvePack,
  resolvePackImagePath,
  resolveStudioColor,
  resolveStudioLayout,
  resolveStudioStyle,
  resolveStudioTone,
  studioCacheRoot,
  studioCatalogView,
  syncPack,
} from '../src/studio-catalog.js'
import { FIXTURE_PACK, makePackFetch, makeTempDir, makeTempRoot, makeWebp, writeFixturePack } from './studio-fixtures.mjs'

test('资源层：无本地目录无缓存时为离线兜底', async () => {
  const root = await makeTempRoot()
  const located = await resolvePack({ root })
  assert.equal(located.source, 'offline')
  assert.equal(located.pack, null)
  const catalog = await loadCatalog({ root })
  assert.equal(catalog.ready, false)
  assert.equal(catalog.source, 'offline')
  assert.deepEqual(packCounts(catalog), { styles: 0, layouts: 0, colors: 0, tones: 0 })
  assert.deepEqual(offlineCatalog().styles, [])
})

test('资源层：配置本地目录时优先读取本地资源包（settings.studio.packDir / HANDRAW_PACK_DIR）', async () => {
  const root = await makeTempRoot()
  const packDir = await writeFixturePack(await makeTempDir('studio-pack-'))
  // 先放一个缓存，确认本地目录优先于缓存。
  await syncPack({ root, source: 'gitee', fetchImpl: makePackFetch() })
  const settings = { studio: { packDir } }
  const located = await resolvePack({ root, settings })
  assert.equal(located.source, 'local')
  const catalog = await loadCatalog({ root, settings })
  assert.equal(catalog.ready, true)
  assert.equal(catalog.source, 'local')
  assert.deepEqual(packCounts(catalog), { styles: 2, layouts: 4, colors: 2, tones: 1 })
  assert.equal(catalog.styles[0].image, 'individual/FA/FA-001.webp')
  assert.equal(catalog.styles[0].name, '极简手绘')
  assert.equal(catalog.layouts.find(l => l.id === 'SC-001').prompt, '真实摄影画面，自然光')
  assert.equal(catalog.layouts.find(l => l.id === 'SC-001').promptEn, 'photographic scene, natural light')
  assert.equal(catalog.colors[0].prompt, '主题色为赤红')
  assert.equal(catalog.tones[0].prompt, '清透明亮的影调')

  // 环境变量 HANDRAW_PACK_DIR 等价于 settings.studio.packDir。
  const viaEnv = await resolvePack({ root, env: { HANDRAW_PACK_DIR: packDir } })
  assert.equal(viaEnv.source, 'local')

  const view = await studioCatalogView({ root, settings })
  assert.equal(view.ready, true)
  assert.equal(view.source, 'local')
  assert.equal(view.counts.styles, 2)
  assert.equal(view.guide, '')
  assert.equal(view.styles.length, 2)
  assert.deepEqual(view.attribution.name, 'handraw-style (test fixture)')
})

test('资源层：本地目录也兼容直接指向 references 目录', async () => {
  const root = await makeTempRoot()
  const packDir = await writeFixturePack(await makeTempDir('studio-pack-'))
  const refsOnly = join(packDir, 'skills', 'handdraw-style-prompter', 'references')
  const catalog = await loadCatalog({ root, settings: { studio: { packDir: refsOnly } } })
  assert.equal(catalog.ready, true)
  assert.equal(catalog.source, 'local')
  assert.equal(catalog.layouts.length, 4)
})

test('资源层：兼容真实 handraw-style 结构（styles.number、LG-* 图型与 md 分段提示词）', async () => {
  const root = await makeTempRoot()
  const packDir = await makeTempDir('studio-pack-')
  const lg = { id: 'LG-001', name: '独立图形标志', name_en: 'Standalone Symbol Mark', category: 'logo', image: '../../../images/layouts/logo/LG-001.webp', prompt_file: 'layouts/LG-001.md', keywords: ['Logo'] }
  await writeFixturePack(packDir, {
    images: false,
    overrides: {
      styles: [
        { number: 'FA-001', group: 'FA', reference: '作者甲', generation_name: '极简手绘', traits: '极简手绘风格，细线条' },
      ],
      layouts: [...FIXTURE_PACK.layouts, lg],
    },
  })
  const mdFile = join(packDir, 'skills', 'handdraw-style-prompter', 'references', 'layouts', 'LG-001.md')
  await writeFile(mdFile, '<!-- zh -->\n独立图形标志排版。\n<!-- en -->\nStandalone symbol layout.\n')
  const catalog = await loadCatalog({ root, settings: { studio: { packDir } } })
  assert.equal(catalog.ready, true)
  assert.equal(catalog.styles[0].id, 'FA-001')
  assert.equal(catalog.layouts.length, 5)
  const entry = resolveStudioLayout(catalog, 'lg-001')
  assert.equal(entry.id, 'LG-001')
  assert.equal(entry.group, 'LG')
  assert.equal(entry.image, 'layouts/logo/LG-001.webp')
  assert.equal(entry.prompt, '独立图形标志排版。')
  assert.equal(entry.promptEn, 'Standalone symbol layout.')
})

test('资源层：编号别名与大小写归一', () => {
  const alias = { 'FA-1': 'FA-001', 'OLD-X': 'FA-1' }
  assert.equal(canonicalStyleId(' fa-1 ', alias), 'FA-001')
  assert.equal(canonicalStyleId('old-x', alias), 'FA-001')
  assert.equal(canonicalStyleId('FB-002', alias), 'FB-002')
  assert.equal(canonicalStyleId('', alias), '')
})

test('资源层：非法编号与未知编号被拒绝', async () => {
  const root = await makeTempRoot()
  const packDir = await writeFixturePack(await makeTempDir('studio-pack-'))
  const catalog = await loadCatalog({ root, settings: { studio: { packDir } } })
  assert.equal(catalog.ready, true)
  assert.equal(resolveStudioLayout(catalog, 'sc-001').id, 'SC-001')
  assert.equal(resolveStudioColor(catalog, ' c-01 ').id, 'C-01')
  assert.equal(resolveStudioTone(catalog, 'T-01').id, 'T-01')
  assert.equal((await resolveStudioStyle(root, catalog, 'fa-1')).id, 'FA-001')
  assert.throws(() => resolveStudioLayout(catalog, '../SC-001'), /未知的图型编号/)
  assert.throws(() => resolveStudioLayout(catalog, 'SC-999'), /未知的图型编号/)
  assert.throws(() => resolveStudioColor(catalog, 'C-99'), /未知的主题色编号/)
  assert.throws(() => resolveStudioTone(catalog, 'T-99'), /未知的影调编号/)
  assert.throws(() => resolveStudioColor(catalog, 'bad id'), /未知的主题色编号/)
  await assert.rejects(() => resolveStudioStyle(root, catalog, 'FA-999'), /未知的画风编号/)
  await assert.rejects(() => resolveStudioStyle(root, catalog, '../../etc/passwd'), /未知的画风编号/)
  await assert.rejects(() => resolveStudioStyle(root, catalog, 'local:nope'), /未知的画风编号/)
})

test('资源层：本地资源包图片直读，路径穿越与不合法路径被拒绝', async () => {
  const root = await makeTempRoot()
  const packDir = await writeFixturePack(await makeTempDir('studio-pack-'))
  const settings = { studio: { packDir } }
  const res = await readPackImage(root, 'style', 'FA-001', { settings })
  assert.equal(res.contentType, 'image/webp')
  assert.equal(res.buffer.subarray(0, 4).toString('ascii'), 'RIFF')
  const layoutImg = await readPackImage(root, 'layout', 'SC-001', { settings })
  assert.equal(layoutImg.buffer.subarray(8, 12).toString('ascii'), 'WEBP')
  await assert.rejects(() => readPackImage(root, 'style', 'FA-999', { settings }), /未知的资源编号/)
  await assert.rejects(() => readPackImage(root, 'nope', 'FA-001', { settings }), /未知素材类别/)
  await assert.rejects(() => readPackImage(root, 'style', '../../secret', { settings }), /未知的资源编号|资源编号不正确|不支持的图片路径/)

  const imagesDir = join(packDir, 'images')
  await assert.rejects(() => resolvePackImagePath(imagesDir, '../../etc/passwd'), /不支持的图片路径/)
  await assert.rejects(() => resolvePackImagePath(imagesDir, '../styles.json'), /不支持的图片路径/)
  await assert.rejects(() => resolvePackImagePath(imagesDir, '/etc/passwd'), /不支持的图片路径/)
  assert.equal(await resolvePackImagePath(imagesDir, 'individual/FA/missing.webp'), null)
  const real = await resolvePackImagePath(imagesDir, 'individual/FA/FA-001.webp')
  assert.ok(real && real.endsWith('FA-001.webp'))
})

test('资源层：离线时读取资源图片返回资源包未就绪', async () => {
  const root = await makeTempRoot()
  await assert.rejects(() => readPackImage(root, 'style', 'FA-001'), /画风资源尚未就绪/)
})

test('同步：GitHub 失败自动回退 Gitee 并写入本机缓存', async () => {
  const root = await makeTempRoot()
  const fetchImpl = makePackFetch({ failHosts: ['raw.githubusercontent.com'] })
  const result = await syncPack({ root, source: 'auto', fetchImpl })
  assert.equal(result.source, 'gitee')
  assert.equal(result.version, 'test-1')
  assert.ok(result.files >= 8)
  assert.deepEqual(result.counts, { styles: 2, layouts: 4, colors: 2, tones: 1 })

  // 缓存就绪：无本地目录时读取缓存。
  const located = await resolvePack({ root })
  assert.equal(located.source, 'cache')
  const catalog = await loadCatalog({ root })
  assert.equal(catalog.ready, true)
  assert.equal(catalog.source, 'cache')
  assert.equal(catalog.version, 'test-1')
  assert.equal(catalog.styles.length, 2)
  assert.equal(catalog.layouts.length, 4)

  const manifest = JSON.parse(await readFile(join(studioCacheRoot(root), 'test-1', 'manifest.json'), 'utf8'))
  assert.equal(manifest.source, 'gitee')
  assert.match(manifest.files['references/styles.json'], /^[0-9a-f]{64}$/)

  // 非强制同步命中缓存，不再发起请求。
  const second = await syncPack({ root, source: 'auto', fetchImpl })
  assert.equal(second.cached, true)
  assert.equal(second.version, 'test-1')
})

test('同步：全部镜像失败时抛出中文 502 文案，且不留下半截缓存', async () => {
  const root = await makeTempRoot()
  await assert.rejects(() => syncPack({ root, source: 'auto', fetchImpl: makePackFetch({ fail: true }) }), err => {
    assert.equal(err.status, 502)
    assert.match(err.message, /画风资源同步失败/)
    assert.match(err.message, /GitHub 与 Gitee 镜像都不可用/)
    assert.match(err.message, /HANDRAW_PACK_DIR/)
    return true
  })
  const catalog = await loadCatalog({ root })
  assert.equal(catalog.ready, false)
})

test('同步：指定单一来源失败不回退，未知来源 400', async () => {
  const root = await makeTempRoot()
  await assert.rejects(() => syncPack({ root, source: 'github', fetchImpl: makePackFetch({ failHosts: ['raw.githubusercontent.com'] }) }), /画风资源同步失败/)
  await assert.rejects(() => syncPack({ root, source: 'nowhere', fetchImpl: makePackFetch() }), err => err.status === 400)
  assert.ok(STUDIO_PACK_SOURCES.some(s => s.id === 'github'))
  assert.ok(STUDIO_PACK_SOURCES.some(s => s.id === 'gitee'))
  const fallback = await syncPack({ root, source: 'auto', fetchImpl: makePackFetch() })
  assert.equal(fallback.source, 'github')
})

test('缓存资源包按需懒下载资源图片并回写 manifest', async () => {
  const root = await makeTempRoot()
  await syncPack({ root, source: 'github', fetchImpl: makePackFetch() })
  const cacheDir = join(studioCacheRoot(root), 'test-1')
  // 缓存里没有 images 目录，首次读取走网络。
  const img = makeWebp(72)
  let hits = 0
  const fetchImpl = async (url) => {
    hits++
    if (String(url).endsWith('/images/colors/C-01.webp')) return new Response(img, { status: 200 })
    return new Response('no', { status: 404 })
  }
  const first = await readPackImage(root, 'color', 'C-01', { fetchImpl })
  assert.equal(hits, 1)
  assert.deepEqual(first.buffer, img)
  assert.equal(first.contentType, 'image/webp')
  // 第二次命中本地缓存，不再发请求。
  const second = await readPackImage(root, 'color', 'C-01', { fetchImpl })
  assert.equal(hits, 1)
  assert.deepEqual(second.buffer, img)
  const onDisk = await readFile(join(cacheDir, 'images', 'colors', 'C-01.webp'))
  assert.deepEqual(onDisk, img)
  const manifest = JSON.parse(await readFile(join(cacheDir, 'manifest.json'), 'utf8'))
  assert.match(manifest.files['images/colors/C-01.webp'], /^[0-9a-f]{64}$/)

  // 所有来源都失败时给出中文 404。
  await assert.rejects(() => readPackImage(root, 'tone', 'T-01', { fetchImpl: async () => new Response('no', { status: 500 }) }), err => err.status === 404 && /资源图片下载失败/.test(err.message))
})

test('缓存资源包：非 WebP 响应被拒绝且不写盘', async () => {
  const root = await makeTempRoot()
  await syncPack({ root, source: 'github', fetchImpl: makePackFetch() })
  const fetchImpl = async () => new Response(Buffer.from('not a webp'), { status: 200 })
  await assert.rejects(() => readPackImage(root, 'style', 'FA-001', { fetchImpl }), /资源图片下载失败/)
  const cacheFile = join(studioCacheRoot(root), 'test-1', 'images', 'individual', 'FA', 'FA-001.webp')
  await assert.rejects(() => readFile(cacheFile), /ENOENT/)
})

test('本地资源包缺少必需文件时报中文错误', async () => {
  const root = await makeTempRoot()
  const packDir = await writeFixturePack(await makeTempDir('studio-pack-'))
  const refs = join(packDir, 'skills', 'handdraw-style-prompter', 'references')
  await writeFile(join(refs, 'tones.json'), '{broken')
  await assert.rejects(() => loadCatalog({ root, settings: { studio: { packDir } } }), /影调资源 tones.json解析失败/)
  await writeFile(join(refs, 'tones.json'), JSON.stringify([{ id: 'T-01', name_zh: '清透' }]))
  await writeFile(join(refs, 'styles.json'), JSON.stringify([{ id: 'BAD' }]))
  await assert.rejects(() => loadCatalog({ root, settings: { studio: { packDir } } }), /风格编号异常/)
})

test('资源包目录只读：读取与同步都不会往本地资源目录写文件', async () => {
  const root = await makeTempRoot()
  const packDir = await writeFixturePack(await makeTempDir('studio-pack-'))
  const settings = { studio: { packDir } }
  await loadCatalog({ root, settings })
  await readPackImage(root, 'style', 'FB-002', { settings })
  // 缓存目录在 DSH_HOME 下生成，资源目录里不出现缓存/图片写入痕迹。
  await assert.rejects(() => readFile(join(packDir, 'images', 'individual', 'FB', 'FB-002.webp.bak')), /ENOENT/)
  const localized = join(packDir, 'skills', 'handdraw-style-prompter', 'references', 'manifest.json')
  await assert.rejects(() => readFile(localized), /ENOENT/)
  // 本地读取不会在存储根下创建缓存目录。
  await assert.rejects(() => stat(join(root, 'image-studio')), /ENOENT/)
})

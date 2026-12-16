# 图库 · 画布精修 · 生图入口 Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use `executing-plans` to implement this plan task-by-task.

**Goal:** 新增「图库」模块：列出全部封面 / 插图 / 正文图 / 素材，支持文生图、图生图、绑定到文章或选题袋，并提供画布精修（标注加字、AI 局部重绘、AI 整图改写），精修结果以版本链保存、确认后才替换文章里的图。

**Architecture:** 读时聚合（`src/library-aggregate.js` 从 `article.json` 现场拼出图片列表）+ 新素材库（`<root>/images/` 文件与 `images/index.json` 元数据，`JsonStore` 持久化）。所有绑定都「复制文件 + 写回文章现有结构」（`coverRuns` / `inlineDiagrams` / 备稿纸条），文章存储格式不变。像素处理（裁切、缩放、mask 羽化、回贴）在服务端用纯 JS 完成，打包进 `dist/image-ops.mjs`，保持零运行时依赖。

**Tech Stack:** Node 20 ESM、`node:test`、React 18（宿主注入）、esbuild、pngjs + jpeg-js（打包进 dist）、原生 Canvas 2D。

**设计依据：** `docs/superpowers/specs/2026-12-06-image-gallery-canvas-design.md`（第 12 节「实现修订」记录了本计划相对设计稿的改动，以第 12 节为准）。

**视觉基准：** `docs/mockups/image-library/index.html`（本计划配套原型，实现时以它的布局、字号、间距、状态为准）。

---

## 0. 动手前必读（零上下文工程师版）

### 0.1 仓库速览

| 位置 | 作用 |
| --- | --- |
| `src/host.js` | 全部 HTTP 接口。`route(deps, req, res)` 按 `path` 分发：GET 在 `if (get) { … }` 块里，POST 在底部 `switch (path)`。二进制 POST（上传）在 `readJson` 之前单独处理 |
| `src/store.js` | `Store`（稿件分片存储）与 `JsonStore`（单 JSON 文件 + 跨进程锁 + `.bak`）。**任何写入都走 `store.update(fn)`**，`fn` 里直接改传入的 state |
| `src/job-lease.js` | 跨进程任务租约。长任务必须 `acquireJobLeaseSync(...)`，结束时 `release()`；启动期孤儿清理看到有活跃租约会跳过 |
| `src/cover.js` | `generateCoverImage(provider, prompt, options, fetchImpl)`：六家生图提供方统一入口，`options.referenceImage` 支持 data URL 或 https URL（即图生图） |
| `src/inline-assets.js` | 插图 PNG 存取（`saveInlineImage` / `readInlineImage`），`removeOrphanInlineImages` 会删掉没被文章引用的插图文件 |
| `src/image-crop.js` | `cropCover`（裁成 47:20）、`normalizeImageFormat`。依赖 pngjs/jpeg-js，所以 **运行时一律 `await import('../dist/image-crop.mjs')`**，测试直接 import 源文件 |
| `client/app.jsx` | 主界面。`MODULES` 数组定义左侧导航，`Studio` 组件按 `module` 渲染页面 |
| `client/state.js` | 前端全局状态（`useStudio` / `setState`）与请求助手（`request` 私有、`postJson`、`act`） |
| `client/styles.css` | 全部样式，刊物 / 简约双皮肤 token：`--bg --panel --card --ink --ink2 --ink3 --line --hair --accent --dur-fast --ease-out` |
| `scripts/build.mjs` | esbuild 打包：`dist/client.js`、`dist/image-crop.mjs` 等 |

### 0.2 命令

```bash
npm run build                     # 改了 src/image-*.js 或 client/ 后必须先跑，测试会 import dist/*.mjs
node --test test/<file>.test.js   # 跑单个测试文件
npm test                          # 全部测试
npm run dev                       # 本地预览 http://127.0.0.1:4173 ，数据在 .dev/，模型回复是写死的
```

### 0.3 规矩

- 中文报错文案，`Object.assign(new Error('…'), { status: 4xx })`。
- 不新增 `dependencies`；pngjs/jpeg-js 只能经 `dist/*.mjs` 在运行时使用。
- 文件名 `gallery` 已被 Markdown「图集」组件占用（`src/gallery.js`），**本功能一律叫 `library` / 图库**，模块 id 是 `images`。
- 接口前缀 `library/`（`images/upload` 已被正文上传占用）。
- 每个 Task 结束都提交一次，提交信息沿用 `feat(library): …` / `test(library): …` 风格，并带 `Co-authored-by: factory-droid[bot] <138933559+factory-droid[bot]@users.noreply.github.com>`。
- 视觉纪律见设计稿第 4 节：朱砂（`--accent`）只标需要用户处理的状态；字号只用 `11/12/13/14/15/16/18/20/24/30/38/64`；动效 150ms；`:focus-visible` 用 `--ink`。

### 0.4 关键数据形状（真实数据摘录）

```js
// article.coverRuns[i]
{ id: 'uuid', title, style: 'classic', styleName, resolution: '2K', count: 1, format: 'png',
  model, provider: 'ark', referenceImage, createdAt, prompt, status: 'succeeded',
  images: [{ id: 'uuid' }], errors: [] }
// article.cover：当前封面（id 指向 coverRuns 里某张图）
// article.inlineDiagrams[i]
{ id: 'uuid', anchorId: 'b_xxx', sourceHash, kind: 'comparison', title, reason, brief,
  status: 'suggested' | 'generated' | 'inserted' | 'ignored' | 'failed',
  manual: false, assetId: 'uuid', format: 'png', publicUrl?: 'https://…', insertedBlockId?: 'b_yyy',
  style, provider, model, createdAt, generatedAt }
// 插图插入正文 = 在锚点段落后插一段 `![标题](publicUrl)`，publicUrl 来自 Cloudinary
// article.blocks[i] = { id: 'b_xxx', text: 'Markdown 段落', check }
```

---

## Phase 1 · 只读图库

### Task 1: 图片引用与单篇聚合 `collectArticleImages`

**Files:**
- Create: `src/library-aggregate.js`
- Test: `test/library-aggregate.test.js`

**Step 1: 写失败测试**

```js
// test/library-aggregate.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createArticle } from '../src/article.js'
import { bodyImageUrl, collectArticleImages, refKey } from '../src/library-aggregate.js'

function sample() {
  const article = createArticle({ markdown: '# 标题\n\n第一段，讲概念。\n\n![截图一](https://img.example.com/a.png)\n\n第三段。' })
  article.title = '剪辑提示词我一直写不好'
  article.coverRuns = [
    { id: 'run-1', format: 'png', provider: 'ark', model: 'm', prompt: 'p1', createdAt: '2026-11-16T00:00:00.000Z', images: [{ id: '11111111-1111-4111-8111-111111111111' }], status: 'succeeded' },
    { id: 'run-2', format: 'jpeg', provider: 'ark', model: 'm', prompt: 'p2', createdAt: '2026-11-17T00:00:00.000Z', images: [{ id: '22222222-2222-4222-8222-222222222222' }], status: 'succeeded' },
  ]
  article.cover = { id: '22222222-2222-4222-8222-222222222222', format: 'jpeg' }
  article.inlineDiagrams = [
    { id: 'd-1', anchorId: article.blocks[0].id, status: 'generated', assetId: '33333333-3333-4333-8333-333333333333', format: 'png', title: '概念图', brief: '中心与节点', createdAt: '2026-11-18T00:00:00.000Z' },
    { id: 'd-2', anchorId: article.blocks[2].id, status: 'suggested', title: '还没生成' },
    { id: 'd-3', anchorId: article.blocks[2].id, status: 'ignored', assetId: '44444444-4444-4444-8444-444444444444', format: 'png' },
  ]
  return article
}

test('refKey 为四类引用生成稳定键，正文图按段内序号而非 src', () => {
  assert.equal(refKey({ kind: 'cover', articleId: 'a', imageId: 'i' }), 'cover:a:i')
  assert.equal(refKey({ kind: 'inline', articleId: 'a', diagramId: 'd' }), 'inline:a:d')
  assert.equal(refKey({ kind: 'body', articleId: 'a', blockId: 'b', index: 0, src: 'x' }), 'body:a:b:0')
  assert.equal(refKey({ kind: 'asset', assetId: 'z' }), 'asset:z')
  assert.throws(() => refKey({ kind: 'nope' }), /无效的图片引用/)
})

test('收录全部封面历史并标出在用封面', () => {
  const covers = collectArticleImages(sample()).filter(item => item.kind === 'cover')
  assert.equal(covers.length, 2)
  assert.deepEqual(covers.map(item => item.inUse), [false, true])
  assert.match(covers[1].url, /^dsh-xiaoyue-write-flow\/cover\/image\?/)
  assert.equal(covers[1].articleTitle, '剪辑提示词我一直写不好')
})

test('只收已生成且未忽略的插图，附锚点段落摘要', () => {
  const inline = collectArticleImages(sample()).filter(item => item.kind === 'inline')
  assert.equal(inline.length, 1)
  assert.equal(inline[0].ref.diagramId, 'd-1')
  assert.equal(inline[0].anchorText, '第一段，讲概念。')
  assert.equal(inline[0].inUse, false)
})

test('正文图收录远程链接；已插入正文的插图不重复算作正文图', () => {
  const article = sample()
  const url = 'https://res.cloudinary.com/demo/inline.png'
  article.inlineDiagrams[0].publicUrl = url
  article.blocks.splice(1, 0, { id: 'b_inserted', text: `![概念图](${url})`, check: null })
  article.inlineDiagrams[0].insertedBlockId = 'b_inserted'
  const items = collectArticleImages(article)
  const body = items.filter(item => item.kind === 'body')
  assert.equal(body.length, 1)
  assert.equal(body[0].url, 'https://img.example.com/a.png')
  assert.equal(items.find(item => item.kind === 'inline').inUse, true)
})

test('归档稿件不进入图库', () => {
  const article = sample()
  article.archivedAt = '2026-12-01T00:00:00.000Z'
  assert.deepEqual(collectArticleImages(article), [])
})

test('bodyImageUrl 处理远程、备稿本地图与无法解析的路径', () => {
  assert.equal(bodyImageUrl('https://a.com/x.png'), 'https://a.com/x.png')
  assert.equal(
    bodyImageUrl('prep-assets/55555555-5555-4555-8555-555555555555.png'),
    'dsh-xiaoyue-write-flow/prep/assets?id=55555555-5555-4555-8555-555555555555&ext=png',
  )
  assert.equal(bodyImageUrl('./local/x.png'), '')
})
```

**Step 2: 跑测试确认失败**

Run: `node --test test/library-aggregate.test.js`
Expected: FAIL，`Cannot find module '../src/library-aggregate.js'`

**Step 3: 最小实现**

```js
// src/library-aggregate.js
// 图库读时聚合：从稿件现有字段拼出图片列表，不复制文件、不改稿件结构。
import { coverRuns } from './duplicate-article.js'
import { markdownImageDestinations } from './markdown-images.js'

export const LIBRARY_KINDS = ['cover', 'inline', 'body', 'asset']
const PREP_ASSET_RE = /^prep-assets[/\\]([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(png|jpg|gif|webp)$/i

export function refKey(ref) {
  switch (ref?.kind) {
    case 'cover': return `cover:${ref.articleId}:${ref.imageId}`
    case 'inline': return `inline:${ref.articleId}:${ref.diagramId}`
    case 'body': return `body:${ref.articleId}:${ref.blockId}:${ref.index}`
    case 'asset': return `asset:${ref.assetId}`
    default: throw Object.assign(new Error('无效的图片引用。'), { status: 400 })
  }
}

export function bodyImageUrl(src) {
  const value = String(src ?? '')
  if (/^(?:https?:|data:image\/)/i.test(value)) return value
  const prep = PREP_ASSET_RE.exec(value)
  if (prep) return `dsh-xiaoyue-write-flow/prep/assets?${new URLSearchParams({ id: prep[1].toLowerCase(), ext: prep[2].toLowerCase() })}`
  return ''
}

function snippet(text) {
  return String(text ?? '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/[#>*_`~=+[\]()|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12)
}

export function collectArticleImages(article) {
  if (!article || article.archivedAt) return []
  const base = {
    articleId: article.id,
    articleTitle: article.title || article.topic || '未命名文章',
    articleUpdatedAt: article.updatedAt ?? '',
  }
  const items = []
  const currentCoverId = article.cover?.id ?? null
  for (const run of coverRuns(article)) {
    for (const image of run.images ?? []) {
      const ref = { kind: 'cover', articleId: article.id, runId: run.id ?? null, imageId: image.id }
      items.push({
        ...base, ref, key: refKey(ref), chainKey: run.libraryChainKey ?? refKey(ref),
        kind: 'cover', inUse: image.id === currentCoverId,
        url: `dsh-xiaoyue-write-flow/cover/image?${new URLSearchParams({ id: article.id, asset: image.id })}`,
        format: run.format ?? 'png', prompt: run.prompt ?? '', provider: run.provider ?? '', model: run.model ?? '',
        createdAt: run.createdAt ?? '', title: '', anchorBlockId: null, anchorText: '',
      })
    }
  }
  const insertedUrls = new Set()
  for (const diagram of article.inlineDiagrams ?? []) {
    if (!diagram?.assetId || diagram.status === 'ignored') continue
    const inserted = Boolean(diagram.publicUrl) && article.blocks.some(block => block.id === diagram.insertedBlockId && block.text.includes(diagram.publicUrl))
    if (inserted) insertedUrls.add(diagram.publicUrl)
    const anchor = article.blocks.find(block => block.id === diagram.anchorId)
    const ref = { kind: 'inline', articleId: article.id, diagramId: diagram.id, assetId: diagram.assetId }
    items.push({
      ...base, ref, key: refKey(ref), chainKey: refKey(ref),
      kind: 'inline', inUse: inserted,
      url: `dsh-xiaoyue-write-flow/inline-diagrams/image?${new URLSearchParams({ id: article.id, diagram: diagram.id, asset: diagram.assetId })}`,
      format: 'png', prompt: diagram.brief ?? '', provider: diagram.provider ?? '', model: diagram.model ?? '',
      createdAt: diagram.generatedAt ?? diagram.createdAt ?? '', title: diagram.title ?? '',
      anchorBlockId: diagram.anchorId ?? null, anchorText: snippet(anchor?.text),
    })
  }
  for (const block of article.blocks ?? []) {
    markdownImageDestinations(block.text).forEach(({ src, caption }, index) => {
      if (insertedUrls.has(src)) return
      const ref = { kind: 'body', articleId: article.id, blockId: block.id, index, src }
      const url = bodyImageUrl(src)
      items.push({
        ...base, ref, key: refKey(ref), chainKey: refKey(ref),
        kind: 'body', inUse: true, url, broken: !url,
        format: '', prompt: '', provider: '', model: '', createdAt: '', title: caption,
        anchorBlockId: block.id, anchorText: snippet(caption) || '正文图片',
      })
    })
  }
  return items
}
```

**Step 4: 跑测试确认通过**

Run: `node --test test/library-aggregate.test.js`
Expected: PASS（6 tests）

**Step 5: 提交**

```bash
git add src/library-aggregate.js test/library-aggregate.test.js
git commit -m "feat(library): aggregate cover, inline and body images per article"
```

---

### Task 2: 全库聚合 `buildLibraryView`

**Files:**
- Modify: `src/library-aggregate.js`（追加）
- Test: `test/library-aggregate.test.js`（追加）

**Step 1: 写失败测试**

```js
// 追加到 test/library-aggregate.test.js
import { buildLibraryView } from '../src/library-aggregate.js'

test('buildLibraryView 合并多篇稿件与素材，素材继承版本链所属文章', () => {
  const article = sample()
  const assets = [
    { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', format: 'png', origin: 'generate', prompt: '一只鲸鱼', createdAt: '2026-12-01T00:00:00.000Z', parentRef: null, chainKey: 'asset:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', bindings: [] },
    { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', format: 'png', origin: 'refine', createdAt: '2026-12-02T00:00:00.000Z',
      parentRef: { kind: 'cover', articleId: article.id, imageId: '22222222-2222-4222-8222-222222222222' },
      chainKey: `cover:${article.id}:22222222-2222-4222-8222-222222222222`, bindings: [] },
  ]
  const view = buildLibraryView({ articles: [article], assets, jobs: [], problems: 0 })
  const free = view.items.find(item => item.ref.assetId === assets[0].id)
  const refined = view.items.find(item => item.ref.assetId === assets[1].id)
  assert.equal(free.articleId, null)
  assert.equal(free.kind, 'asset')
  assert.equal(refined.articleId, article.id)
  assert.equal(refined.chainKey, assets[1].chainKey)
  assert.equal(refined.url, `dsh-xiaoyue-write-flow/library/file?id=${assets[1].id}`)
  assert.equal(view.counts.cover, 2)
  assert.equal(view.counts.asset, 2)
  assert.equal(view.failedArticles, 0)
})
```

**Step 2: 跑测试确认失败**

Run: `node --test test/library-aggregate.test.js`
Expected: FAIL，`buildLibraryView is not a function`（或 import 报错）

**Step 3: 实现**

```js
// 追加到 src/library-aggregate.js
const ARTICLE_KEY_RE = /^(?:cover|inline|body):([^:]+):/

export function assetItem(asset, articleTitles) {
  const ref = { kind: 'asset', assetId: asset.id }
  const ownerId = ARTICLE_KEY_RE.exec(asset.chainKey ?? '')?.[1] ?? null
  const ownerTitle = ownerId ? articleTitles.get(ownerId) ?? null : null
  return {
    ref, key: refKey(ref), chainKey: asset.chainKey ?? refKey(ref),
    articleId: ownerTitle ? ownerId : null, articleTitle: ownerTitle ?? '', articleUpdatedAt: '',
    kind: 'asset', origin: asset.origin, inUse: false,
    url: `dsh-xiaoyue-write-flow/library/file?${new URLSearchParams({ id: asset.id })}`,
    format: asset.format, width: asset.width ?? 0, height: asset.height ?? 0,
    prompt: asset.prompt ?? '', provider: asset.provider ?? '', model: asset.model ?? '',
    createdAt: asset.createdAt ?? '', title: '', anchorBlockId: null, anchorText: '',
    annotations: Array.isArray(asset.annotations) ? asset.annotations : null,
    parentRef: asset.parentRef ?? null,
    bindings: (asset.bindings ?? []).map(binding => ({ ...binding, articleTitle: binding.articleId ? articleTitles.get(binding.articleId) ?? '' : '' })),
  }
}

export function buildLibraryView({ articles, assets, jobs, problems }) {
  const active = (articles ?? []).filter(article => !article.archivedAt)
  const titles = new Map(active.map(article => [article.id, article.title || article.topic || '未命名文章']))
  const items = [
    ...active.flatMap(collectArticleImages),
    ...(assets ?? []).map(asset => assetItem(asset, titles)),
  ]
  const counts = Object.fromEntries(LIBRARY_KINDS.map(kind => [kind, items.filter(item => item.kind === kind).length]))
  return {
    items,
    counts,
    jobs: jobs ?? [],
    failedArticles: problems ?? 0,
    articles: active.map(article => ({ id: article.id, title: titles.get(article.id), updatedAt: article.updatedAt ?? '' }))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))),
  }
}
```

**Step 4: 跑测试确认通过**

Run: `node --test test/library-aggregate.test.js`
Expected: PASS（7 tests）

**Step 5: 提交**

```bash
git add src/library-aggregate.js test/library-aggregate.test.js
git commit -m "feat(library): build library view across articles and assets"
```

---

### Task 3: 素材库最小骨架（读路径）与 `GET library`

> 第 1 期只读，但 `GET library` 需要读素材库（空也要能读），所以先放一个只有读能力的 `src/image-library.js`，Task 8 再补写入。

**Files:**
- Create: `src/image-library.js`
- Create: `src/library-routes.js`
- Modify: `src/host.js`（在 `route()` 开头分流到 `routeLibrary`）
- Test: `test/library-routes.test.js`

**Step 1: 写失败测试**

```js
// test/library-routes.test.js
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createArticle } from '../src/article.js'
import { route } from '../src/host.js'
import { Store } from '../src/store.js'

export async function setupLibrary({ fetchImpl = async () => { throw new Error('unexpected fetch') }, prepare } = {}) {
  const store = new Store(mkdtempSync(join(tmpdir(), 'ws-library-')))
  const article = createArticle({ markdown: '# 图库\n\n第一段。\n\n![截图](https://img.example.com/a.png)' })
  article.title = '图库测试稿'
  await store.update(state => { state.articles.push(article); state.currentId = article.id })
  if (prepare) await prepare({ store, article })
  const deps = { ctx: { get: () => null }, store, pipeline: { job: () => null }, fetchImpl }
  const request = async (path, payload, { contentType } = {}) => {
    const binary = Buffer.isBuffer(payload)
    const req = {
      url: `/dsh-xiaoyue-write-flow/${path}`, method: payload === undefined ? 'GET' : 'POST',
      headers: binary ? { 'content-type': contentType ?? 'image/png' } : {},
      async *[Symbol.asyncIterator]() { if (payload !== undefined) yield binary ? payload : Buffer.from(JSON.stringify(payload)) },
    }
    let result
    let status = 200
    const res = {
      headers: {},
      set statusCode(value) { status = value },
      get statusCode() { return status },
      setHeader(name, value) { this.headers[name] = value },
      end(value) { result = this.headers['content-type']?.startsWith('application/json') ? JSON.parse(value) : value },
    }
    await route(deps, req, res)
    return { status, body: result }
  }
  return { store, article, request, deps }
}

test('GET library 返回正文图，空素材库也能读', async () => {
  const { request, article } = await setupLibrary()
  const { status, body } = await request('library')
  assert.equal(status, 200)
  assert.equal(body.items.length, 1)
  assert.equal(body.items[0].kind, 'body')
  assert.equal(body.items[0].articleId, article.id)
  assert.equal(body.counts.asset, 0)
  assert.deepEqual(body.jobs, [])
})

test('GET library/file 拒绝非法 ID', async () => {
  const { request } = await setupLibrary()
  const { status, body } = await request('library/file?id=../../etc/passwd')
  assert.equal(status, 400)
  assert.match(body.error, /无效的素材/)
})
```

**Step 2: 跑测试确认失败**

Run: `node --test test/library-routes.test.js`
Expected: FAIL，`GET library` 返回 404「没有这个接口」或抛「文章不存在」

**Step 3: 实现**

```js
// src/image-library.js
// 图库素材库：<root>/images/<uuid>.<png|jpeg> + images/index.json。只存不属于任何文章的图、精修版本与版本链。
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { JsonStore } from './store.js'

export const LIBRARY_EMPTY = { v: 1, assets: [] }
export const LIBRARY_FORMATS = ['png', 'jpeg']
export const LIBRARY_MIME = { png: 'image/png', jpeg: 'image/jpeg' }
export const ASSET_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const stores = new WeakMap()

export function libraryStoreFor(store) {
  if (!stores.has(store)) stores.set(store, new JsonStore(join(store.root, 'images'), { file: 'index.json', empty: LIBRARY_EMPTY }))
  return stores.get(store)
}

export function assertAssetId(id) {
  if (!ASSET_ID_RE.test(String(id ?? ''))) throw Object.assign(new Error('无效的素材 ID。'), { status: 400 })
}

export function findAsset(state, id) {
  const asset = (state.assets ?? []).find(item => item.id === id)
  if (!asset) throw Object.assign(new Error('这张素材不存在或已删除。'), { status: 404 })
  return asset
}

export async function readLibraryFile(root, id, format) {
  assertAssetId(id)
  if (!LIBRARY_FORMATS.includes(format)) throw Object.assign(new Error('无效的素材格式。'), { status: 400 })
  try {
    return await readFile(join(root, 'images', `${id}.${format}`))
  } catch (err) {
    if (err.code === 'ENOENT') throw Object.assign(new Error('素材文件不存在。'), { status: 404 })
    throw err
  }
}
```

```js
// src/library-routes.js
// /dsh-xiaoyue-write-flow/library/* 接口。host.js 在 route() 开头分流到这里，避免继续膨胀 host.js。
import { buildLibraryView } from './library-aggregate.js'
import { assertAssetId, findAsset, LIBRARY_MIME, libraryStoreFor, readLibraryFile } from './image-library.js'

export function isLibraryPath(path) {
  return path === 'library' || path.startsWith('library/')
}

export async function libraryView(deps) {
  const [state, library] = await Promise.all([deps.store.read(), libraryStoreFor(deps.store).read()])
  return buildLibraryView({
    articles: state.articles,
    assets: library.assets,
    jobs: listLibraryJobs(deps.store),
    problems: deps.store.problems.length,
  })
}

// Task 10 会把这个实现替换成真正的任务表
export function listLibraryJobs() {
  return []
}

export async function routeLibrary(deps, req, res, path, url, { json }) {
  const { store } = deps
  if (req.method === 'GET') {
    if (path === 'library') return json(res, 200, await libraryView(deps))
    if (path === 'library/file') {
      const id = String(url.searchParams.get('id') ?? '').toLowerCase()
      assertAssetId(id)
      const asset = findAsset(await libraryStoreFor(store).read(), id)
      const buffer = await readLibraryFile(store.root, asset.id, asset.format)
      res.setHeader('content-type', LIBRARY_MIME[asset.format])
      res.setHeader('cache-control', 'private, max-age=31536000, immutable')
      res.setHeader('x-content-type-options', 'nosniff')
      if (url.searchParams.has('download')) {
        res.setHeader('content-disposition', `attachment; filename="library-${asset.id.slice(0, 8)}.${asset.format === 'jpeg' ? 'jpg' : 'png'}"`)
      }
      return res.end(buffer)
    }
    return json(res, 404, { error: '没有这个接口' })
  }
  return json(res, 404, { error: '没有这个接口' })
}
```

在 `src/host.js` 顶部 import 区追加：

```js
import { isLibraryPath, routeLibrary } from './library-routes.js'
```

在 `route()` 中、`if (get) {` 之前（`patch` 校验之后，约 `src/host.js:1131`）插入：

```js
  if (isLibraryPath(path)) {
    return routeLibrary({ ...deps, prepStore }, req, res, path, url, { json, readBuffer, readJson })
  }
```

> `routeLibrary` 内部抛出的带 `status` 的错误会被 `createHandler` 的 catch 统一转成 JSON；测试直接调 `route()`，所以 `routeLibrary` 里校验失败要自己 `json(res, 400, …)`。把 `routeLibrary` 整体包一层 try/catch：

```js
// src/library-routes.js：把 routeLibrary 改名为 handleLibrary，再导出这个包装
export async function routeLibrary(deps, req, res, path, url, helpers) {
  try {
    return await handleLibrary(deps, req, res, path, url, helpers)
  } catch (err) {
    if (res.headersSent) return res.end()
    return helpers.json(res, err.status || 500, { error: err.message, ...(err.code ? { code: err.code } : {}) })
  }
}
```

**Step 4: 跑测试确认通过**

Run: `node --test test/library-routes.test.js && node --test test/host.test.js`
Expected: PASS（新增 2 tests；host 回归不受影响）

**Step 5: 提交**

```bash
git add src/image-library.js src/library-routes.js src/host.js test/library-routes.test.js
git commit -m "feat(library): add read-only library endpoints"
```

---

### Task 4: 前端纯逻辑 `client/library-model.js`

**Files:**
- Create: `client/library-model.js`
- Test: `test/library-model.test.js`

**行为约定（与原型一致）：**
1. 同一 `chainKey` 的条目折叠成一张卡片：代表图 = 在用的那张，否则最新 `createdAt`；`versions` 按时间升序。
2. 类型筛选看卡片代表图的 `kind`，但精修版（`asset` 且有所属文章）按链根类型归类：链根是封面就算封面。
3. 搜索匹配文章标题、提示词、插图标题、锚点摘要（不区分大小写）。
4. 「按文章分组」：素材区（无所属文章）固定最前；文章按 `articleUpdatedAt` 倒序；每篇默认只显示「在用」卡片和非封面卡片，未在用的封面历史收进 `hiddenCovers` 计数，`historyOpen` 包含该文章 id 时展开。
5. 「平铺」：全部卡片按代表图时间倒序，不折叠封面历史。

**Step 1: 写失败测试**

```js
// test/library-model.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildLibrarySections, cardKind, groupByChain, matchesQuery } from '../client/library-model.js'

const cover = (id, inUse, createdAt, articleId = 'a1') => ({
  key: `cover:${articleId}:${id}`, chainKey: `cover:${articleId}:${id}`, kind: 'cover', inUse, createdAt,
  articleId, articleTitle: '剪辑提示词', articleUpdatedAt: '2026-12-05', prompt: 'dark poster', title: '', anchorText: '',
})
const items = [
  cover('c1', false, '2026-11-01'),
  cover('c2', true, '2026-11-02'),
  cover('c3', false, '2026-11-03'),
  { key: 'inline:a1:d1', chainKey: 'inline:a1:d1', kind: 'inline', inUse: true, createdAt: '2026-11-04', articleId: 'a1', articleTitle: '剪辑提示词', articleUpdatedAt: '2026-12-05', prompt: '', title: '我只给三样', anchorText: '第一段' },
  { key: 'asset:v2', chainKey: 'cover:a1:c2', kind: 'asset', origin: 'refine', inUse: false, createdAt: '2026-12-01', articleId: 'a1', articleTitle: '剪辑提示词', articleUpdatedAt: '', prompt: '', title: '', anchorText: '' },
  { key: 'asset:free', chainKey: 'asset:free', kind: 'asset', origin: 'generate', inUse: false, createdAt: '2026-12-03', articleId: null, articleTitle: '', articleUpdatedAt: '', prompt: '一只鲸鱼在宣纸上', title: '', anchorText: '' },
  { key: 'body:a2:b1:0', chainKey: 'body:a2:b1:0', kind: 'body', inUse: true, createdAt: '', articleId: 'a2', articleTitle: 'Agent 翻邮箱', articleUpdatedAt: '2026-12-06', prompt: '', title: '截图', anchorText: '截图' },
]

test('groupByChain 折叠版本链，代表图优先取在用', () => {
  const cards = groupByChain(items)
  const c2 = cards.find(card => card.chainKey === 'cover:a1:c2')
  assert.equal(c2.versions.length, 2)
  assert.equal(c2.lead.key, 'cover:a1:c2')
  assert.equal(c2.versionLabel, 'v2')
})

test('cardKind 让精修版跟随链根类型', () => {
  const cards = groupByChain(items)
  assert.equal(cardKind(cards.find(card => card.chainKey === 'cover:a1:c2')), 'cover')
  assert.equal(cardKind(cards.find(card => card.chainKey === 'asset:free')), 'asset')
})

test('matchesQuery 搜标题、提示词、锚点', () => {
  const [free] = groupByChain(items).filter(card => card.chainKey === 'asset:free')
  assert.equal(matchesQuery(free, '鲸鱼'), true)
  assert.equal(matchesQuery(free, 'DARK'), false)
})

test('按文章分组：素材区最前，封面历史默认收起', () => {
  const sections = buildLibrarySections(items, { kind: 'all', query: '', layout: 'article', historyOpen: new Set() })
  assert.equal(sections[0].id, 'assets')
  assert.deepEqual(sections.map(section => section.id), ['assets', 'a2', 'a1'])
  const a1 = sections.find(section => section.id === 'a1')
  assert.deepEqual(a1.cards.map(card => card.chainKey), ['cover:a1:c2', 'inline:a1:d1'])
  assert.equal(a1.hiddenCovers, 2)
})

test('展开历史后显示全部封面', () => {
  const sections = buildLibrarySections(items, { kind: 'all', query: '', layout: 'article', historyOpen: new Set(['a1']) })
  assert.equal(sections.find(section => section.id === 'a1').cards.length, 4)
})

test('类型筛选与平铺', () => {
  const covers = buildLibrarySections(items, { kind: 'cover', query: '', layout: 'flat', historyOpen: new Set() })
  assert.equal(covers.length, 1)
  assert.deepEqual(covers[0].cards.map(card => card.chainKey), ['cover:a1:c2', 'cover:a1:c3', 'cover:a1:c1'])
})

test('没有结果时返回空数组', () => {
  assert.deepEqual(buildLibrarySections(items, { kind: 'all', query: '不存在', layout: 'article', historyOpen: new Set() }), [])
})
```

**Step 2: 跑测试确认失败**

Run: `node --test test/library-model.test.js`
Expected: FAIL，模块不存在

**Step 3: 实现**

```js
// client/library-model.js
// 图库页的纯逻辑：版本链折叠、类型筛选、搜索、分组。无 DOM 依赖，可在 node:test 里直接测。
export const LIBRARY_FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'cover', label: '封面' },
  { id: 'inline', label: '插图' },
  { id: 'body', label: '正文图' },
  { id: 'asset', label: '素材' },
]
export const KIND_LABELS = { cover: '封面', inline: '插图', body: '正文图', asset: '素材' }

const byTime = (a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''))

export function groupByChain(items) {
  const chains = new Map()
  for (const item of items ?? []) {
    const list = chains.get(item.chainKey) ?? []
    list.push(item)
    chains.set(item.chainKey, list)
  }
  return [...chains.entries()].map(([chainKey, list]) => {
    const versions = [...list].sort(byTime)
    const lead = versions.find(item => item.inUse) ?? versions[versions.length - 1]
    const root = versions.find(item => item.key === chainKey) ?? versions[0]
    return {
      chainKey, lead, root, versions,
      versionLabel: versions.length > 1 ? `v${versions.length}` : '',
      articleId: versions.find(item => item.articleId)?.articleId ?? null,
      articleTitle: versions.find(item => item.articleTitle)?.articleTitle ?? '',
      articleUpdatedAt: versions.reduce((max, item) => (String(item.articleUpdatedAt) > max ? String(item.articleUpdatedAt) : max), ''),
      inUse: versions.some(item => item.inUse),
    }
  })
}

export function cardKind(card) {
  const prefix = String(card.chainKey).split(':')[0]
  return ['cover', 'inline', 'body'].includes(prefix) ? prefix : 'asset'
}

export function matchesQuery(card, query) {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return true
  return card.versions.some(item => [item.articleTitle, item.prompt, item.title, item.anchorText]
    .some(value => String(value ?? '').toLowerCase().includes(q)))
}

export function buildLibrarySections(items, { kind = 'all', query = '', layout = 'article', historyOpen = new Set() } = {}) {
  const cards = groupByChain(items)
    .filter(card => kind === 'all' || cardKind(card) === kind)
    .filter(card => matchesQuery(card, query))
  if (!cards.length) return []
  const newestFirst = (a, b) => String(b.lead.createdAt ?? '').localeCompare(String(a.lead.createdAt ?? ''))
  if (layout === 'flat') return [{ id: 'flat', title: '', cards: [...cards].sort(newestFirst), hiddenCovers: 0 }]
  const sections = []
  const free = cards.filter(card => !card.articleId).sort(newestFirst)
  if (free.length) sections.push({ id: 'assets', title: '素材区', cards: free, hiddenCovers: 0 })
  const byArticle = new Map()
  for (const card of cards.filter(item => item.articleId)) {
    const list = byArticle.get(card.articleId) ?? []
    list.push(card)
    byArticle.set(card.articleId, list)
  }
  const order = { cover: 0, inline: 1, body: 2, asset: 3 }
  const articleSections = [...byArticle.entries()].map(([id, list]) => {
    const sorted = [...list].sort((a, b) => order[cardKind(a)] - order[cardKind(b)] || Number(b.inUse) - Number(a.inUse) || newestFirst(a, b))
    const open = historyOpen.has(id) || kind === 'cover'
    const visible = open ? sorted : sorted.filter(card => cardKind(card) !== 'cover' || card.inUse)
    return {
      id, title: list[0].articleTitle, cards: visible,
      hiddenCovers: open ? 0 : sorted.length - visible.length,
      updatedAt: list.reduce((max, card) => (card.articleUpdatedAt > max ? card.articleUpdatedAt : max), ''),
    }
  }).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  return [...sections, ...articleSections]
}
```

> 注意：`kind === 'cover'` 时自动展开历史，否则用户点「封面」筛选却只看到在用的那张，会以为数据丢了。

**Step 4: 跑测试确认通过**

Run: `node --test test/library-model.test.js`
Expected: PASS（7 tests）

**Step 5: 提交**

```bash
git add client/library-model.js test/library-model.test.js
git commit -m "feat(library): add client-side grouping and filtering model"
```

---

### Task 5: 图库页、导航与跳转

**Files:**
- Create: `client/library.jsx`
- Modify: `client/state.js`（加 `loadLibrary` / `libraryPost` / `uploadLibraryImage`）
- Modify: `client/app.jsx`（`ICONS.images`、`MODULES`、`Studio` 渲染分支、`paperJump` 消费）
- Modify: `client/styles.css`（追加 `.ws-lib-*` 样式）
- Test: `test/library-model.test.js` 已覆盖逻辑；本 Task 以构建 + 本地预览人工验证为准

**Step 1: `client/state.js` 追加请求助手（放在 `uploadImage` 之后）**

```js
export async function loadLibrary({ quiet = false } = {}) {
  try {
    const library = await request('library')
    setState({ library, libraryError: null })
    return library
  } catch (err) {
    setState({ libraryError: err.message })
    if (!quiet) toast(err.message, true)
    return null
  }
}

export async function libraryPost(path, body = {}) {
  setState({ libraryPending: path })
  try {
    const library = await postJson(path, body)
    setState({ library })
    return library
  } catch (err) {
    toast(err.message, true)
    return null
  } finally {
    setState({ libraryPending: null })
  }
}

export async function uploadLibraryImage(blob, params = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value != null && value !== ''))
  const library = await request(`library/upload?${query}`, {
    method: 'POST', headers: { 'content-type': blob.type || 'image/png' }, body: blob,
  })
  setState({ library })
  return library
}
```

**Step 2: `client/app.jsx` 改导航**

在 `ICONS`（`client/app.jsx:48`）里加：

```js
  images: 'M2.5 3h11v10h-11zM2.5 10.5l3-3 2.5 2.5 2-2 3.5 3.5M10.5 6.2h.01',
```

`MODULES`（`client/app.jsx:4397`）改为：

```js
const MODULES = [
  { id: 'prep', label: '备稿', icon: 'materials' },
  { id: 'paper', label: '稿面', icon: 'doc' },
  { id: 'images', label: '图库', icon: 'images' },
  { id: 'schedule', label: '排期', icon: 'schedule' },
  { id: 'insights', label: '复盘', icon: 'insights', title: '复盘', lead: '导入公众号后台导出的数据，看哪种写法读的人更多。', points: ['单篇阅读、账号每日趋势按篇对比', '成稿时记下的标题套路、横幅和皮肤，可以拿来比较', '从数据里提炼出的规则，确认后写进写作 skill'] },
  { id: 'skills', label: '技能', icon: 'skills' },
]
```

顶部 import 加 `import { LibraryView } from './library.jsx'`，`Studio` 渲染分支（`client/app.jsx:5254` 附近）加：

```js
  else if (item.id === 'images') content = <LibraryView />
```

**Step 3: 段落跳转**

图库点「插图 / 正文图」的文章名时，先 `openArticleInPaper(articleId)`，再 `setState({ paperJump: { articleId, blockId } })`。在 `PaperModule` 中 `jumpToReview` 定义之后（`client/app.jsx:4762`）加：

```js
  const paperJump = useStudio(s => s.paperJump)
  React.useEffect(() => {
    if (!paperJump || paperJump.articleId !== article.id) return
    setState({ paperJump: null })
    requestAnimationFrame(() => jumpToReview(paperJump.blockId))
  }, [paperJump, article.id])
```

**Step 4: 新建 `client/library.jsx`（第 1 期只读版本，后续 Task 逐步加按钮）**

```jsx
// client/library.jsx
import React from 'react'
import { buildLibrarySections, cardKind, KIND_LABELS, LIBRARY_FILTERS } from './library-model.js'
import { openArticleInPaper } from './prep-shared.jsx'
import { apiUrl } from './runtime.js'
import { copyText, loadLibrary, setState, useStudio } from './state.js'

function usePoll(active, fn, ms) {
  React.useEffect(() => {
    if (!active) return undefined
    const timer = setInterval(fn, ms)
    return () => clearInterval(timer)
  }, [active, ms])
}

export function LibraryView() {
  const library = useStudio(s => s.library)
  const error = useStudio(s => s.libraryError)
  const [kind, setKind] = React.useState('all')
  const [query, setQuery] = React.useState('')
  const [layout, setLayout] = React.useState('article')
  const [historyOpen, setHistoryOpen] = React.useState(() => new Set())
  const [freeOpen, setFreeOpen] = React.useState(true)
  React.useEffect(() => { loadLibrary() }, [])
  usePoll(Boolean(library?.jobs?.some(job => job.status === 'running')), () => loadLibrary({ quiet: true }), 1500)
  const sections = React.useMemo(
    () => buildLibrarySections(library?.items ?? [], { kind, query, layout, historyOpen }),
    [library, kind, query, layout, historyOpen],
  )
  const toggleHistory = id => setHistoryOpen(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  if (!library) {
    return <div className="ws-center">{error ? <p className="ws-muted">图库加载失败：{error}</p> : <span className="ws-shimmer">正在整理图库…</span>}</div>
  }
  const total = library.items.length
  return (
    <section className="ws-lib" aria-label="图库">
      <header className="ws-lib-head">
        <div className="ws-lib-title">
          <h1>图库</h1>
          <p className="ws-lib-sub">{total ? `${library.articles.length} 篇稿件 · ${total} 张图` : '还没有图'}</p>
        </div>
        <div className="ws-lib-tools">
          <div className="ws-lib-seg" role="tablist" aria-label="图片类型">
            {LIBRARY_FILTERS.map(filter => (
              <button key={filter.id} type="button" role="tab" aria-selected={kind === filter.id} className={kind === filter.id ? 'is-on' : ''} onClick={() => setKind(filter.id)}>
                {filter.label}{filter.id !== 'all' && library.counts[filter.id] ? <small>{library.counts[filter.id]}</small> : null}
              </button>
            ))}
          </div>
          <label className="ws-lib-search">
            <span className="ws-sr">搜索图库</span>
            <input type="search" value={query} placeholder="搜文章标题或提示词" onChange={event => setQuery(event.target.value)} />
          </label>
          <div className="ws-lib-seg is-quiet" role="tablist" aria-label="排列方式">
            <button type="button" role="tab" aria-selected={layout === 'article'} className={layout === 'article' ? 'is-on' : ''} onClick={() => setLayout('article')}>按文章</button>
            <button type="button" role="tab" aria-selected={layout === 'flat'} className={layout === 'flat' ? 'is-on' : ''} onClick={() => setLayout('flat')}>平铺</button>
          </div>
        </div>
      </header>
      {library.failedArticles ? <p className="ws-lib-problem">{library.failedArticles} 篇稿件读取失败，它们的图没有列出来。</p> : null}
      {!sections.length ? (
        <div className="ws-lib-empty">
          <p>{total ? '没有符合条件的图。' : '这里会收齐你的封面、插图和正文图片。'}</p>
        </div>
      ) : sections.map(section => (
        <LibrarySection
          key={section.id}
          section={section}
          collapsed={section.id === 'assets' && !freeOpen}
          onToggleCollapsed={section.id === 'assets' ? () => setFreeOpen(open => !open) : null}
          historyOpen={historyOpen.has(section.id)}
          onToggleHistory={() => toggleHistory(section.id)}
        />
      ))}
    </section>
  )
}

function LibrarySection({ section, collapsed, onToggleCollapsed, historyOpen, onToggleHistory }) {
  const isArticle = section.id !== 'assets' && section.id !== 'flat'
  return (
    <section className="ws-lib-section" aria-label={section.title || '全部图片'}>
      {section.title ? (
        <header className="ws-lib-section-head">
          {isArticle
            ? <button type="button" className="ws-lib-article" onClick={() => openArticleInPaper(section.id)}>{section.title}</button>
            : <button type="button" className="ws-lib-article" aria-expanded={!collapsed} onClick={onToggleCollapsed}>{section.title}</button>}
          <span className="ws-lib-count">{section.cards.length}</span>
          {isArticle && (section.hiddenCovers || historyOpen) ? (
            <button type="button" className="ws-lib-history" aria-pressed={historyOpen} onClick={onToggleHistory}>
              {historyOpen ? '收起历史候选' : `含 ${section.hiddenCovers} 张历史候选`}
            </button>
          ) : null}
        </header>
      ) : null}
      {collapsed ? null : (
        <ul className="ws-lib-grid">
          {section.cards.map(card => <LibraryCard key={card.chainKey} card={card} />)}
        </ul>
      )}
    </section>
  )
}

function LibraryCard({ card }) {
  const [broken, setBroken] = React.useState(Boolean(card.lead.broken))
  const kind = cardKind(card)
  const lead = card.lead
  const jump = async () => {
    if (!card.articleId) return
    const opened = await openArticleInPaper(card.articleId)
    if (opened && lead.anchorBlockId) setState({ paperJump: { articleId: card.articleId, blockId: lead.anchorBlockId } })
  }
  return (
    <li className={`ws-lib-card is-${kind}${broken ? ' is-broken' : ''}`}>
      <figure className="ws-lib-thumb">
        {broken
          ? <div className="ws-lib-broken" role="img" aria-label="图片链接失效">链接失效</div>
          : <img src={apiUrl(lead.url)} alt={lead.title || lead.anchorText || KIND_LABELS[kind]} loading="lazy" decoding="async" onError={() => setBroken(true)} />}
        <figcaption className="ws-lib-tags">
          <span className="ws-lib-kind">{KIND_LABELS[kind]}</span>
          {card.inUse ? <span className="ws-lib-inuse" title="文章正在使用">在用</span> : null}
          {card.versionLabel ? <span className="ws-lib-version">{card.versionLabel}</span> : null}
        </figcaption>
      </figure>
      <div className="ws-lib-meta">
        {card.articleId
          ? <button type="button" className="ws-lib-link" onClick={jump}>{card.articleTitle}</button>
          : <span className="ws-lib-free">{lead.prompt ? lead.prompt.slice(0, 24) : '未绑定'}</span>}
        {lead.anchorText ? <span className="ws-lib-anchor">「{lead.anchorText}」</span> : null}
      </div>
      <div className="ws-lib-actions">
        <a className="ws-lib-act" href={apiUrl(`${lead.url}${lead.url.includes('?') ? '&' : '?'}download=1`)} download>下载</a>
        {lead.prompt ? <button type="button" className="ws-lib-act" onClick={() => copyText(lead.prompt, '已复制提示词')}>复制提示词</button> : null}
      </div>
    </li>
  )
}
```

> 正文图是外链时 `download` 链接会直接打开远程地址，这是预期行为；远程图片不提供下载按钮更好，在实现里对 `kind === 'body' && /^https?:/.test(lead.url)` 隐藏「下载」。

**Step 5: `client/styles.css` 追加样式（以原型 `docs/mockups/image-library/index.html` 为准微调）**

```css
/* ---------- 图库 ---------- */
.ws-lib { padding: 28px 36px 64px; overflow: auto; height: 100%; }
.ws-lib-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; flex-wrap: wrap; padding-bottom: 20px; border-bottom: 1px solid var(--line); }
.ws-lib-title h1 { font-family: var(--dh-serif, 'Songti SC', serif); font-size: 30px; font-weight: 600; margin: 0; letter-spacing: 0.04em; color: var(--ink); }
.ws-lib-sub { margin: 6px 0 0; font-size: 12px; color: var(--ink3); font-variant-numeric: tabular-nums; }
.ws-lib-tools { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.ws-lib-search input { width: 220px; height: 32px; padding: 0 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--card); color: var(--ink); font-size: 13px; }
.ws-lib-search input:focus-visible { outline: 2px solid var(--ink); outline-offset: 1px; }
.ws-lib-problem { margin: 16px 0 0; font-size: 12px; color: var(--accent); }
.ws-lib-section { margin-top: 32px; }
.ws-lib-section-head { display: flex; align-items: baseline; gap: 10px; margin-bottom: 14px; }
.ws-lib-article { all: unset; cursor: pointer; font-family: var(--dh-serif, 'Songti SC', serif); font-size: 18px; color: var(--ink); text-wrap: balance; word-break: keep-all; overflow-wrap: anywhere; }
.ws-lib-article:hover { text-decoration: underline; text-underline-offset: 4px; text-decoration-color: var(--line); }
.ws-lib-article:focus-visible { outline: 2px solid var(--ink); outline-offset: 3px; border-radius: 2px; }
.ws-lib-count { font-size: 12px; color: var(--ink3); font-variant-numeric: tabular-nums; }
.ws-lib-history { all: unset; cursor: pointer; margin-left: auto; font-size: 12px; color: var(--ink2); border-bottom: 1px dashed var(--line); }
.ws-lib-grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(232px, 1fr)); gap: 20px 18px; }
.ws-lib-card { position: relative; display: flex; flex-direction: column; gap: 8px; }
.ws-lib-thumb { position: relative; margin: 0; aspect-ratio: 16 / 10; border-radius: 6px; overflow: hidden; background: var(--hair); box-shadow: 0 0 0 1px var(--line); }
.ws-lib-card.is-cover .ws-lib-thumb { aspect-ratio: 47 / 20; }
.ws-lib-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; transition: transform var(--dur-fast) var(--ease-out); }
.ws-lib-card:hover .ws-lib-thumb img { transform: scale(1.015); }
.ws-lib-tags { position: absolute; left: 8px; top: 8px; display: flex; gap: 6px; }
.ws-lib-kind, .ws-lib-version, .ws-lib-inuse { font-size: 11px; line-height: 18px; padding: 0 6px; border-radius: 3px; background: color-mix(in srgb, var(--card) 88%, transparent); color: var(--ink); backdrop-filter: blur(6px); }
.ws-lib-inuse::before { content: ''; display: inline-block; width: 5px; height: 5px; border-radius: 50%; background: var(--ok, #2D6A4F); margin-right: 4px; vertical-align: 1px; }
.ws-lib-broken { display: grid; place-items: center; height: 100%; font-size: 12px; color: var(--accent); background: repeating-linear-gradient(135deg, var(--hair) 0 6px, transparent 6px 12px); }
.ws-lib-meta { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ws-lib-link { all: unset; cursor: pointer; font-size: 13px; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ws-lib-link:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
.ws-lib-free, .ws-lib-anchor { font-size: 12px; color: var(--ink3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ws-lib-actions { position: absolute; right: 8px; top: 8px; display: flex; gap: 4px; opacity: 0; transition: opacity var(--dur-fast) var(--ease-out); }
.ws-lib-card:hover .ws-lib-actions, .ws-lib-card:focus-within .ws-lib-actions { opacity: 1; }
.ws-lib-act { all: unset; cursor: pointer; font-size: 12px; line-height: 24px; padding: 0 8px; border-radius: 4px; background: var(--card); color: var(--ink); box-shadow: 0 0 0 1px var(--line); }
.ws-lib-act:focus-visible { outline: 2px solid var(--ink); outline-offset: 1px; }
.ws-lib-empty { margin-top: 96px; text-align: center; color: var(--ink2); font-size: 14px; }
.ws-lib-seg { display: inline-flex; padding: 2px; border-radius: 8px; background: var(--hair); gap: 2px; }
.ws-lib-seg > button { all: unset; cursor: pointer; font-size: 12px; line-height: 26px; padding: 0 12px; border-radius: 6px; color: var(--ink2); transition: background var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out); }
.ws-lib-seg > button.is-on { background: var(--card); color: var(--ink); box-shadow: 0 0 0 1px var(--line); }
.ws-lib-seg > button:focus-visible { outline: 2px solid var(--ink); outline-offset: 1px; }
.ws-lib-seg.is-quiet { background: transparent; }
.ws-lib-quiet { border-color: transparent; background: transparent; }
.ws-lib-check { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--ink2); }
.ws-lib-count-hint { font-size: 11px; color: var(--ink3); font-variant-numeric: tabular-nums; }
.ws-lib-field-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
@media (prefers-reduced-motion: reduce) { .ws-lib-thumb img, .ws-lib-actions, .ws-lib-seg > button { transition: none; } }
```

> 复用的现有类只有 `.ws-sr` / `.ws-center` / `.ws-shimmer` / `.ws-muted` / `.ws-grow` / `.ws-btn`（主按钮写 `ws-btn is-primary`）/ `.ws-icon-btn` / `.ws-field` / `.ws-note` / `.ws-link` / `.ws-scrim` + `.ws-dialog` / `.ws-dialog-head` / `.ws-dialog-title` / `.ws-dialog-foot`。仓库里没有通用的 `.ws-seg`，分段控件统一用上面新增的 `.ws-lib-seg`。衬线字体变量是 `--dh-serif`。新增 token 只用设计稿第 4 节列出的那些。

**Step 6: 构建与人工验证**

Run: `npm run build && npm test`
Expected: 全部 PASS，`dist/client.js` 正常输出

Run: `npm run dev`，打开 http://127.0.0.1:4173：
- 左侧栏顺序是 备稿 / 稿面 / 图库 / 排期 / 复盘 / 技能
- 新建一篇稿，插入一张外链图片，回到图库能看到「正文图」卡片；点文章名跳到稿面并高亮那一段
- 把外链改成不存在的地址，卡片显示「链接失效」
- 刊物 / 简约、浅色 / 深色四种组合都检查一遍对比度与边框

**Step 8: 提交**

```bash
git add client/library.jsx client/state.js client/app.jsx client/styles.css rules/AGENTS.md
git commit -m "feat(library): add read-only image library module"
```

---

## Phase 2 · 素材库与生图

### Task 6: 抽出无依赖的图片尺寸读取 `src/image-meta.js`

> 素材库保存时要记录宽高，但 `src/image-crop.js` 顶部 import 了 pngjs/jpeg-js（只能经 dist 使用）。把纯头部解析抽出来，两边共用。

**Files:**
- Create: `src/image-meta.js`
- Modify: `src/image-crop.js`（删除本地 `pngDimensions` / `jpegDimensions`，改为 import）
- Test: `test/image-meta.test.js`

**Step 1: 写失败测试**

```js
// test/image-meta.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import jpeg from 'jpeg-js'
import { PNG } from 'pngjs'
import { detectImageFormat, imageDimensions } from '../src/image-meta.js'

const png = (width, height) => PNG.sync.write({ width, height, data: Buffer.alloc(width * height * 4, 255) })
const jpg = (width, height) => jpeg.encode({ width, height, data: Buffer.alloc(width * height * 4, 128) }, 80).data

test('识别 PNG / JPEG 格式与尺寸', () => {
  assert.equal(detectImageFormat(png(3, 2)), 'png')
  assert.equal(detectImageFormat(jpg(4, 5)), 'jpeg')
  assert.deepEqual(imageDimensions(png(3, 2)), { format: 'png', width: 3, height: 2 })
  assert.deepEqual(imageDimensions(jpg(4, 5)), { format: 'jpeg', width: 4, height: 5 })
})

test('其他格式返回 null', () => {
  assert.equal(detectImageFormat(Buffer.from('GIF89a......')), null)
  assert.equal(imageDimensions(Buffer.from('nope')), null)
})
```

**Step 2: 跑测试确认失败**

Run: `node --test test/image-meta.test.js`
Expected: FAIL，模块不存在

**Step 3: 实现**

```js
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
```

`src/image-crop.js`：删掉 `SOF_MARKERS`、`pngDimensions`、`jpegDimensions` 三段定义，顶部加：

```js
import { jpegDimensions, pngDimensions } from './image-meta.js'
```

**Step 4: 跑测试确认通过**

Run: `node --test test/image-meta.test.js test/image-crop.test.js test/cover.test.js`
Expected: PASS（新增 2 tests，裁切与封面回归通过）

**Step 5: 提交**

```bash
git add src/image-meta.js src/image-crop.js test/image-meta.test.js
git commit -m "refactor(image): extract header-only image dimension parsing"
```

---

### Task 7: 像素工具 `src/image-ops.js`（裁切、缩放）并打包

**Files:**
- Create: `src/image-ops.js`
- Modify: `scripts/build.mjs`（新增 `dist/image-ops.mjs`）
- Test: `test/image-ops.test.js`

**Step 1: 写失败测试**

```js
// test/image-ops.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { cropToAspect, decodeImage, encodeImage, fitToSize, resizeBilinear, toRatio } from '../src/image-ops.js'

const solid = (width, height, [r, g, b]) => {
  const data = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i++) data.set([r, g, b, 255], i * 4)
  return { width, height, data }
}

test('decode / encode PNG 往返', () => {
  const buffer = PNG.sync.write(solid(4, 3, [10, 20, 30]))
  const image = decodeImage(buffer)
  assert.deepEqual([image.width, image.height, image.format], [4, 3, 'png'])
  assert.deepEqual([...image.data.subarray(0, 4)], [10, 20, 30, 255])
  assert.equal(decodeImage(encodeImage(image, 'jpeg')).format, 'jpeg')
})

test('cropToAspect 居中裁切到目标比例', () => {
  const out = cropToAspect(solid(200, 100, [0, 0, 0]), 1, 1)
  assert.deepEqual([out.width, out.height], [100, 100])
  const wide = cropToAspect(solid(100, 100, [0, 0, 0]), 47, 20)
  assert.deepEqual([wide.width, wide.height], [100, 43])
})

test('resizeBilinear 保持纯色不变并改变尺寸', () => {
  const out = resizeBilinear(solid(10, 10, [200, 100, 50]), 3, 7)
  assert.deepEqual([out.width, out.height], [3, 7])
  assert.deepEqual([...out.data.subarray(0, 4)], [200, 100, 50, 255])
})

test('fitToSize = 先裁比例再缩放', () => {
  const out = fitToSize(solid(300, 100, [1, 2, 3]), 64, 64)
  assert.deepEqual([out.width, out.height], [64, 64])
})

test('toRatio 输出指定比例的 PNG', () => {
  const buffer = PNG.sync.write(solid(160, 90, [5, 5, 5]))
  const out = decodeImage(toRatio(buffer, [1, 1]))
  assert.equal(out.width, out.height)
  assert.equal(out.format, 'png')
})

test('超大图片在解码前被拒绝', () => {
  const header = PNG.sync.write(solid(1, 1, [0, 0, 0]))
  header.writeUInt32BE(50_000, 16)
  header.writeUInt32BE(50_000, 20)
  assert.throws(() => decodeImage(header), /图片尺寸超出/)
})
```

**Step 2: 跑测试确认失败**

Run: `node --test test/image-ops.test.js`
Expected: FAIL，模块不存在

**Step 3: 实现**

```js
// src/image-ops.js
// 图库像素工具：解码、编码、居中裁切、双线性缩放；Phase 4 追加 mask 羽化与回贴。
// 依赖 pngjs/jpeg-js，运行时只能经 dist/image-ops.mjs 使用（见 scripts/build.mjs）。
import jpeg from 'jpeg-js'
import { PNG } from 'pngjs'
import { imageDimensions } from './image-meta.js'

export const MAX_PIXELS = 4096 * 3072

export function decodeImage(buffer) {
  const meta = imageDimensions(buffer)
  if (!meta) throw Object.assign(new Error('只支持 PNG 或 JPEG 图片。'), { status: 400 })
  if (!meta.width || !meta.height || meta.width * meta.height > MAX_PIXELS) {
    throw Object.assign(new Error('图片尺寸超出处理上限。'), { status: 400 })
  }
  const decoded = meta.format === 'jpeg' ? jpeg.decode(buffer, { useTArray: false }) : PNG.sync.read(buffer)
  const data = Buffer.isBuffer(decoded.data) ? decoded.data : Buffer.from(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength)
  return { width: decoded.width, height: decoded.height, data, format: meta.format }
}

export function encodeImage({ width, height, data }, format = 'png') {
  return format === 'jpeg'
    ? Buffer.from(jpeg.encode({ width, height, data }, 92).data)
    : PNG.sync.write({ width, height, data })
}

export function cropToAspect(src, aw, ah) {
  const target = aw / ah
  let width = src.width
  let height = src.height
  if (width / height > target) width = Math.max(1, Math.round(height * target))
  else height = Math.max(1, Math.round(width / target))
  if (width === src.width && height === src.height) return src
  const left = Math.floor((src.width - width) / 2)
  const top = Math.floor((src.height - height) / 2)
  const data = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    const start = ((top + y) * src.width + left) * 4
    src.data.copy(data, y * width * 4, start, start + width * 4)
  }
  return { width, height, data }
}

export function resizeBilinear(src, width, height) {
  if (src.width === width && src.height === height) return src
  const data = Buffer.alloc(width * height * 4)
  const sx = src.width / width
  const sy = src.height / height
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, (y + 0.5) * sy - 0.5)
    const y0 = Math.min(src.height - 1, Math.floor(fy))
    const y1 = Math.min(src.height - 1, y0 + 1)
    const wy = fy - y0
    for (let x = 0; x < width; x++) {
      const fx = Math.max(0, (x + 0.5) * sx - 0.5)
      const x0 = Math.min(src.width - 1, Math.floor(fx))
      const x1 = Math.min(src.width - 1, x0 + 1)
      const wx = fx - x0
      const i00 = (y0 * src.width + x0) * 4
      const i01 = (y0 * src.width + x1) * 4
      const i10 = (y1 * src.width + x0) * 4
      const i11 = (y1 * src.width + x1) * 4
      const o = (y * width + x) * 4
      for (let c = 0; c < 4; c++) {
        const top = src.data[i00 + c] * (1 - wx) + src.data[i01 + c] * wx
        const bottom = src.data[i10 + c] * (1 - wx) + src.data[i11 + c] * wx
        data[o + c] = Math.round(top * (1 - wy) + bottom * wy)
      }
    }
  }
  return { width, height, data }
}

export function fitToSize(src, width, height) {
  return resizeBilinear(cropToAspect(src, width, height), width, height)
}

export function toRatio(buffer, [aw, ah], format = 'png') {
  return encodeImage(cropToAspect(decodeImage(buffer), aw, ah), format)
}
```

`scripts/build.mjs` 在 `await build(imageCrop)` 之后加：

```js
await build({
  ...imageCrop,
  stdin: { contents: "export * from './src/image-ops.js'", resolveDir: process.cwd() },
  outfile: 'dist/image-ops.mjs',
})
```

**Step 4: 跑测试确认通过**

Run: `npm run build && node --test test/image-ops.test.js`
Expected: PASS（6 tests），`dist/image-ops.mjs` 生成

**Step 5: 提交**

```bash
git add src/image-ops.js scripts/build.mjs test/image-ops.test.js
git commit -m "feat(image): add pure-JS crop and bilinear resize ops"
```

---

### Task 8: 素材库写入：保存、记录、版本链、绑定记录

**Files:**
- Modify: `src/image-library.js`（追加）
- Test: `test/image-library.test.js`

**约定：**
- `addAssetRecord(state, input)` 计算 `chainKey`：`parentRef.kind === 'asset'` 取父素材的 `chainKey`；其他 `parentRef` 取 `refKey(parentRef)`；没有父图取自己的 `asset:<id>`。
- `removeAssetRecord(state, id)`：子素材的 `parentRef` 改指向被删素材的 `parentRef`（链不断），`chainKey` 不变。
- 上限：素材 2000 张，单张 24 MB，提示词 4000 字，标注图层 200 个。

**Step 1: 写失败测试**

```js
// test/image-library.test.js
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { addAssetRecord, addBinding, LIBRARY_EMPTY, readLibraryFile, removeAssetRecord, removeLibraryFile, saveLibraryFile } from '../src/image-library.js'

const png = PNG.sync.write({ width: 4, height: 2, data: Buffer.alloc(32, 200) })
const root = () => mkdtempSync(join(tmpdir(), 'ws-image-library-'))

test('saveLibraryFile 校验格式并原子写入，返回尺寸', async () => {
  const dir = root()
  const saved = await saveLibraryFile(dir, png)
  assert.equal(saved.format, 'png')
  assert.deepEqual([saved.width, saved.height], [4, 2])
  assert.deepEqual(await readLibraryFile(dir, saved.id, 'png'), png)
  const files = await readdir(join(dir, 'images'))
  assert.deepEqual(files, [`${saved.id}.png`])
  await assert.rejects(saveLibraryFile(dir, Buffer.from('GIF89a……')), /只支持 PNG 或 JPEG/)
  await removeLibraryFile(dir, saved.id, 'png')
  await assert.rejects(readLibraryFile(dir, saved.id, 'png'), /素材文件不存在/)
})

test('addAssetRecord 计算 chainKey', () => {
  const state = structuredClone(LIBRARY_EMPTY)
  const file = { id: '11111111-1111-4111-8111-111111111111', format: 'png', width: 4, height: 2, bytes: 10 }
  const free = addAssetRecord(state, { file, origin: 'generate', prompt: '鲸鱼' })
  assert.equal(free.chainKey, `asset:${file.id}`)
  const refined = addAssetRecord(state, {
    file: { ...file, id: '22222222-2222-4222-8222-222222222222' }, origin: 'refine',
    parentRef: { kind: 'cover', articleId: 'a1', imageId: 'c1' },
  })
  assert.equal(refined.chainKey, 'cover:a1:c1')
  const again = addAssetRecord(state, {
    file: { ...file, id: '33333333-3333-4333-8333-333333333333' }, origin: 'refine',
    parentRef: { kind: 'asset', assetId: refined.id },
  })
  assert.equal(again.chainKey, 'cover:a1:c1')
})

test('addAssetRecord 拒绝非法来源与超长提示词', () => {
  const state = structuredClone(LIBRARY_EMPTY)
  const file = { id: '11111111-1111-4111-8111-111111111111', format: 'png', width: 1, height: 1, bytes: 1 }
  assert.throws(() => addAssetRecord(state, { file, origin: 'hack' }), /来源无效/)
  assert.throws(() => addAssetRecord(state, { file, origin: 'generate', prompt: 'x'.repeat(4001) }), /提示词/)
})

test('removeAssetRecord 让子版本接到祖父，链不断', () => {
  const state = structuredClone(LIBRARY_EMPTY)
  const mk = (n, parentRef) => addAssetRecord(state, { file: { id: `${n}${n}${n}${n}${n}${n}${n}${n}-${n}${n}${n}${n}-4${n}${n}${n}-8${n}${n}${n}-${n.repeat(12)}`, format: 'png', width: 1, height: 1, bytes: 1 }, origin: 'refine', parentRef })
  const v1 = mk('1', { kind: 'inline', articleId: 'a', diagramId: 'd' })
  const v2 = mk('2', { kind: 'asset', assetId: v1.id })
  const v3 = mk('3', { kind: 'asset', assetId: v2.id })
  removeAssetRecord(state, v2.id)
  assert.deepEqual(state.assets.find(item => item.id === v3.id).parentRef, { kind: 'asset', assetId: v1.id })
  assert.equal(state.assets.length, 2)
})

test('addBinding 记录绑定去重', () => {
  const state = structuredClone(LIBRARY_EMPTY)
  const asset = addAssetRecord(state, { file: { id: '11111111-1111-4111-8111-111111111111', format: 'png', width: 1, height: 1, bytes: 1 }, origin: 'generate' })
  addBinding(state, asset.id, { target: 'cover', articleId: 'a1', at: '2026-12-06T00:00:00.000Z' })
  addBinding(state, asset.id, { target: 'cover', articleId: 'a1', at: '2026-12-07T00:00:00.000Z' })
  assert.equal(state.assets[0].bindings.length, 1)
  assert.equal(state.assets[0].bindings[0].at, '2026-12-07T00:00:00.000Z')
})
```

**Step 2: 跑测试确认失败**

Run: `node --test test/image-library.test.js`
Expected: FAIL，`saveLibraryFile is not a function`

**Step 3: 实现（追加到 `src/image-library.js`）**

```js
import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { imageDimensions } from './image-meta.js'
import { refKey } from './library-aggregate.js'

export const LIBRARY_LIMITS = { maxBytes: 24 * 1024 * 1024, maxAssets: 2000, maxPrompt: 4000, maxAnnotations: 200 }
export const ASSET_ORIGINS = ['generate', 'img2img', 'upload', 'refine', 'inpaint', 'rewrite', 'snapshot']
export const BINDING_TARGETS = ['cover', 'inline', 'bag', 'apply']

export async function saveLibraryFile(root, buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw Object.assign(new Error('图片内容不能为空。'), { status: 400 })
  if (buffer.length > LIBRARY_LIMITS.maxBytes) throw Object.assign(new Error('图片不能超过 24 MB。'), { status: 400 })
  const meta = imageDimensions(buffer)
  if (!meta) throw Object.assign(new Error('只支持 PNG 或 JPEG 图片。'), { status: 400 })
  const dir = join(root, 'images')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const id = randomUUID()
  const temporary = join(dir, `.${id}.tmp`)
  try {
    await writeFile(temporary, buffer, { mode: 0o600 })
    await rename(temporary, join(dir, `${id}.${meta.format}`))
  } catch (err) {
    await rm(temporary, { force: true }).catch(() => {})
    throw Object.assign(new Error(`素材保存失败：${err.message}`), { cause: err })
  }
  return { id, format: meta.format, width: meta.width, height: meta.height, bytes: buffer.length }
}

export async function removeLibraryFile(root, id, format) {
  assertAssetId(id)
  if (!LIBRARY_FORMATS.includes(format)) return
  await rm(join(root, 'images', `${id}.${format}`), { force: true })
}

function cleanText(value, max, label) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text.length > max) throw Object.assign(new Error(`${label}不能超过 ${max} 字。`), { status: 400 })
  return text
}

export function addAssetRecord(state, { file, origin, prompt = '', provider = '', model = '', parentRef = null, annotations = null, now = new Date().toISOString() }) {
  state.assets ??= []
  if (state.assets.length >= LIBRARY_LIMITS.maxAssets) throw Object.assign(new Error(`素材库已满（${LIBRARY_LIMITS.maxAssets} 张），请先删除不用的素材。`), { status: 400 })
  if (!ASSET_ORIGINS.includes(origin)) throw Object.assign(new Error('素材来源无效。'), { status: 400 })
  assertAssetId(file?.id)
  if (annotations != null && (!Array.isArray(annotations) || annotations.length > LIBRARY_LIMITS.maxAnnotations)) {
    throw Object.assign(new Error(`标注最多 ${LIBRARY_LIMITS.maxAnnotations} 个。`), { status: 400 })
  }
  let chainKey = `asset:${file.id}`
  if (parentRef?.kind === 'asset') chainKey = findAsset(state, parentRef.assetId).chainKey
  else if (parentRef) chainKey = refKey(parentRef)
  const record = {
    id: file.id, format: file.format, width: file.width, height: file.height, bytes: file.bytes,
    origin, prompt: cleanText(prompt, LIBRARY_LIMITS.maxPrompt, '提示词'),
    provider: String(provider ?? ''), model: String(model ?? ''),
    parentRef: parentRef ?? null, chainKey, annotations: annotations ?? null,
    bindings: [], createdAt: now,
  }
  state.assets.push(record)
  return record
}

export function removeAssetRecord(state, id) {
  const asset = findAsset(state, id)
  for (const child of state.assets) {
    if (child.parentRef?.kind === 'asset' && child.parentRef.assetId === id) child.parentRef = asset.parentRef
  }
  state.assets = state.assets.filter(item => item.id !== id)
  return asset
}

export function addBinding(state, id, binding) {
  if (!BINDING_TARGETS.includes(binding?.target)) throw Object.assign(new Error('绑定目标无效。'), { status: 400 })
  const asset = findAsset(state, id)
  const same = item => item.target === binding.target && item.articleId === binding.articleId && item.bagId === binding.bagId && item.blockId === binding.blockId
  asset.bindings = [...(asset.bindings ?? []).filter(item => !same(item)), binding]
  return asset
}
```

> `image-library.js` import 了 `library-aggregate.js` 的 `refKey`，而 `library-routes.js` 同时 import 两者，没有循环依赖。

**Step 4: 跑测试确认通过**

Run: `node --test test/image-library.test.js`
Expected: PASS（5 tests）

**Step 5: 提交**

```bash
git add src/image-library.js test/image-library.test.js
git commit -m "feat(library): persist library assets with version chains and bindings"
```

---

### Task 9: 读取任意 `ImageRef` 的字节 `readRefImage`

> 图生图、绑定、精修都要拿到「这张图的原始字节」。四类来源的读法不同，集中在一处。

**Files:**
- Create: `src/library-refs.js`
- Test: `test/library-refs.test.js`

**Step 1: 写失败测试**

```js
// test/library-refs.test.js
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { createArticle } from '../src/article.js'
import { saveInlineImage } from '../src/inline-assets.js'
import { addAssetRecord, LIBRARY_EMPTY, saveLibraryFile } from '../src/image-library.js'
import { readRefImage, toDataUrl } from '../src/library-refs.js'

const png = PNG.sync.write({ width: 2, height: 2, data: Buffer.alloc(16, 90) })

test('读取插图、素材与远程正文图', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-refs-'))
  const article = createArticle({ markdown: '# t\n\n段落\n\n![x](https://img.example.com/a.png)' })
  const assetId = await saveInlineImage(root, png)
  article.inlineDiagrams = [{ id: 'd1', anchorId: article.blocks[0].id, status: 'generated', assetId, format: 'png' }]
  const library = structuredClone(LIBRARY_EMPTY)
  const file = await saveLibraryFile(root, png)
  addAssetRecord(library, { file, origin: 'generate' })
  const fetchImpl = async url => {
    assert.equal(url, 'https://img.example.com/a.png')
    return new Response(png, { headers: { 'content-type': 'image/png' } })
  }
  const ctx = { root, articles: [article], library, fetchImpl }
  assert.deepEqual(await readRefImage(ctx, { kind: 'inline', articleId: article.id, diagramId: 'd1' }), png)
  assert.deepEqual(await readRefImage(ctx, { kind: 'asset', assetId: file.id }), png)
  assert.deepEqual(await readRefImage(ctx, { kind: 'body', articleId: article.id, blockId: article.blocks[1].id, index: 0 }), png)
  assert.match(toDataUrl(png), /^data:image\/png;base64,/)
})

test('远程图片不是图片时报错', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-refs-'))
  const article = createArticle({ markdown: '# t\n\n![x](https://img.example.com/a.png)' })
  const ctx = { root, articles: [article], library: structuredClone(LIBRARY_EMPTY), fetchImpl: async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }) }
  await assert.rejects(readRefImage(ctx, { kind: 'body', articleId: article.id, blockId: article.blocks[0].id, index: 0 }), /不是 PNG 或 JPEG/)
})
```

**Step 2: 跑测试确认失败**

Run: `node --test test/library-refs.test.js`
Expected: FAIL，模块不存在

**Step 3: 实现**

```js
// src/library-refs.js
// 把任意 ImageRef 解析成原始图片字节。正文远程图走受限下载：禁止重定向、限时、限大小、校验魔数。
import { coverRuns } from './duplicate-article.js'
import { readCover } from './cover.js'
import { readInlineImage } from './inline-assets.js'
import { detectImageFormat } from './image-meta.js'
import { findAsset, LIBRARY_LIMITS, readLibraryFile } from './image-library.js'
import { markdownImageDestinations } from './markdown-images.js'
import { readPrepAsset } from './prep.js'

const PREP_RE = /^prep-assets[/\\]([0-9a-f-]{36})\.(png|jpg|gif|webp)$/i

function article404(articles, id) {
  const article = (articles ?? []).find(item => item.id === id && !item.archivedAt)
  if (!article) throw Object.assign(new Error('图片所属文章不存在或已归档。'), { status: 404 })
  return article
}

export function bodySource(article, blockId, index) {
  const block = article.blocks.find(item => item.id === blockId)
  if (!block) throw Object.assign(new Error('这张正文图片所在的段落已经不在了。'), { status: 409 })
  const found = markdownImageDestinations(block.text)[index]
  if (!found) throw Object.assign(new Error('这张正文图片已经被改动，请刷新图库。'), { status: 409 })
  return { block, src: found.src }
}

async function fetchRemote(url, fetchImpl) {
  if (!/^https:\/\//i.test(url)) throw Object.assign(new Error('只支持 https 图片链接。'), { status: 400 })
  const res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw Object.assign(new Error(`图片下载失败（${res.status}），链接可能已失效。`), { status: 409 })
  const declared = Number(res.headers.get('content-length') ?? 0)
  if (declared > LIBRARY_LIMITS.maxBytes) throw Object.assign(new Error('图片超过 24 MB。'), { status: 400 })
  const buffer = Buffer.from(await res.arrayBuffer())
  if (buffer.length > LIBRARY_LIMITS.maxBytes) throw Object.assign(new Error('图片超过 24 MB。'), { status: 400 })
  if (!detectImageFormat(buffer)) throw Object.assign(new Error('这张图片不是 PNG 或 JPEG，暂时不能精修。'), { status: 400 })
  return buffer
}

/** @param {{ root: string, articles: object[], library: object, fetchImpl: Function }} ctx */
export async function readRefImage(ctx, ref) {
  switch (ref?.kind) {
    case 'asset': {
      const asset = findAsset(ctx.library, ref.assetId)
      return readLibraryFile(ctx.root, asset.id, asset.format)
    }
    case 'cover': {
      const article = article404(ctx.articles, ref.articleId)
      const run = coverRuns(article).find(item => item.images?.some(image => image.id === ref.imageId))
      if (!run) throw Object.assign(new Error('这篇文章没有这张封面。'), { status: 404 })
      return readCover(ctx.root, ref.imageId, run.format ?? 'png')
    }
    case 'inline': {
      const article = article404(ctx.articles, ref.articleId)
      const diagram = article.inlineDiagrams?.find(item => item.id === ref.diagramId)
      if (!diagram?.assetId) throw Object.assign(new Error('这条插图还没有生成图片。'), { status: 404 })
      return readInlineImage(ctx.root, diagram.assetId, 'png')
    }
    case 'body': {
      const article = article404(ctx.articles, ref.articleId)
      const { src } = bodySource(article, ref.blockId, ref.index)
      const prep = PREP_RE.exec(src)
      if (prep) {
        const { buffer } = await readPrepAsset(ctx.root, prep[1].toLowerCase(), prep[2].toLowerCase())
        if (!detectImageFormat(buffer)) throw Object.assign(new Error('这张图片不是 PNG 或 JPEG，暂时不能精修。'), { status: 400 })
        return buffer
      }
      return fetchRemote(src, ctx.fetchImpl)
    }
    default:
      throw Object.assign(new Error('无效的图片引用。'), { status: 400 })
  }
}

export function toDataUrl(buffer) {
  const format = detectImageFormat(buffer)
  if (!format) throw Object.assign(new Error('只支持 PNG 或 JPEG 图片。'), { status: 400 })
  return `data:image/${format};base64,${buffer.toString('base64')}`
}
```

**Step 4: 跑测试确认通过**

Run: `node --test test/library-refs.test.js`
Expected: PASS（2 tests）

**Step 5: 提交**

```bash
git add src/library-refs.js test/library-refs.test.js
git commit -m "feat(library): resolve any image reference to raw bytes"
```

---

### Task 10: 生图任务（文生图 / 图生图）

**Files:**
- Create: `src/library-jobs.js`
- Modify: `src/library-routes.js`（`listLibraryJobs` 改为读任务表；新增 `library/generate`、`library/upload`、`library/delete`）
- Test: `test/library-jobs.test.js`

**约定：**
- 比例：`cover` 47:20、`inline` 16:9、`square` 1:1、`portrait` 3:4。生成后统一 `toRatio` 裁成精确比例的 PNG。
- 尺寸参数沿用各家现有写法：Gemini 传 `resolution: '2K'` + `aspectRatio`；百炼用 `宽*高`；其余用 `宽x高`；ChatGPT 订阅尺寸固定，额外传 `aspectRatio` 写进提示词（`chatgptSubPromptWithAspect` 已处理）。
- 风格只接插图风格（`loadInlineStyle`，内容可以直接拼进生图提示词）。封面风格依赖 LLM 先写提示词，第一版不接。
- 任务表按 `store` 存在 `WeakMap`，每个任务一个租约 `acquireJobLeaseSync(root, 'library', 'gen-<jobId 前 8 位>')`，保证启动期孤儿清理不会在生成中途运行。
- 任务结束保留 10 分钟供前端读取结果和错误，之后清理。

**Step 1: 写失败测试**

```js
// test/library-jobs.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { updateSettings } from '../src/settings.js'
import { buildLibraryPrompt, libraryImageOptions } from '../src/library-jobs.js'
import { setupLibrary } from './library-routes.test.js'

const png = PNG.sync.write({ width: 320, height: 180, data: Buffer.alloc(320 * 180 * 4, 120) })
const arkOk = async () => ({ ok: true, status: 200, json: async () => ({ data: [{ b64_json: png.toString('base64') }] }) })

async function waitJobs(request) {
  for (let i = 0; i < 200; i++) {
    const { body } = await request('library')
    if (!body.jobs.some(job => job.status === 'running')) return body
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  assert.fail('生图任务未结束')
}

test('libraryImageOptions 按提供方给出尺寸参数', () => {
  assert.deepEqual(libraryImageOptions('ark', 'inline'), { resolution: '2048x1152', size: '2048x1152' })
  assert.deepEqual(libraryImageOptions('bailian', 'cover'), { resolution: '2048*872', size: '2048*872' })
  assert.deepEqual(libraryImageOptions('gemini', 'square'), { resolution: '2K', size: '2K', aspectRatio: '1:1' })
  assert.equal(libraryImageOptions('chatgpt-sub', 'portrait').aspectRatio, '3:4')
  assert.throws(() => libraryImageOptions('ark', 'weird'), /比例无效/)
})

test('buildLibraryPrompt 拼风格与比例说明', () => {
  const prompt = buildLibraryPrompt({ prompt: '宣纸上的蓝鲸', aspect: 'cover', style: { content: 'STYLE BODY', guidance: 'USE GENTLY' }, hasReference: true })
  assert.match(prompt, /STYLE BODY/)
  assert.match(prompt, /USE GENTLY/)
  assert.match(prompt, /宣纸上的蓝鲸/)
  assert.match(prompt, /2\.35:1/)
  assert.match(prompt, /reference image/i)
})

test('文生图成功后进入素材库，比例被裁成 1:1', async () => {
  const { request, store } = await setupLibrary({ fetchImpl: arkOk })
  await updateSettings(store.root, { arkKey: 'k' })
  const started = await request('library/generate', { prompt: '宣纸上的蓝鲸', aspect: 'square', count: 2 })
  assert.equal(started.status, 200, started.body.error)
  const done = await waitJobs(request)
  const assets = done.items.filter(item => item.kind === 'asset')
  assert.equal(assets.length, 2)
  assert.equal(assets[0].width, assets[0].height)
  assert.equal(assets[0].origin, 'generate')
  assert.equal(done.jobs[0].status, 'succeeded')
})

test('参数校验：空提示词、张数越界、未配置凭证', async () => {
  const { request, store } = await setupLibrary({ fetchImpl: arkOk })
  assert.match((await request('library/generate', { prompt: '  ', aspect: 'square' })).body.error, /提示词/)
  await updateSettings(store.root, { arkKey: 'k' })
  assert.match((await request('library/generate', { prompt: 'x', aspect: 'square', count: 5 })).body.error, /1 至 4/)
})

test('生图失败不入库，错误留在任务上', async () => {
  const failing = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'bad prompt' } }) })
  const { request, store } = await setupLibrary({ fetchImpl: failing })
  await updateSettings(store.root, { arkKey: 'k' })
  await request('library/generate', { prompt: '蓝鲸', aspect: 'inline', count: 1 })
  const done = await waitJobs(request)
  assert.equal(done.items.filter(item => item.kind === 'asset').length, 0)
  assert.equal(done.jobs[0].status, 'failed')
  assert.ok(done.jobs[0].errors[0])
})

test('上传本地图片进入素材库', async () => {
  const { request } = await setupLibrary()
  const { status, body } = await request('library/upload?origin=upload', png)
  assert.equal(status, 200, body.error)
  assert.equal(body.items.filter(item => item.kind === 'asset').length, 1)
})

test('删除素材同时删除文件', async () => {
  const { request } = await setupLibrary()
  const { body } = await request('library/upload?origin=upload', png)
  const id = body.items.find(item => item.kind === 'asset').ref.assetId
  const after = await request('library/delete', { assetId: id })
  assert.equal(after.body.items.filter(item => item.kind === 'asset').length, 0)
  assert.equal((await request(`library/file?id=${id}`)).status, 404)
})
```

**Step 2: 跑测试确认失败**

Run: `npm run build && node --test test/library-jobs.test.js`
Expected: FAIL，模块不存在

**Step 3: 实现 `src/library-jobs.js`**

```js
// src/library-jobs.js
// 图库后台任务：文生图、图生图（Phase 4 追加局部重绘与整图改写）。任务在进程内跑，结果写进素材库。
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { generateCoverImage } from './cover.js'
import { providerMeta } from './cover-options.js'
import { addAssetRecord, libraryStoreFor, saveLibraryFile } from './image-library.js'
import { loadInlineStyle } from './inline-skill.js'
import { acquireJobLeaseSync } from './job-lease.js'
import { readRefImage, toDataUrl } from './library-refs.js'
import { hasImageProviderAuth, readSettings } from './settings.js'

export const LIBRARY_ASPECTS = {
  cover: { ratio: [47, 20], dims: [3008, 1280], bailian: '2048*872', label: '2.35:1', gemini: '21:9' },
  inline: { ratio: [16, 9], dims: [2048, 1152], bailian: '2048*1152', label: '16:9', gemini: '16:9' },
  square: { ratio: [1, 1], dims: [2048, 2048], bailian: '1536*1536', label: '1:1', gemini: '1:1' },
  portrait: { ratio: [3, 4], dims: [1536, 2048], bailian: '1536*2048', label: '3:4', gemini: '3:4' },
}
const KEEP_FINISHED_MS = 10 * 60 * 1000
const jobTables = new WeakMap()

export function libraryImageOptions(provider, aspect) {
  const spec = LIBRARY_ASPECTS[aspect]
  if (!spec) throw Object.assign(new Error('图片比例无效。'), { status: 400 })
  if (provider === 'gemini') return { resolution: '2K', size: '2K', aspectRatio: spec.gemini }
  const dims = provider === 'bailian' ? spec.bailian : `${spec.dims[0]}x${spec.dims[1]}`
  return { resolution: dims, size: dims, ...(provider === 'chatgpt-sub' ? { aspectRatio: spec.gemini } : {}) }
}

export function buildLibraryPrompt({ prompt, aspect, style = null, hasReference = false }) {
  const spec = LIBRARY_ASPECTS[aspect]
  return [
    ...(style ? [style.content, ...(style.guidance ? ['STYLE USAGE GUIDANCE:', style.guidance] : [])] : []),
    ...(hasReference ? ['Use the supplied reference image as the visual starting point. Keep its subject and composition unless the request below says otherwise.'] : []),
    String(prompt).trim(),
    `Compose for a ${spec.label} frame and keep every important element inside the frame. Do not add watermarks or signatures.`,
  ].join('\n\n')
}

function table(store) {
  if (!jobTables.has(store)) jobTables.set(store, new Map())
  return jobTables.get(store)
}

export function listLibraryJobs(store) {
  const jobs = table(store)
  const now = Date.now()
  for (const [id, job] of jobs) if (job.finishedAt && now - job.finishedAt > KEEP_FINISHED_MS) jobs.delete(id)
  return [...jobs.values()].map(({ finishedAt, ...job }) => job).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function resolveImageProvider(root) {
  const settings = await readSettings(root)
  const provider = settings.coverProvider
  const meta = providerMeta(provider)
  if (!(await hasImageProviderAuth(root, settings, provider))) throw Object.assign(new Error(meta.missingKeyError), { status: 400 })
  return {
    provider,
    apiKey: meta.keyField ? settings[meta.keyField] : '',
    model: settings[meta.modelField],
    baseUrl: meta.baseUrlField ? settings[meta.baseUrlField] : '',
  }
}

export async function validateGenerateInput(deps, body) {
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt) throw Object.assign(new Error('请先写一句提示词。'), { status: 400 })
  if (prompt.length > 2000) throw Object.assign(new Error('提示词不能超过 2000 字。'), { status: 400 })
  if (!LIBRARY_ASPECTS[body.aspect]) throw Object.assign(new Error('图片比例无效。'), { status: 400 })
  const count = body.count ?? 1
  if (!Number.isInteger(count) || count < 1 || count > 4) throw Object.assign(new Error('生成张数需要在 1 至 4 之间。'), { status: 400 })
  const style = body.styleId ? await loadInlineStyle(body.styleId, join(deps.store.root, 'skills'), { storeRoot: deps.store.root }) : null
  return { prompt, aspect: body.aspect, count, style, referenceRef: body.referenceRef ?? null, bindTo: body.bindTo ?? null }
}

/** 启动文生图或图生图；立即返回任务对象，结果异步写入素材库。 */
export async function startLibraryGeneration(deps, input, { bindAfter = null } = {}) {
  const { store, fetchImpl, ownerId = null, hostLabel = 'dsh' } = deps
  const provider = await resolveImageProvider(store.root)
  const libraryStore = libraryStoreFor(store)
  let referenceImage = null
  if (input.referenceRef) {
    const [state, library] = await Promise.all([store.read(), libraryStore.read()])
    referenceImage = toDataUrl(await readRefImage({ root: store.root, articles: state.articles, library, fetchImpl }, input.referenceRef))
  }
  const job = {
    id: randomUUID(), kind: input.referenceRef ? 'img2img' : 'generate', status: 'running',
    prompt: input.prompt, aspect: input.aspect, count: input.count, done: 0, assetIds: [], errors: [],
    createdAt: new Date().toISOString(),
  }
  const lease = acquireJobLeaseSync(store.root, 'library', `gen-${job.id.slice(0, 8)}`, { ownerId, host: hostLabel, label: '图库生图', kind: 'library', jobId: job.id })
  table(store).set(job.id, job)
  const prompt = buildLibraryPrompt({ ...input, hasReference: Boolean(referenceImage) })
  const options = { ...libraryImageOptions(provider.provider, input.aspect), apiKey: provider.apiKey, model: provider.model, baseUrl: provider.baseUrl, format: 'png', referenceImage, storeRoot: store.root, subject: '图片' }
  const run = async () => {
    const { toRatio } = await import('../dist/image-ops.mjs')
    for (let index = 1; index <= input.count; index++) {
      try {
        const raw = await generateCoverImage(provider.provider, prompt, options, fetchImpl)
        const file = await saveLibraryFile(store.root, toRatio(raw, LIBRARY_ASPECTS[input.aspect].ratio))
        const record = await libraryStore.update(state => addAssetRecord(state, {
          file, origin: job.kind, prompt: input.prompt, provider: provider.provider, model: provider.model,
          parentRef: input.referenceRef ?? null,
        }))
        job.assetIds.push(record.id)
        if (bindAfter) await bindAfter(record)
      } catch (err) {
        job.errors.push(`第 ${index} 张：${err.name === 'TimeoutError' ? '生成超时，请重试。' : err.message}`)
        if (err.nonRetryable) break
      } finally {
        job.done = index
      }
    }
  }
  run().finally(() => {
    job.status = !job.assetIds.length ? 'failed' : job.errors.length ? 'partial' : 'succeeded'
    job.finishedAt = Date.now()
    lease.release()
  })
  return job
}
```

> 图生图时 `parentRef = referenceRef`，所以「拿封面图生图」得到的新图会进入那张封面的版本链，并出现在该文章分组里；拿素材图生图则延续素材的链。这符合设计稿「图生图是从某张图改来的」的语义。

**Step 4: 路由（`src/library-routes.js`）**

```js
import { addAssetRecord, findAsset, libraryStoreFor, removeAssetRecord, removeLibraryFile, saveLibraryFile } from './image-library.js'
import { listLibraryJobs as jobsOf, startLibraryGeneration, validateGenerateInput } from './library-jobs.js'

export function listLibraryJobs(store) {
  return jobsOf(store)
}

// handleLibrary 中，GET 分支之后：
  if (path === 'library/upload') {
    const buffer = await helpers.readBuffer(req, 24 * 1024 * 1024)
    const origin = url.searchParams.get('origin') ?? 'upload'
    if (!['upload', 'refine'].includes(origin)) return helpers.json(res, 400, { error: '素材来源无效。' })
    const parentRef = url.searchParams.get('parent') ? JSON.parse(url.searchParams.get('parent')) : null
    const file = await saveLibraryFile(store.root, buffer)
    await libraryStoreFor(store).update(state => addAssetRecord(state, { file, origin, parentRef }))
    return helpers.json(res, 200, await libraryView(deps))
  }
  const body = await helpers.readJson(req)
  switch (path) {
    case 'library/generate': {
      const input = await validateGenerateInput(deps, body)
      await startLibraryGeneration(deps, input)
      return helpers.json(res, 200, await libraryView(deps))
    }
    case 'library/delete': {
      const removed = await libraryStoreFor(store).update(state => removeAssetRecord(state, body.assetId))
      await removeLibraryFile(store.root, removed.id, removed.format)
      return helpers.json(res, 200, await libraryView(deps))
    }
    default:
      return helpers.json(res, 404, { error: '没有这个接口' })
  }
```

> `parent` 查询参数解析失败要回 400：用 `try { JSON.parse } catch { throw Object.assign(new Error('父图引用无效。'), { status: 400 }) }`，并调用 `refKey(parentRef)` 校验形状。`library/delete` 不允许删除带 `bindings` 的素材吗？允许：绑定是复制文件，删素材不影响文章。

**Step 5: 跑测试确认通过**

Run: `npm run build && node --test test/library-jobs.test.js test/library-routes.test.js`
Expected: PASS

**Step 6: 提交**

```bash
git add src/library-jobs.js src/library-routes.js test/library-jobs.test.js
git commit -m "feat(library): text-to-image and image-to-image generation jobs"
```

---

### Task 11: 四种绑定 `src/library-bind.js` 与 `library/bind`

**Files:**
- Modify: `src/inline-diagrams.js`（把 `inlineAnchorOccupied` 从 `src/host.js:714` 移过来并导出；`host.js` 改为 import）
- Create: `src/library-bind.js`
- Modify: `src/library-routes.js`（`library/bind`、`library/blocks`、GET `library` 附带选题袋列表）
- Test: `test/library-bind.test.js`

**约定：**
- `target: 'cover'`：读素材 → `saveCover(root, buffer, format)`（内置 47:20 居中裁切）→ 追加一条 `coverRuns`：`{ id, title, style: 'library', styleName: '图库', resolution: null, count: 1, format, model, provider, prompt, referenceImage: null, createdAt, images: [{ id }], errors: [], status: 'succeeded', libraryChainKey: asset.chainKey }`；`select: true` 时同步 `article.cover`（字段同 `cover/select`）。有封面任务在跑时 409。
- `target: 'inline'`：需要 `blockId`；段落已有未忽略的插图候选时 409「这个段落已有插图候选，一个段落只保留一条。」；PNG 化后 `saveInlineImage` → 新增 `inlineDiagrams` 记录 `{ id, anchorId, sourceHash, kind: 'concept', title, reason: '从图库绑定', brief: prompt, status: 'generated', manual: true, source: 'library', libraryAssetId, createdAt, error: null, style: null, provider, model, assetId, format: 'png', generatedAt }`。插入正文仍走稿面侧栏现有「插入」按钮（需要 Cloudinary）。
- `target: 'bag'`：图片超过 10 MB 先转 JPEG；`savePrepAsset` → `addNote(state, { text, bagId, image })`。
- 每次成功绑定都 `addBinding`。
- 归档稿件一律 409。

**Step 1: 写失败测试**

```js
// test/library-bind.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { setupLibrary } from './library-routes.test.js'

const png = PNG.sync.write({ width: 470, height: 300, data: Buffer.alloc(470 * 300 * 4, 150) })

async function withAsset() {
  const ctx = await setupLibrary()
  const { body } = await ctx.request('library/upload?origin=upload', png)
  return { ...ctx, assetId: body.items.find(item => item.kind === 'asset').ref.assetId }
}

test('绑定为封面候选并可设为当前封面，裁成 47:20', async () => {
  const { request, store, article, assetId } = await withAsset()
  const res = await request('library/bind', { assetId, target: 'cover', articleId: article.id, select: true })
  assert.equal(res.status, 200, res.body.error)
  const saved = (await store.read()).articles.find(item => item.id === article.id)
  const run = saved.coverRuns.at(-1)
  assert.equal(run.style, 'library')
  assert.equal(saved.cover.id, run.images[0].id)
  const asset = res.body.items.find(item => item.ref.assetId === assetId)
  assert.equal(asset.bindings[0].target, 'cover')
  const coverItem = res.body.items.find(item => item.kind === 'cover' && item.inUse)
  assert.equal(coverItem.chainKey, `asset:${assetId}`)
})

test('绑定为插图：生成 manual 记录，不改正文', async () => {
  const { request, store, article, assetId } = await withAsset()
  const before = article.blocks.map(block => block.text).join('\n')
  const res = await request('library/bind', { assetId, target: 'inline', articleId: article.id, blockId: article.blocks[0].id })
  assert.equal(res.status, 200, res.body.error)
  const saved = (await store.read()).articles.find(item => item.id === article.id)
  const diagram = saved.inlineDiagrams.at(-1)
  assert.equal(diagram.manual, true)
  assert.equal(diagram.status, 'generated')
  assert.equal(diagram.source, 'library')
  assert.equal(saved.blocks.map(block => block.text).join('\n'), before)
  const again = await request('library/bind', { assetId, target: 'inline', articleId: article.id, blockId: article.blocks[0].id })
  assert.equal(again.status, 409)
})

test('绑定到选题袋：新建带图纸条', async () => {
  const { request, assetId } = await withAsset()
  const created = await request('prep/bags', { title: '图库测试袋' })
  assert.equal(created.status, 200, created.body.error)
  const bagId = created.body.bag.id
  const res = await request('library/bind', { assetId, target: 'bag', bagId })
  assert.equal(res.status, 200, res.body.error)
  const prep = (await request('prep')).body
  const notes = prep.notes.filter(note => note.bagId === bagId)
  assert.equal(notes.length, 1)
  assert.ok(notes[0].image, '纸条应带图')
})

test('归档稿件不能绑定', async () => {
  const { request, store, article, assetId } = await withAsset()
  await store.update(state => { state.articles.find(item => item.id === article.id).archivedAt = new Date().toISOString() })
  const res = await request('library/bind', { assetId, target: 'cover', articleId: article.id })
  assert.equal(res.status, 409)
})
```

> 选题袋用现有 `prep/bags` 接口建袋，不碰 host 内部。`setupLibrary()` 需要把 `prepStore` 一起建好（Task 3 的 helper 已用 `createHandler` 全量依赖，确认 `prep` 路由可用）。

**Step 2: 跑测试确认失败**

Run: `npm run build && node --test test/library-bind.test.js`
Expected: FAIL，`library/bind` 返回 404

**Step 3: 实现 `src/library-bind.js`**

```js
// src/library-bind.js
// 图库绑定：复制文件，写回稿件或备稿的现有结构。文章删除、复制稿件、孤儿清理的语义因此不受影响。
import { randomUUID } from 'node:crypto'
import { touch } from './article.js'
import { readCover, saveCover } from './cover.js'
import { coverRuns } from './duplicate-article.js'
import { saveInlineImage } from './inline-assets.js'
import { inlineAnchorOccupied, sourceHash } from './inline-diagrams.js'
import { addBinding, findAsset, libraryStoreFor, readLibraryFile } from './image-library.js'
import { addNote, PREP_LIMITS, savePrepAsset } from './prep.js'

const conflict = message => Object.assign(new Error(message), { status: 409 })

function activeArticle(state, id) {
  const article = state.articles.find(item => item.id === id)
  if (!article) throw Object.assign(new Error('文章不存在'), { status: 404 })
  if (article.archivedAt) throw conflict('归档稿件不能绑定图片，请先恢复。')
  return article
}

async function assetBytes(deps, assetId) {
  const asset = findAsset(await libraryStoreFor(deps.store).read(), assetId)
  return { asset, buffer: await readLibraryFile(deps.store.root, asset.id, asset.format) }
}

export async function bindCover(deps, { assetId, articleId, select = false }, { isCoverBusy }) {
  const { asset, buffer } = await assetBytes(deps, assetId)
  activeArticle(await deps.store.read(), articleId)
  if (isCoverBusy(articleId)) throw conflict('请等当前封面生成结束后再绑定。')
  const imageId = await saveCover(deps.store.root, buffer, asset.format)
  await deps.store.update(state => {
    const article = activeArticle(state, articleId)
    const now = new Date().toISOString()
    const run = {
      id: randomUUID(), title: article.title, style: 'library', styleName: '图库', resolution: null, count: 1,
      format: asset.format, model: asset.model, provider: asset.provider, prompt: asset.prompt, referenceImage: null,
      createdAt: now, images: [{ id: imageId }], errors: [], status: 'succeeded', libraryChainKey: asset.chainKey,
    }
    article.coverRuns = [...coverRuns(article), run]
    if (select) {
      const { title, prompt, style, styleName, model, createdAt, resolution, count, format, provider } = run
      article.cover = { id: imageId, title, prompt, style, styleName, model, createdAt, resolution, count, format, provider }
    }
    touch(article)
  })
  await readCover(deps.store.root, imageId, asset.format)
  return { target: 'cover', articleId, imageId }
}

export async function bindInline(deps, { assetId, articleId, blockId }, { isDiagramBusy }) {
  const { asset, buffer } = await assetBytes(deps, assetId)
  if (isDiagramBusy(articleId)) throw conflict('请等当前插图任务结束后再绑定。')
  const { normalizeImageFormat } = await import('../dist/image-crop.mjs')
  const inlineId = await saveInlineImage(deps.store.root, normalizeImageFormat(buffer, 'png'))
  const diagramId = randomUUID()
  await deps.store.update(state => {
    const article = activeArticle(state, articleId)
    const anchor = article.blocks.find(block => block.id === blockId)
    if (!anchor) throw conflict('这个段落已经不在了，请重新选择。')
    const draft = { id: diagramId }
    if (inlineAnchorOccupied(article, draft, anchor.id)) throw conflict('这个段落已有插图候选，一个段落只保留一条。')
    const now = new Date().toISOString()
    article.inlineDiagrams = [...(article.inlineDiagrams ?? []), {
      id: diagramId, anchorId: anchor.id, sourceHash: sourceHash(anchor.text), kind: 'concept',
      title: (asset.prompt || '图库插图').replace(/[\r\n]+/g, ' ').slice(0, 30), reason: '从图库绑定', brief: asset.prompt,
      status: 'generated', manual: true, source: 'library', libraryAssetId: asset.id,
      createdAt: now, error: null, style: null, provider: asset.provider, model: asset.model,
      assetId: inlineId, format: 'png', generatedAt: now,
    }]
    article.inlineMessage = { error: false, text: '已从图库绑定一张插图，确认位置后点击「插入」写进正文。', at: now }
    touch(article)
  })
  return { target: 'inline', articleId, blockId, diagramId }
}

export async function bindBag(deps, { assetId, bagId }) {
  const { asset, buffer } = await assetBytes(deps, assetId)
  let bytes = buffer
  if (bytes.length > PREP_LIMITS.maxAssetBytes) {
    const { normalizeImageFormat } = await import('../dist/image-crop.mjs')
    bytes = normalizeImageFormat(buffer, 'jpeg')
  }
  const saved = await savePrepAsset(deps.store.root, bytes, `library-${asset.id.slice(0, 8)}`)
  await deps.prepStore.update(state => addNote(state, {
    text: asset.prompt ? `图库：${asset.prompt.slice(0, 80)}` : '',
    bagId,
    image: { assetId: saved.assetId, ext: saved.ext, mimeType: saved.mimeType, bytes: saved.bytes, name: saved.name },
  }))
  return { target: 'bag', bagId }
}

export async function bindAsset(deps, body, guards) {
  const binder = { cover: bindCover, inline: bindInline, bag: bindBag }[body.target]
  if (!binder) throw Object.assign(new Error('绑定目标无效。'), { status: 400 })
  const result = await binder(deps, body, guards)
  await libraryStoreFor(deps.store).update(state => addBinding(state, body.assetId, {
    target: body.target, articleId: result.articleId ?? null, blockId: result.blockId ?? null, bagId: result.bagId ?? null,
    at: new Date().toISOString(),
  }))
  return result
}
```

**Step 4: 守卫与路由**

`library/bind` 需要知道「这篇文章有没有封面 / 插图任务在跑」，这些判断在 `host.js` 私有。由 `host.js` 在分流时注入：

```js
// src/host.js 分流处改为
  if (isLibraryPath(path)) {
    return routeLibrary({ ...deps, prepStore }, req, res, path, url, {
      json, readBuffer, readJson,
      guards: {
        isCoverBusy: articleId => Boolean(activeCoverJob(store, articleId, ownerId)),
        isDiagramBusy: articleId => Boolean(activeDiagramJob(store, articleId, ownerId)),
      },
    })
  }
```

`src/library-routes.js` 的 `switch` 追加：

```js
    case 'library/bind': {
      await bindAsset(deps, body, helpers.guards)
      return helpers.json(res, 200, await libraryView(deps))
    }
```

GET 追加段落列表（绑定插图时选段落）：

```js
    if (path === 'library/blocks') {
      const state = await store.read()
      const article = state.articles.find(item => item.id === url.searchParams.get('id') && !item.archivedAt)
      if (!article) return helpers.json(res, 404, { error: '文章不存在' })
      const taken = new Set((article.inlineDiagrams ?? []).filter(item => item.status !== 'ignored').map(item => item.anchorId))
      return helpers.json(res, 200, {
        blocks: article.blocks.map(block => ({ id: block.id, kind: blockKind(block.text), excerpt: block.text.replace(/\s+/g, ' ').slice(0, 60), taken: taken.has(block.id) })),
      })
    }
```

`libraryView` 追加选题袋（只列未归档、未升格的袋子）：

```js
  const prep = deps.prepStore ? await deps.prepStore.read() : { bags: [] }
  // buildLibraryView 的返回值上追加
  view.bags = (prep.bags ?? []).filter(bag => !bag.archivedAt && !bag.articleId).map(bag => ({ id: bag.id, title: bag.title, type: bag.type }))
```

**Step 5: 跑测试确认通过**

Run: `npm run build && node --test test/library-bind.test.js test/inline-diagram-routes.test.js`
Expected: PASS（插图路由回归通过，证明 `inlineAnchorOccupied` 搬家没破坏现有行为）

**Step 6: 孤儿清理回归测试（追加到 `test/library-bind.test.js`）**

```js
import { removeOrphanInlineImages } from '../src/inline-assets.js'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

test('孤儿插图清理不会碰素材库目录', async () => {
  const { store, assetId } = await withAsset()
  await removeOrphanInlineImages(store.root, (await store.read()).articles)
  const files = await readdir(join(store.root, 'images'))
  assert.ok(files.some(name => name.startsWith(assetId)))
})
```

Run: `node --test test/library-bind.test.js`
Expected: PASS

**Step 7: 提交**

```bash
git add src/library-bind.js src/library-routes.js src/inline-diagrams.js src/host.js test/library-bind.test.js
git commit -m "feat(library): bind assets as cover candidates, inline diagrams or prep notes"
```

---

### Task 12: 生图抽屉与绑定对话框（前端）

**Files:**
- Create: `client/library-generate.jsx`（`GenerateDrawer`）
- Create: `client/library-bind.jsx`（`BindDialog`）
- Modify: `client/library.jsx`（顶部「✦ 生图」主按钮、卡片「图生图」「绑定」「删除」按钮、任务占位卡、拖入上传）
- Modify: `client/styles.css`
- Modify: `client/state.js`（`loadInlineStyles` 已有则复用；否则用 `request('inline-styles')`）

**Step 1: `GenerateDrawer`**

```jsx
// client/library-generate.jsx
import React from 'react'
import { apiUrl } from './runtime.js'
import { libraryPost, uploadLibraryImage, useStudio } from './state.js'

export const ASPECTS = [
  { id: 'cover', label: '封面', hint: '2.35:1' },
  { id: 'inline', label: '插图', hint: '16:9' },
  { id: 'square', label: '方图', hint: '1:1' },
  { id: 'portrait', label: '竖图', hint: '3:4' },
]

export function GenerateDrawer({ reference = null, styles = [], onClose }) {
  const library = useStudio(s => s.library)
  const pending = useStudio(s => s.libraryPending)
  const [prompt, setPrompt] = React.useState('')
  const [aspect, setAspect] = React.useState(reference?.kind === 'cover' ? 'cover' : 'inline')
  const [styleId, setStyleId] = React.useState('')
  const [count, setCount] = React.useState(1)
  const [ref, setRef] = React.useState(reference)
  const [bind, setBind] = React.useState({ target: 'none' })
  const promptRef = React.useRef(null)
  React.useEffect(() => { promptRef.current?.focus() }, [])
  React.useEffect(() => {
    const onKey = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const pickFile = async file => {
    if (!file) return
    const next = await uploadLibraryImage(file, { origin: 'upload' })
    const uploaded = next?.items.filter(item => item.kind === 'asset').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    if (uploaded) setRef(uploaded)
  }
  const submit = async event => {
    event.preventDefault()
    const done = await libraryPost('library/generate', {
      prompt, aspect, count, styleId: styleId || null,
      referenceRef: ref?.ref ?? null,
      bindTo: bind.target === 'none' ? null : bind,
    })
    if (done) onClose()
  }
  return (
    <aside className="ws-lib-drawer" role="dialog" aria-modal="true" aria-labelledby="ws-lib-drawer-title">
      <form onSubmit={submit} className="ws-lib-drawer-body">
        <header className="ws-lib-drawer-head">
          <h2 id="ws-lib-drawer-title">{ref ? '图生图' : '生图'}</h2>
          <button type="button" className="ws-icon-btn" aria-label="关闭" onClick={onClose}>×</button>
        </header>
        <label className="ws-field">
          <span>想要一张什么样的图</span>
          <textarea ref={promptRef} rows={5} value={prompt} maxLength={2000} placeholder="比如：宣纸质感的蓝鲸跃出水面，留白多，适合做封面" onChange={event => setPrompt(event.target.value)} />
          <small className="ws-lib-count-hint">{prompt.length} / 2000</small>
        </label>
        <div className="ws-field">
          <span>参考图</span>
          {ref ? (
            <div className="ws-lib-ref">
              <img src={apiUrl(ref.url)} alt="" />
              <button type="button" className="ws-link" onClick={() => setRef(null)}>移除</button>
            </div>
          ) : (
            <label className="ws-lib-drop">
              <input type="file" accept="image/png,image/jpeg" onChange={event => pickFile(event.target.files?.[0])} />
              拖入、粘贴或选择一张 PNG / JPEG
            </label>
          )}
        </div>
        <fieldset className="ws-field">
          <legend>比例</legend>
          <div className="ws-lib-aspects">
            {ASPECTS.map(item => (
              <label key={item.id} className={`ws-lib-aspect is-${item.id}${aspect === item.id ? ' is-on' : ''}`}>
                <input type="radio" name="aspect" value={item.id} checked={aspect === item.id} onChange={() => setAspect(item.id)} />
                <i aria-hidden="true" />
                <span>{item.label}</span><small>{item.hint}</small>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="ws-field">
          <span>画风（可选）</span>
          <select value={styleId} onChange={event => setStyleId(event.target.value)}>
            <option value="">不套画风，完全按提示词</option>
            {styles.map(style => <option key={style.id} value={style.id}>{style.name}</option>)}
          </select>
        </label>
        <div className="ws-field ws-lib-field-row">
          <span>张数</span>
          <div className="ws-lib-seg">
            {[1, 2, 3, 4].map(n => <button key={n} type="button" className={count === n ? 'is-on' : ''} aria-pressed={count === n} onClick={() => setCount(n)}>{n}</button>)}
          </div>
        </div>
        <BindTargetPicker value={bind} onChange={setBind} articles={library?.articles ?? []} bags={library?.bags ?? []} />
        <footer className="ws-lib-drawer-foot">
          <button type="button" className="ws-btn" onClick={onClose}>取消</button>
          <button type="submit" className="ws-btn is-primary" disabled={!prompt.trim() || pending === 'library/generate'}>
            {pending === 'library/generate' ? '提交中…' : `生成 ${count} 张`}
          </button>
        </footer>
      </form>
    </aside>
  )
}

export function BindTargetPicker({ value, onChange, articles, bags }) {
  return (
    <fieldset className="ws-field">
      <legend>生成后绑定到</legend>
      <select value={value.target} onChange={event => onChange({ target: event.target.value })}>
        <option value="none">先不绑定，留在素材区</option>
        <option value="cover" disabled={!articles.length}>某篇文章的封面候选</option>
        <option value="bag" disabled={!bags.length}>备稿选题袋</option>
      </select>
      {value.target === 'cover' ? (
        <select value={value.articleId ?? ''} onChange={event => onChange({ ...value, articleId: event.target.value })} required>
          <option value="" disabled>选择文章</option>
          {articles.map(article => <option key={article.id} value={article.id}>{article.title}</option>)}
        </select>
      ) : null}
      {value.target === 'bag' ? (
        <select value={value.bagId ?? ''} onChange={event => onChange({ ...value, bagId: event.target.value })} required>
          <option value="" disabled>选择选题袋</option>
          {bags.map(bag => <option key={bag.id} value={bag.id}>{bag.title}</option>)}
        </select>
      ) : null}
    </fieldset>
  )
}
```

> 生成前预选「插图」需要选段落，交互太重，所以抽屉里只提供「封面候选 / 选题袋 / 不绑定」三种预选；插图绑定在生成后通过卡片上的「绑定」完成。后端 `library/generate` 的 `bindTo` 只接受 `cover` / `bag`，在 `validateGenerateInput` 里校验，并把它转成 `startLibraryGeneration(deps, input, { bindAfter: record => bindAsset(deps, { ...bindTo, assetId: record.id }, guards) })`。为此 Task 10 的 `library/generate` 分支要把 `helpers.guards` 传进去；补一条测试：`bindTo: { target: 'cover', articleId }` 生成后文章 `coverRuns` 多一条 `style: 'library'`。

**Step 2: `BindDialog`**

```jsx
// client/library-bind.jsx
import React from 'react'
import { libraryPost, useStudio } from './state.js'
import { requestLibraryBlocks } from './state.js'

export function BindDialog({ card, onClose }) {
  const library = useStudio(s => s.library)
  const [target, setTarget] = React.useState('cover')
  const [articleId, setArticleId] = React.useState(library?.articles?.[0]?.id ?? '')
  const [blocks, setBlocks] = React.useState([])
  const [blockId, setBlockId] = React.useState('')
  const [bagId, setBagId] = React.useState(library?.bags?.[0]?.id ?? '')
  const [select, setSelect] = React.useState(true)
  React.useEffect(() => {
    if (target !== 'inline' || !articleId) return
    let alive = true
    requestLibraryBlocks(articleId).then(list => { if (alive) { setBlocks(list); setBlockId('') } })
    return () => { alive = false }
  }, [target, articleId])
  const assetId = card.lead.ref.assetId
  const ratio = card.lead.width && card.lead.height ? card.lead.width / card.lead.height : 0
  const needsCrop = target === 'cover' && ratio && Math.abs(ratio - 47 / 20) > 0.02
  const submit = async event => {
    event.preventDefault()
    const body = target === 'bag' ? { assetId, target, bagId } : { assetId, target, articleId, ...(target === 'inline' ? { blockId } : { select }) }
    if (await libraryPost('library/bind', body)) onClose()
  }
  return (
    <div className="ws-scrim" role="presentation" onClick={onClose}>
      <form className="ws-dialog ws-lib-bind" role="dialog" aria-modal="true" aria-labelledby="ws-lib-bind-title" onClick={event => event.stopPropagation()} onSubmit={submit}>
        <h2 id="ws-lib-bind-title">绑定到</h2>
        <div className="ws-lib-seg" role="tablist">
          {[['cover', '封面候选'], ['inline', '插图'], ['bag', '选题袋']].map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={target === id} className={target === id ? 'is-on' : ''} onClick={() => setTarget(id)}>{label}</button>
          ))}
        </div>
        {target !== 'bag' ? (
          <label className="ws-field"><span>文章</span>
            <select value={articleId} onChange={event => setArticleId(event.target.value)}>
              {(library?.articles ?? []).map(article => <option key={article.id} value={article.id}>{article.title}</option>)}
            </select>
          </label>
        ) : (
          <label className="ws-field"><span>选题袋</span>
            <select value={bagId} onChange={event => setBagId(event.target.value)}>
              {(library?.bags ?? []).map(bag => <option key={bag.id} value={bag.id}>{bag.title}</option>)}
            </select>
          </label>
        )}
        {target === 'cover' ? (
          <>
            <label className="ws-lib-check"><input type="checkbox" checked={select} onChange={event => setSelect(event.target.checked)} /> 同时设为当前封面</label>
            {needsCrop ? <p className="ws-note">这张图不是 2.35:1，绑定时会居中裁切，上下或左右会被裁掉一部分。</p> : null}
          </>
        ) : null}
        {target === 'inline' ? (
          <ol className="ws-lib-blocks" aria-label="选择插入位置">
            {blocks.filter(block => ['para', 'list', 'quote', 'heading'].includes(block.kind)).map(block => (
              <li key={block.id}>
                <label className={block.taken ? 'is-taken' : ''}>
                  <input type="radio" name="block" value={block.id} disabled={block.taken} checked={blockId === block.id} onChange={() => setBlockId(block.id)} />
                  <span>{block.excerpt}</span>
                  {block.taken ? <small>已有插图</small> : null}
                </label>
              </li>
            ))}
          </ol>
        ) : null}
        <footer className="ws-dialog-foot">
          <button type="button" className="ws-btn" onClick={onClose}>取消</button>
          <button type="submit" className="ws-btn is-primary" disabled={(target === 'inline' && !blockId) || (target === 'bag' ? !bagId : !articleId)}>绑定</button>
        </footer>
      </form>
    </div>
  )
}
```

`client/state.js` 追加：

```js
export async function requestLibraryBlocks(articleId) {
  const { blocks } = await request(`library/blocks?${new URLSearchParams({ id: articleId })}`)
  return blocks
}
```

**Step 3: `client/library.jsx` 接线**

- 头部右侧加主按钮：`<button type="button" className="ws-btn is-primary" onClick={() => setDrawer({ reference: null })}>✦ 生图</button>`。
- `LibraryCard` 的操作区按类型加按钮：所有卡片「图生图」（`setDrawer({ reference: lead })`）；`asset` 卡片加「绑定」（打开 `BindDialog`）和「删除」（`confirmAction('删除这张素材？已经绑定到文章的副本不受影响。', { danger: true })` 后 `libraryPost('library/delete', { assetId })`）。
- 运行中的任务渲染成占位卡，放在素材区最前：`<li className="ws-lib-card is-pending" aria-busy="true"><figure className="ws-lib-thumb ws-lib-developing" /><span>{job.done} / {job.count} 张 · 显影中</span></li>`；失败任务显示一行错误与「重试」（把 job 的 prompt/aspect 回填抽屉）。
- 整个图库区域支持拖入图片：`onDragOver` 阻止默认、`onDrop` 对每个 PNG/JPEG 调 `uploadLibraryImage(file, { origin: 'upload' })`；`onPaste` 同理。
- 画风列表：进入图库时请求一次 `inline-styles`（已有接口），取 `styles` 传给抽屉。

**Step 4: 样式（追加，具体数值以原型为准）**

```css
.ws-lib-drawer { position: fixed; inset: 0 0 0 auto; width: min(440px, 100vw); background: var(--card); box-shadow: -1px 0 0 var(--line), -24px 0 48px -24px rgb(0 0 0 / 0.18); z-index: 40; display: flex; animation: ws-lib-slide var(--dur-fast) var(--ease-out); }
.ws-lib-drawer-body { display: flex; flex-direction: column; gap: 18px; padding: 24px 28px; overflow: auto; width: 100%; }
.ws-lib-drawer-head { display: flex; align-items: center; justify-content: space-between; }
.ws-lib-drawer-head h2 { font-family: var(--dh-serif, 'Songti SC', serif); font-size: 20px; margin: 0; }
.ws-lib-drawer-foot { margin-top: auto; display: flex; justify-content: flex-end; gap: 8px; padding-top: 16px; border-top: 1px solid var(--hair); }
.ws-lib-aspects { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.ws-lib-aspect { display: grid; justify-items: center; gap: 4px; padding: 10px 6px; border: 1px solid var(--line); border-radius: 8px; cursor: pointer; font-size: 12px; color: var(--ink2); }
.ws-lib-aspect input { position: absolute; opacity: 0; pointer-events: none; }
.ws-lib-aspect i { display: block; height: 22px; border: 1.5px solid currentColor; border-radius: 2px; }
.ws-lib-aspect.is-cover i { aspect-ratio: 47 / 20; height: 14px; }
.ws-lib-aspect.is-inline i { aspect-ratio: 16 / 9; }
.ws-lib-aspect.is-square i { aspect-ratio: 1; }
.ws-lib-aspect.is-portrait i { aspect-ratio: 3 / 4; }
.ws-lib-aspect.is-on { border-color: var(--ink); color: var(--ink); box-shadow: inset 0 0 0 1px var(--ink); }
.ws-lib-aspect:has(input:focus-visible) { outline: 2px solid var(--ink); outline-offset: 2px; }
.ws-lib-ref { display: flex; align-items: center; gap: 12px; }
.ws-lib-ref img { width: 96px; height: 54px; object-fit: cover; border-radius: 4px; box-shadow: 0 0 0 1px var(--line); }
.ws-lib-drop { display: grid; place-items: center; height: 72px; border: 1px dashed var(--line); border-radius: 8px; font-size: 12px; color: var(--ink3); cursor: pointer; }
.ws-lib-drop input { position: absolute; opacity: 0; width: 1px; height: 1px; }
.ws-lib-developing { background: linear-gradient(110deg, var(--hair) 30%, var(--card) 50%, var(--hair) 70%) 0 0 / 300% 100%; animation: ws-lib-develop 1.6s linear infinite; }
.ws-lib-blocks { list-style: none; margin: 0; padding: 0; max-height: 280px; overflow: auto; border: 1px solid var(--hair); border-radius: 8px; }
.ws-lib-blocks label { display: flex; gap: 8px; padding: 8px 12px; font-size: 13px; border-bottom: 1px solid var(--hair); cursor: pointer; }
.ws-lib-blocks label.is-taken { color: var(--ink3); cursor: not-allowed; }
@keyframes ws-lib-slide { from { transform: translateX(16px); opacity: 0; } }
@keyframes ws-lib-develop { to { background-position: -300% 0; } }
@media (prefers-reduced-motion: reduce) { .ws-lib-drawer, .ws-lib-developing { animation: none; } }
```

**Step 5: 构建、测试、人工验证**

Run: `npm run build && npm test`
Expected: 全部 PASS

`npm run dev` 人工检查：
- 「✦ 生图」打开抽屉，`Esc` 关闭，焦点回到按钮
- 提交后出现「显影中」占位卡，完成后变成素材卡（dev 模式的假生图提供方）
- 卡片「图生图」带着参考图打开抽屉；生成的新图挂在原图的版本链上（卡片出现 v2）
- 素材「绑定 → 插图」能列出段落，已有插图的段落不可选；绑定后去稿面侧栏能看到这张插图并可插入
- 拖入一张本地 PNG 进入素材区

**Step 6: 提交**

```bash
git add client/library.jsx client/library-generate.jsx client/library-bind.jsx client/state.js client/styles.css src/library-routes.js src/library-jobs.js test/library-jobs.test.js
git commit -m "feat(library): generation drawer, bind dialog and drag-in upload"
```

---

## Phase 3 · 画布标注与「用到文章」

### Task 13: 画布状态模型 `client/canvas-model.js`

**Files:**
- Create: `client/canvas-model.js`
- Test: `test/canvas-model.test.js`

**图层定义（坐标一律用原图像素）：**

```js
{ id, type: 'rect', x, y, w, h, color, stroke }          // 矩形框
{ id, type: 'arrow', x1, y1, x2, y2, color, stroke }      // 箭头
{ id, type: 'label', x, y, n, color, r }                  // 编号标签：圆底白字
{ id, type: 'text', x, y, text, color, size, weight }     // 文字
```

默认色 `#C9643E`，预置 `#C9643E` / `#1B1A17` / `#FFFFFF`。描边粗细与标签半径按原图短边自适应：`stroke = round(short / 240)`（最小 3），`r = round(short / 36)`（最小 14），`size = round(short / 22)`（最小 18）。

**Step 1: 写失败测试**

```js
// test/canvas-model.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ANNOTATION_COLORS, canvasReducer, createCanvasState, defaultsFor, hitTest, nextLabelNumber } from '../client/canvas-model.js'

const base = () => createCanvasState({ width: 1200, height: 720 })

test('defaultsFor 按短边自适应尺寸', () => {
  assert.deepEqual(defaultsFor(1200, 720), { stroke: 3, r: 20, size: 33 })
  assert.equal(ANNOTATION_COLORS[0], '#C9643E')
})

test('添加、更新、删除图层并选中', () => {
  let state = canvasReducer(base(), { type: 'add', layer: { type: 'rect', x: 10, y: 10, w: 100, h: 50 } })
  const id = state.layers[0].id
  assert.equal(state.selectedId, id)
  assert.equal(state.layers[0].color, '#C9643E')
  state = canvasReducer(state, { type: 'update', id, patch: { w: 200 } })
  assert.equal(state.layers[0].w, 200)
  state = canvasReducer(state, { type: 'remove', id })
  assert.equal(state.layers.length, 0)
  assert.equal(state.selectedId, null)
})

test('编号标签自动递增，删除中间编号后取最大值 + 1', () => {
  let state = base()
  for (let i = 0; i < 3; i++) state = canvasReducer(state, { type: 'add', layer: { type: 'label', x: i * 50, y: 0 } })
  assert.deepEqual(state.layers.map(layer => layer.n), [1, 2, 3])
  state = canvasReducer(state, { type: 'remove', id: state.layers[1].id })
  assert.equal(nextLabelNumber(state.layers), 4)
})

test('撤销 / 重做；新操作清空重做栈；拖动合并为一步', () => {
  let state = canvasReducer(base(), { type: 'add', layer: { type: 'rect', x: 0, y: 0, w: 10, h: 10 } })
  const id = state.layers[0].id
  state = canvasReducer(state, { type: 'update', id, patch: { x: 5 }, transient: true })
  state = canvasReducer(state, { type: 'update', id, patch: { x: 9 }, transient: true })
  state = canvasReducer(state, { type: 'commit' })
  assert.equal(state.past.length, 2)
  state = canvasReducer(state, { type: 'undo' })
  assert.equal(state.layers[0].x, 0)
  state = canvasReducer(state, { type: 'redo' })
  assert.equal(state.layers[0].x, 9)
  state = canvasReducer(state, { type: 'undo' })
  state = canvasReducer(state, { type: 'add', layer: { type: 'text', x: 1, y: 1, text: '看这里' } })
  assert.equal(state.future.length, 0)
})

test('hitTest 优先命中最上层', () => {
  let state = canvasReducer(base(), { type: 'add', layer: { type: 'rect', x: 0, y: 0, w: 100, h: 100 } })
  state = canvasReducer(state, { type: 'add', layer: { type: 'label', x: 50, y: 50 } })
  assert.equal(hitTest(state.layers, 50, 50).type, 'label')
  assert.equal(hitTest(state.layers, 2, 50).type, 'rect')
  assert.equal(hitTest(state.layers, 600, 600), null)
})

test('空文字图层提交时被移除', () => {
  let state = canvasReducer(base(), { type: 'add', layer: { type: 'text', x: 1, y: 1, text: '' } })
  state = canvasReducer(state, { type: 'commit-text', id: state.layers[0].id })
  assert.equal(state.layers.length, 0)
})
```

**Step 2: 跑测试确认失败**

Run: `node --test test/canvas-model.test.js`
Expected: FAIL，模块不存在

**Step 3: 实现**

```js
// client/canvas-model.js
// 画布标注的纯状态机：图层增删改、编号、撤销栈、命中测试。坐标一律是原图像素。
export const ANNOTATION_COLORS = ['#C9643E', '#1B1A17', '#FFFFFF']
const HISTORY_LIMIT = 100
let seq = 0
const newLayerId = () => `l_${Date.now().toString(36)}${(seq++).toString(36)}`

export function defaultsFor(width, height) {
  const short = Math.min(width, height)
  return { stroke: Math.max(3, Math.round(short / 240)), r: Math.max(14, Math.round(short / 36)), size: Math.max(18, Math.round(short / 22)) }
}

export function createCanvasState({ width, height, layers = [] }) {
  return { width, height, defaults: defaultsFor(width, height), layers, selectedId: null, color: ANNOTATION_COLORS[0], past: [], future: [], pendingSnapshot: null }
}

export function nextLabelNumber(layers) {
  return layers.filter(layer => layer.type === 'label').reduce((max, layer) => Math.max(max, layer.n), 0) + 1
}

function withLayer(state, layer) {
  const d = state.defaults
  const color = layer.color ?? state.color
  if (layer.type === 'rect' || layer.type === 'arrow') return { stroke: d.stroke, ...layer, color }
  if (layer.type === 'label') return { r: d.r, n: nextLabelNumber(state.layers), ...layer, color }
  if (layer.type === 'text') return { size: d.size, weight: 600, text: '', ...layer, color }
  throw new Error(`unknown layer type ${layer.type}`)
}

function record(state) {
  return { past: [...state.past, state.layers].slice(-HISTORY_LIMIT), future: [] }
}

export function canvasReducer(state, action) {
  switch (action.type) {
    case 'add': {
      const layer = { id: newLayerId(), ...withLayer(state, action.layer) }
      return { ...state, ...record(state), layers: [...state.layers, layer], selectedId: layer.id }
    }
    case 'update': {
      const layers = state.layers.map(layer => (layer.id === action.id ? { ...layer, ...action.patch } : layer))
      if (action.transient) return { ...state, layers, pendingSnapshot: state.pendingSnapshot ?? state.layers }
      return { ...state, ...record(state), layers }
    }
    case 'commit': {
      if (!state.pendingSnapshot) return state
      return { ...state, past: [...state.past, state.pendingSnapshot].slice(-HISTORY_LIMIT), future: [], pendingSnapshot: null }
    }
    case 'commit-text': {
      const layer = state.layers.find(item => item.id === action.id)
      if (layer?.type === 'text' && !layer.text.trim()) {
        return { ...state, layers: state.layers.filter(item => item.id !== action.id), selectedId: null, past: state.past.slice(0, -1) }
      }
      return state
    }
    case 'remove':
      return { ...state, ...record(state), layers: state.layers.filter(layer => layer.id !== action.id), selectedId: state.selectedId === action.id ? null : state.selectedId }
    case 'select':
      return { ...state, selectedId: action.id }
    case 'color': {
      const next = { ...state, color: action.color }
      if (!state.selectedId) return next
      return canvasReducer(next, { type: 'update', id: state.selectedId, patch: { color: action.color } })
    }
    case 'undo': {
      if (!state.past.length) return state
      return { ...state, layers: state.past.at(-1), past: state.past.slice(0, -1), future: [state.layers, ...state.future], selectedId: null }
    }
    case 'redo': {
      if (!state.future.length) return state
      return { ...state, layers: state.future[0], future: state.future.slice(1), past: [...state.past, state.layers], selectedId: null }
    }
    default:
      return state
  }
}

export function hitTest(layers, x, y, slop = 8) {
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i]
    if (layer.type === 'rect') {
      const inside = x >= layer.x - slop && x <= layer.x + layer.w + slop && y >= layer.y - slop && y <= layer.y + layer.h + slop
      const deep = x > layer.x + slop && x < layer.x + layer.w - slop && y > layer.y + slop && y < layer.y + layer.h - slop
      if (inside && !deep) return layer
    } else if (layer.type === 'label') {
      if (Math.hypot(x - layer.x, y - layer.y) <= layer.r + slop) return layer
    } else if (layer.type === 'arrow') {
      const { x1, y1, x2, y2 } = layer
      const len = Math.hypot(x2 - x1, y2 - y1) || 1
      const t = Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / (len * len)))
      if (Math.hypot(x - (x1 + t * (x2 - x1)), y - (y1 + t * (y2 - y1))) <= layer.stroke + slop) return layer
    } else if (layer.type === 'text') {
      const width = layer.text.length * layer.size * 0.95
      if (x >= layer.x - slop && x <= layer.x + width + slop && y >= layer.y - layer.size - slop && y <= layer.y + slop) return layer
    }
  }
  return null
}
```

> 矩形只命中边框附近，内部点击穿透到下面的图，方便在框里继续画标签。

**Step 4: 跑测试确认通过**

Run: `node --test test/canvas-model.test.js`
Expected: PASS（6 tests）

**Step 5: 提交**

```bash
git add client/canvas-model.js test/canvas-model.test.js
git commit -m "feat(canvas): annotation layer model with undo stack and hit testing"
```

---

### Task 14: 画布绘制 `client/canvas-render.js`

**Files:**
- Create: `client/canvas-render.js`
- Test: `test/canvas-render.test.js`（用记录调用的假 2D context）

**Step 1: 写失败测试**

```js
// test/canvas-render.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawLayer } from '../client/canvas-render.js'

function fakeContext() {
  const calls = []
  const ctx = new Proxy({}, {
    get(target, key) {
      if (key === 'calls') return calls
      if (key in target) return target[key]
      return (...args) => calls.push([key, ...args])
    },
    set(target, key, value) { calls.push([`set:${String(key)}`, value]); target[key] = value; return true },
  })
  return ctx
}

test('编号标签画圆底白字', () => {
  const ctx = fakeContext()
  drawLayer(ctx, { type: 'label', x: 10, y: 10, r: 14, n: 3, color: '#C9643E' })
  const names = ctx.calls.map(call => call[0])
  assert.ok(names.includes('arc'))
  assert.deepEqual(ctx.calls.find(call => call[0] === 'fillText').slice(1, 2), ['3'])
  assert.ok(ctx.calls.some(call => call[0] === 'set:fillStyle' && call[1] === '#FFFFFF'))
})

test('箭头画线身与箭头头部', () => {
  const ctx = fakeContext()
  drawLayer(ctx, { type: 'arrow', x1: 0, y1: 0, x2: 100, y2: 0, stroke: 4, color: '#1B1A17' })
  assert.ok(ctx.calls.filter(call => call[0] === 'lineTo').length >= 3)
})

test('白色文字带深色描边保证可读', () => {
  const ctx = fakeContext()
  drawLayer(ctx, { type: 'text', x: 0, y: 40, text: '看这里', size: 32, weight: 600, color: '#FFFFFF' })
  assert.ok(ctx.calls.some(call => call[0] === 'strokeText'))
})
```

**Step 2: 跑测试确认失败**

Run: `node --test test/canvas-render.test.js`
Expected: FAIL

**Step 3: 实现**

```js
// client/canvas-render.js
// 把标注图层画到任意 2D context 上；屏幕预览与导出共用，保证所见即所得。
const FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'

export function drawLayer(ctx, layer) {
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  if (layer.type === 'rect') {
    ctx.strokeStyle = layer.color
    ctx.lineWidth = layer.stroke
    ctx.strokeRect(layer.x, layer.y, layer.w, layer.h)
  } else if (layer.type === 'arrow') {
    const { x1, y1, x2, y2, stroke } = layer
    const angle = Math.atan2(y2 - y1, x2 - x1)
    const head = stroke * 4.5
    ctx.strokeStyle = layer.color
    ctx.fillStyle = layer.color
    ctx.lineWidth = stroke
    ctx.beginPath()
    ctx.moveTo(x1, y1)
    ctx.lineTo(x2 - Math.cos(angle) * head * 0.8, y2 - Math.sin(angle) * head * 0.8)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(x2, y2)
    ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 7), y2 - head * Math.sin(angle - Math.PI / 7))
    ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 7), y2 - head * Math.sin(angle + Math.PI / 7))
    ctx.closePath()
    ctx.fill()
  } else if (layer.type === 'label') {
    ctx.fillStyle = layer.color
    ctx.beginPath()
    ctx.arc(layer.x, layer.y, layer.r, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#FFFFFF'
    ctx.font = `700 ${Math.round(layer.r * 1.15)}px ${FONT}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(layer.n), layer.x, layer.y + layer.r * 0.04)
  } else if (layer.type === 'text') {
    ctx.font = `${layer.weight} ${layer.size}px ${FONT}`
    ctx.textBaseline = 'alphabetic'
    ctx.lineWidth = Math.max(2, layer.size / 9)
    ctx.strokeStyle = layer.color === '#FFFFFF' ? 'rgba(27,26,23,0.85)' : 'rgba(255,255,255,0.9)'
    ctx.strokeText(layer.text, layer.x, layer.y)
    ctx.fillStyle = layer.color
    ctx.fillText(layer.text, layer.x, layer.y)
  }
  ctx.restore()
}

export function drawLayers(ctx, layers) {
  for (const layer of layers) drawLayer(ctx, layer)
}

/** 按原图分辨率合成：底图 + 全部图层，返回 PNG Blob。 */
export async function flattenToPng(image, layers) {
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0)
  drawLayers(ctx, layers)
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('导出图片失败'))), 'image/png'))
}
```

> `flattenToPng` 读取的 `<img>` 必须同源（全部走 `dsh-xiaoyue-write-flow/...` 接口），远程正文图要先经 `library/file` 代理，否则画布被污染无法导出。Task 15 打开画布时，非素材的图一律先调 `library/import`（见下）把字节复制成 `snapshot` 素材再编辑。

**Step 4: 跑测试确认通过**

Run: `node --test test/canvas-render.test.js`
Expected: PASS（3 tests）

**Step 5: 提交**

```bash
git add client/canvas-render.js test/canvas-render.test.js
git commit -m "feat(canvas): shared renderer for annotation layers"
```

---

### Task 15: 画布浮层 UI 与保存版本

**Files:**
- Create: `client/image-canvas.jsx`
- Modify: `src/library-routes.js`（新增 `library/import`：把任意 ref 复制成 `snapshot` 素材，返回其 id；同一 chainKey 已有 snapshot 时直接复用）
- Modify: `client/library.jsx`（卡片「精修」按钮打开画布）
- Modify: `client/styles.css`
- Test: `test/library-routes.test.js`（追加 `library/import` 用例）

**Step 1: `library/import` 失败测试**

```js
test('library/import 把正文远程图复制成 snapshot 素材并复用', async () => {
  const png = (await import('pngjs')).PNG.sync.write({ width: 2, height: 2, data: Buffer.alloc(16, 1) })
  const { request, article } = await setupLibrary({ fetchImpl: async () => new Response(png, { headers: { 'content-type': 'image/png' } }) })
  const ref = { kind: 'body', articleId: article.id, blockId: article.blocks[1].id, index: 0 }
  const first = await request('library/import', { ref })
  assert.equal(first.status, 200, first.body.error)
  const second = await request('library/import', { ref })
  assert.equal(first.body.assetId, second.body.assetId)
  const snapshot = second.body.library.items.find(item => item.ref.assetId === first.body.assetId)
  assert.equal(snapshot.origin, 'snapshot')
  assert.equal(snapshot.chainKey, `body:${article.id}:${ref.blockId}:0`)
})
```

**Step 2: 实现 `library/import`**

```js
    case 'library/import': {
      refKey(body.ref)
      const libraryStore = libraryStoreFor(store)
      const chainKey = body.ref.kind === 'asset' ? null : refKey(body.ref)
      if (body.ref.kind === 'asset') {
        findAsset(await libraryStore.read(), body.ref.assetId)
        return helpers.json(res, 200, { assetId: body.ref.assetId, library: await libraryView(deps) })
      }
      const existing = (await libraryStore.read()).assets.find(item => item.origin === 'snapshot' && item.chainKey === chainKey)
      if (existing) return helpers.json(res, 200, { assetId: existing.id, library: await libraryView(deps) })
      const [state, library] = await Promise.all([store.read(), libraryStore.read()])
      const buffer = await readRefImage({ root: store.root, articles: state.articles, library, fetchImpl: deps.fetchImpl }, body.ref)
      const file = await saveLibraryFile(store.root, buffer)
      const record = await libraryStore.update(next => addAssetRecord(next, { file, origin: 'snapshot', parentRef: body.ref }))
      return helpers.json(res, 200, { assetId: record.id, library: await libraryView(deps) })
    }
```

> snapshot 素材在图库里不单独成卡：它和原图同一个 `chainKey`，会被折进原图卡片的版本列表。`groupByChain` 里把 `origin === 'snapshot'` 的条目排在链首（视为 v1），不参与「代表图」选择。补一条 `library-model` 测试覆盖这一点。

**Step 3: `client/image-canvas.jsx`（标注部分）**

```jsx
// client/image-canvas.jsx
import React from 'react'
import { ANNOTATION_COLORS, canvasReducer, createCanvasState, hitTest } from './canvas-model.js'
import { drawLayers, flattenToPng } from './canvas-render.js'
import { apiUrl } from './runtime.js'
import { libraryPost, postJson, setState, toast, uploadLibraryImage, useStudio } from './state.js'

const TOOLS = [
  { id: 'select', label: '选择', key: 'V' },
  { id: 'rect', label: '框选', key: 'R' },
  { id: 'arrow', label: '箭头', key: 'A' },
  { id: 'label', label: '编号', key: 'N' },
  { id: 'text', label: '文字', key: 'T' },
]

export function ImageCanvas({ card, onClose }) {
  const [assetId, setAssetId] = React.useState(card.lead.kind === 'asset' ? card.lead.ref.assetId : null)
  const [image, setImage] = React.useState(null)
  const [tool, setTool] = React.useState('rect')
  const [state, dispatch] = React.useReducer(canvasReducer, null)
  const [tab, setTab] = React.useState('annotate')
  const [saving, setSaving] = React.useState(false)
  const stageRef = React.useRef(null)
  const overlayRef = React.useRef(null)
  const drag = React.useRef(null)

  React.useEffect(() => {
    let alive = true
    const open = async () => {
      let id = assetId
      if (!id) {
        const res = await postJson('library/import', { ref: card.lead.ref })
        if (!alive) return
        setState({ library: res.library })
        id = res.assetId
        setAssetId(id)
      }
      const img = new Image()
      img.decoding = 'async'
      img.src = apiUrl(`dsh-xiaoyue-write-flow/library/file?id=${id}`)
      await img.decode()
      if (!alive) return
      setImage(img)
      dispatch({ type: '__init', state: createCanvasState({ width: img.naturalWidth, height: img.naturalHeight, layers: card.lead.annotations ?? [] }) })
    }
    open().catch(err => { toast(err.message, true); onClose() })
    return () => { alive = false }
  }, [])

  // 屏幕重绘：底图用 <img>，标注画在同尺寸的 overlay canvas 上
  React.useEffect(() => {
    const canvas = overlayRef.current
    if (!canvas || !state) return
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    drawLayers(ctx, state.layers)
    const selected = state.layers.find(layer => layer.id === state.selectedId)
    if (selected) drawSelection(ctx, selected)
  }, [state])

  React.useEffect(() => {
    const onKey = event => {
      if (event.target.closest?.('input, textarea')) return
      const mod = event.metaKey || event.ctrlKey
      if (mod && event.key.toLowerCase() === 'z') { event.preventDefault(); dispatch({ type: event.shiftKey ? 'redo' : 'undo' }); return }
      if ((event.key === 'Backspace' || event.key === 'Delete') && state?.selectedId) { dispatch({ type: 'remove', id: state.selectedId }); return }
      if (event.key === 'Escape') { state?.selectedId ? dispatch({ type: 'select', id: null }) : onClose(); return }
      const hit = TOOLS.find(item => item.key === event.key.toUpperCase())
      if (hit && !mod) setTool(hit.id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state?.selectedId])

  const toImage = event => {
    const rect = overlayRef.current.getBoundingClientRect()
    return { x: ((event.clientX - rect.left) / rect.width) * state.width, y: ((event.clientY - rect.top) / rect.height) * state.height }
  }
  const onPointerDown = event => {
    if (!state) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const p = toImage(event)
    if (tool === 'select') {
      const hit = hitTest(state.layers, p.x, p.y)
      dispatch({ type: 'select', id: hit?.id ?? null })
      if (hit) drag.current = { mode: 'move', id: hit.id, from: p, origin: hit }
      return
    }
    if (tool === 'label') { dispatch({ type: 'add', layer: { type: 'label', x: p.x, y: p.y } }); return }
    if (tool === 'text') {
      const text = window.prompt('输入文字')
      if (text?.trim()) dispatch({ type: 'add', layer: { type: 'text', x: p.x, y: p.y, text: text.trim() } })
      return
    }
    const layer = tool === 'rect' ? { type: 'rect', x: p.x, y: p.y, w: 1, h: 1 } : { type: 'arrow', x1: p.x, y1: p.y, x2: p.x + 1, y2: p.y + 1 }
    dispatch({ type: 'add', layer })
    drag.current = { mode: 'draw', from: p }
  }
  const onPointerMove = event => {
    if (!drag.current || !state) return
    const p = toImage(event)
    const id = drag.current.id ?? state.selectedId
    if (drag.current.mode === 'draw') {
      const { from } = drag.current
      const layer = state.layers.find(item => item.id === id)
      const patch = layer.type === 'rect'
        ? { x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) }
        : { x2: p.x, y2: p.y }
      dispatch({ type: 'update', id, patch, transient: true })
    } else {
      const dx = p.x - drag.current.from.x
      const dy = p.y - drag.current.from.y
      const o = drag.current.origin
      const patch = o.type === 'arrow' ? { x1: o.x1 + dx, y1: o.y1 + dy, x2: o.x2 + dx, y2: o.y2 + dy } : { x: o.x + dx, y: o.y + dy }
      dispatch({ type: 'update', id, patch, transient: true })
    }
  }
  const onPointerUp = () => {
    if (!drag.current) return
    drag.current = null
    dispatch({ type: 'commit' })
  }
  const saveAnnotations = async () => {
    if (!state?.layers.length) return
    setSaving(true)
    try {
      const blob = await flattenToPng(image, state.layers)
      const parent = JSON.stringify({ kind: 'asset', assetId })
      await uploadLibraryImage(blob, { origin: 'refine', parent, annotations: JSON.stringify(state.layers) })
      toast('已存为新版本')
      onClose()
    } catch (err) {
      toast(err.message, true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="ws-canvas" role="dialog" aria-modal="true" aria-label="画布精修">
      <header className="ws-canvas-top">
        <button type="button" className="ws-btn ws-lib-quiet" onClick={onClose}>← 返回图库</button>
        <div className="ws-lib-seg" role="tablist" aria-label="精修方式">
          {[['annotate', '标注'], ['inpaint', '局部重绘'], ['rewrite', '整图改写']].map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'is-on' : ''} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        <span className="ws-grow" />
        {tab === 'annotate' ? <button type="button" className="ws-btn is-primary" disabled={!state?.layers.length || saving} onClick={saveAnnotations}>{saving ? '保存中…' : '保存为新版本'}</button> : null}
      </header>
      <div className="ws-canvas-body">
        {tab === 'annotate' ? (
          <nav className="ws-canvas-tools" aria-label="标注工具">
            {TOOLS.map(item => (
              <button key={item.id} type="button" aria-pressed={tool === item.id} className={tool === item.id ? 'is-on' : ''} title={`${item.label}（${item.key}）`} onClick={() => setTool(item.id)}>
                {item.label}<kbd>{item.key}</kbd>
              </button>
            ))}
            <hr />
            {ANNOTATION_COLORS.map(color => (
              <button key={color} type="button" className={`ws-canvas-swatch${state?.color === color ? ' is-on' : ''}`} style={{ '--swatch': color }} aria-label={`颜色 ${color}`} aria-pressed={state?.color === color} onClick={() => dispatch({ type: 'color', color })} />
            ))}
          </nav>
        ) : null}
        <div ref={stageRef} className="ws-canvas-stage">
          {image ? (
            <div className="ws-canvas-frame" style={{ aspectRatio: `${state.width} / ${state.height}` }}>
              <img src={image.src} alt="" draggable={false} />
              <canvas ref={overlayRef} width={state.width} height={state.height} data-tool={tool}
                onPointerDown={tab === 'annotate' ? onPointerDown : undefined}
                onPointerMove={tab === 'annotate' ? onPointerMove : undefined}
                onPointerUp={tab === 'annotate' ? onPointerUp : undefined} />
              {/* Phase 4：局部重绘的 mask 画布叠在这里 */}
            </div>
          ) : <span className="ws-shimmer">正在打开画布…</span>}
        </div>
        <VersionRail card={card} currentAssetId={assetId} />
      </div>
    </div>
  )
}

function drawSelection(ctx, layer) {
  ctx.save()
  ctx.setLineDash([8, 6])
  ctx.strokeStyle = 'rgba(27,26,23,0.7)'
  ctx.lineWidth = 1.5
  const box = layer.type === 'rect' ? [layer.x, layer.y, layer.w, layer.h]
    : layer.type === 'label' ? [layer.x - layer.r, layer.y - layer.r, layer.r * 2, layer.r * 2]
    : layer.type === 'arrow' ? [Math.min(layer.x1, layer.x2), Math.min(layer.y1, layer.y2), Math.abs(layer.x2 - layer.x1), Math.abs(layer.y2 - layer.y1)]
    : [layer.x, layer.y - layer.size, layer.text.length * layer.size * 0.95, layer.size * 1.2]
  ctx.strokeRect(box[0] - 6, box[1] - 6, box[2] + 12, box[3] + 12)
  ctx.restore()
}

function VersionRail({ card }) {
  return (
    <aside className="ws-canvas-versions" aria-label="版本">
      <h3>版本</h3>
      <ol>
        {card.versions.map((item, index) => (
          <li key={item.key} className={item.key === card.lead.key ? 'is-on' : ''}>
            <img src={apiUrl(item.url)} alt="" />
            <span>v{index + 1}{item.inUse ? ' · 在用' : ''}</span>
          </li>
        ))}
      </ol>
    </aside>
  )
}
```

需要的小改动：
- `canvasReducer` 加一个 `'__init'` 分支：`case '__init': return action.state`（React `useReducer` 初始值为 `null`，加载完图片后再初始化）。在 Task 13 测试里补一条断言。
- `library/import` 直接用现有的 `postJson`（返回响应体，不改 `library` 状态）。
- `library/upload` 接受 `annotations` 查询参数（`JSON.parse` 后交给 `addAssetRecord`，超过 200 个图层报 400）。查询串长度：200 个图层约 30 KB，在 Node 默认 16 KB 请求头上限之外，所以 **`annotations` 改为放进 `multipart` 不划算**，改走两步：先 `library/upload` 拿到新素材 id，再 `libraryPost('library/annotate', { assetId, annotations })` 写入图层。按两步实现，并为 `library/annotate` 补测试。
- 文字工具用 `window.prompt` 只是第一版占位；原型里是就地输入框（`contenteditable` 浮在点击位置）。实现时按原型做就地输入，回车提交、`Esc` 取消、失焦提交，空内容走 `commit-text` 删除。

**Step 4: 样式（追加，数值以原型为准）**

```css
.ws-canvas { position: fixed; inset: 0; z-index: 50; display: flex; flex-direction: column; background: var(--bg); animation: ws-canvas-in var(--dur-fast) var(--ease-out); }
.ws-canvas-top { display: flex; align-items: center; gap: 16px; height: 56px; padding: 0 20px; border-bottom: 1px solid var(--line); }
.ws-canvas-body { flex: 1; min-height: 0; display: grid; grid-template-columns: 72px 1fr 216px; }
.ws-canvas-tools { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 16px 0; border-right: 1px solid var(--hair); }
.ws-canvas-tools button { all: unset; cursor: pointer; width: 56px; padding: 8px 0; text-align: center; font-size: 12px; color: var(--ink2); border-radius: 8px; display: grid; gap: 2px; }
.ws-canvas-tools button.is-on { background: var(--card); color: var(--ink); box-shadow: 0 0 0 1px var(--line); }
.ws-canvas-tools kbd { font: 11px/1 ui-monospace, monospace; color: var(--ink3); }
.ws-canvas-tools hr { width: 32px; border: 0; border-top: 1px solid var(--hair); margin: 8px 0; }
.ws-canvas-swatch { width: 22px !important; height: 22px; padding: 0 !important; border-radius: 50% !important; background: var(--swatch); box-shadow: 0 0 0 1px var(--line) !important; }
.ws-canvas-swatch.is-on { box-shadow: 0 0 0 2px var(--card), 0 0 0 3.5px var(--ink) !important; }
.ws-canvas-stage { display: grid; place-items: center; padding: 32px; min-width: 0; min-height: 0; background: radial-gradient(circle at 1px 1px, var(--hair) 1px, transparent 0) 0 0 / 20px 20px; }
.ws-canvas-frame { position: relative; max-width: 100%; max-height: 100%; box-shadow: 0 1px 2px rgb(0 0 0 / 0.08), 0 24px 48px -24px rgb(0 0 0 / 0.25); }
.ws-canvas-frame img, .ws-canvas-frame canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.ws-canvas-frame img { position: relative; }
.ws-canvas-frame canvas[data-tool='select'] { cursor: default; }
.ws-canvas-frame canvas:not([data-tool='select']) { cursor: crosshair; }
.ws-canvas-versions { border-left: 1px solid var(--hair); padding: 16px; overflow: auto; }
.ws-canvas-versions h3 { font-size: 12px; font-weight: 500; color: var(--ink3); margin: 0 0 12px; letter-spacing: 0.08em; }
.ws-canvas-versions ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
.ws-canvas-versions img { width: 100%; border-radius: 4px; box-shadow: 0 0 0 1px var(--line); }
.ws-canvas-versions li.is-on img { box-shadow: 0 0 0 2px var(--ink); }
.ws-canvas-versions span { font-size: 12px; color: var(--ink2); }
@keyframes ws-canvas-in { from { opacity: 0; transform: scale(0.995); } }
@media (prefers-reduced-motion: reduce) { .ws-canvas { animation: none; } }
```

**Step 5: 测试、构建、人工验证**

Run: `npm run build && npm test`
Expected: 全部 PASS

人工检查（`npm run dev`）：
- 卡片「精修」打开画布；正文远程图第一次打开时生成 snapshot，不重复生成
- R / A / N / T / V 切工具；画框、箭头、编号（1、2、3 递增）、文字；`⌘Z` / `⇧⌘Z`；`Delete` 删选中
- 保存后回到图库，卡片显示 v2；再打开 v2，标注仍是可编辑图层（不是烤死在图上）
- 导出的 PNG 分辨率等于原图

**Step 6: 提交**

```bash
git add client/image-canvas.jsx client/canvas-model.js client/library.jsx client/library-model.js client/state.js client/styles.css src/library-routes.js test/library-routes.test.js test/canvas-model.test.js test/library-model.test.js
git commit -m "feat(canvas): annotate images and save as new versions"
```

---

### Task 16: 「用到文章」`library/apply`

**Files:**
- Create: `src/library-apply.js`
- Modify: `src/markdown-images.js`（导出通用 `replaceImageSources`，`replaceFeishuImages` 改为调用它）
- Modify: `src/library-routes.js`（`library/apply`）
- Modify: `client/library.jsx` / `client/image-canvas.jsx`（版本栏每一版「用到文章」按钮）
- Test: `test/library-apply.test.js`

**行为：** 对素材 `assetId`，沿 `chainKey` 找到链根：

| 链根 | 动作 |
| --- | --- |
| `cover:<articleId>:<imageId>` | `bindCover(select: true)`，新 `coverRuns` 带 `libraryChainKey`，同一张卡片里显示新封面为「在用」 |
| `inline:<articleId>:<diagramId>` | 先确保链里有原图 snapshot（没有就 `library/import` 同款逻辑补一张）；PNG 化后 `saveInlineImage` 得新 `assetId`；若插图已插入正文：要求 Cloudinary，`uploadInlineImage` 得新地址，在 `expectedText` 校验通过后把段落里的旧地址替换成新地址并 `snapshot(article, '图库替换插图')`；最后更新 `diagram.assetId / publicUrl / generatedAt` |
| `body:<articleId>:<blockId>:<index>` | 要求 Cloudinary；先补 snapshot；`uploadLocalImage` 得新地址；`expectedText` 校验后替换该段第 `index` 张图的地址并 `snapshot(article, '图库替换正文图片')` |
| `asset:*` | 400「这张素材还没有绑定到文章，请先绑定。」 |

`expectedText`：前端从图库数据里拿不到段落原文，所以 `library/apply` 第一步由服务端读取当前段落文本作为 `expectedText`，上传 Cloudinary（耗时）之后在 `store.update` 内再比较一次，不一致回 409「段落在替换期间被改动，请刷新后再试。」。

**Step 1: 写失败测试**

```js
// test/library-apply.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { replaceImageSources } from '../src/markdown-images.js'
import { updateSettings } from '../src/settings.js'
import { setupLibrary } from './library-routes.test.js'

const png = PNG.sync.write({ width: 32, height: 18, data: Buffer.alloc(32 * 18 * 4, 77) })
const NEW_URL = 'https://res.cloudinary.com/demo/image/upload/v2/new.png'

test('replaceImageSources 只替换图片地址，不动代码块', () => {
  const text = '看图 ![a](https://x/a.png) 和 `![b](https://x/a.png)`'
  assert.equal(replaceImageSources(text, new Map([['https://x/a.png', 'https://y/b.png']])), '看图 ![a](https://y/b.png) 和 `![b](https://x/a.png)`')
})

test('正文图：用到文章后替换链接，链不断，可撤销', async () => {
  const fetchImpl = async url => (String(url).includes('cloudinary') ? Response.json({ secure_url: NEW_URL }) : new Response(png, { headers: { 'content-type': 'image/png' } }))
  const { request, store, article } = await setupLibrary({ fetchImpl })
  await updateSettings(store.root, { cloudinary: { cloudName: 'demo', apiKey: 'k', apiSecret: 's' } })
  const ref = { kind: 'body', articleId: article.id, blockId: article.blocks[1].id, index: 0 }
  const { body: imported } = await request('library/import', { ref })
  const { body: uploaded } = await request(`library/upload?origin=refine&parent=${encodeURIComponent(JSON.stringify({ kind: 'asset', assetId: imported.assetId }))}`, png)
  const refined = uploaded.items.filter(item => item.kind === 'asset' && item.origin === 'refine')[0]
  const res = await request('library/apply', { assetId: refined.ref.assetId })
  assert.equal(res.status, 200, res.body.error)
  const saved = (await store.read()).articles[0]
  assert.match(saved.blocks[1].text, /new\.png/)
  const chain = res.body.items.filter(item => item.chainKey === `body:${article.id}:${ref.blockId}:0`)
  assert.ok(chain.length >= 3)
})

test('未配置 Cloudinary 时正文图不能替换', async () => {
  const { request, article } = await setupLibrary({ fetchImpl: async () => new Response(png, { headers: { 'content-type': 'image/png' } }) })
  const ref = { kind: 'body', articleId: article.id, blockId: article.blocks[1].id, index: 0 }
  const { body: imported } = await request('library/import', { ref })
  const res = await request('library/apply', { assetId: imported.assetId })
  assert.equal(res.status, 400)
  assert.match(res.body.error, /Cloudinary/)
})

test('未绑定的素材不能直接用到文章', async () => {
  const { request } = await setupLibrary()
  const { body } = await request('library/upload?origin=upload', png)
  const res = await request('library/apply', { assetId: body.items.find(item => item.kind === 'asset').ref.assetId })
  assert.equal(res.status, 400)
})
```

再补一条插图用例（已生成未插入：只换 `assetId`，旧文件仍可通过 snapshot 读到）和一条已插入用例（换 `publicUrl` 与段落文本）。写法参照 `test/inline-diagram-routes.test.js` 的 `seedGenerated`。

**Step 2: 跑测试确认失败**

Run: `npm run build && node --test test/library-apply.test.js`
Expected: FAIL

**Step 3: 实现**

`src/markdown-images.js`：

```js
export function replaceImageSources(markdown, replacements) {
  let out = ''
  let cursor = 0
  for (const match of imageMatches(markdown)) {
    if (!replacements.has(match[4])) continue
    const start = match.index + match[3].length
    out += markdown.slice(cursor, start) + replacements.get(match[4])
    cursor = start + match[4].length
  }
  return out + markdown.slice(cursor)
}

export function replaceFeishuImages(markdown, replacements) {
  return replaceImageSources(markdown, replacements)
}
```

`src/library-apply.js`：

```js
// src/library-apply.js
// 「用到文章」：把版本链上的某一版替换进链根所在的文章位置。替换前保证原图有 snapshot，版本链不断。
import { snapshot, touch } from './article.js'
import { uploadInlineImage, uploadLocalImage } from './cloudinary.js'
import { saveInlineImage } from './inline-assets.js'
import { addAssetRecord, addBinding, findAsset, libraryStoreFor, readLibraryFile, saveLibraryFile } from './image-library.js'
import { bindCover } from './library-bind.js'
import { bodySource, readRefImage } from './library-refs.js'
import { replaceImageSources } from './markdown-images.js'
import { readSettings } from './settings.js'

const conflict = message => Object.assign(new Error(message), { status: 409 })

export function parseChainRoot(chainKey) {
  const [kind, articleId, a, b] = String(chainKey).split(':')
  if (kind === 'cover') return { kind, articleId, imageId: a }
  if (kind === 'inline') return { kind, articleId, diagramId: a }
  if (kind === 'body') return { kind, articleId, blockId: a, index: Number(b) }
  return null
}

async function ensureSnapshot(deps, root) {
  const libraryStore = libraryStoreFor(deps.store)
  const chainKey = `${root.kind}:${root.articleId}:${root.kind === 'inline' ? root.diagramId : `${root.blockId}:${root.index}`}`
  if ((await libraryStore.read()).assets.some(item => item.origin === 'snapshot' && item.chainKey === chainKey)) return
  const [state, library] = await Promise.all([deps.store.read(), libraryStore.read()])
  const buffer = await readRefImage({ root: deps.store.root, articles: state.articles, library, fetchImpl: deps.fetchImpl }, root)
  const file = await saveLibraryFile(deps.store.root, buffer)
  await libraryStore.update(next => addAssetRecord(next, { file, origin: 'snapshot', parentRef: root }))
}

async function requireCloudinary(root) {
  const { cloudinary } = await readSettings(root)
  if (!cloudinary?.cloudName || !cloudinary?.apiKey || !cloudinary?.apiSecret) {
    throw Object.assign(new Error('替换正文里的图片需要先在设置中配置 Cloudinary 图床。'), { status: 400 })
  }
  return cloudinary
}

export async function applyAsset(deps, { assetId }, guards) {
  const libraryStore = libraryStoreFor(deps.store)
  const asset = findAsset(await libraryStore.read(), assetId)
  const root = parseChainRoot(asset.chainKey)
  if (!root) throw Object.assign(new Error('这张素材还没有绑定到文章，请先绑定。'), { status: 400 })
  if (root.kind === 'cover') {
    await bindCover(deps, { assetId, articleId: root.articleId, select: true }, guards)
  } else if (root.kind === 'inline') {
    await applyInline(deps, asset, root, guards)
  } else {
    await applyBody(deps, asset, root)
  }
  await libraryStore.update(state => addBinding(state, assetId, { target: 'apply', articleId: root.articleId, at: new Date().toISOString() }))
}

async function applyInline(deps, asset, root, guards) {
  if (guards.isDiagramBusy(root.articleId)) throw conflict('请等当前插图任务结束后再替换。')
  await ensureSnapshot(deps, root)
  const { normalizeImageFormat } = await import('../dist/image-crop.mjs')
  const png = normalizeImageFormat(await readLibraryFile(deps.store.root, asset.id, asset.format), 'png')
  const newAssetId = await saveInlineImage(deps.store.root, png)
  const state = await deps.store.read()
  const article = state.articles.find(item => item.id === root.articleId && !item.archivedAt)
  const diagram = article?.inlineDiagrams?.find(item => item.id === root.diagramId)
  if (!diagram) throw conflict('这条插图已经不在了。')
  const block = diagram.publicUrl ? article.blocks.find(item => item.id === diagram.insertedBlockId && item.text.includes(diagram.publicUrl)) : null
  const expectedText = block?.text ?? null
  const newUrl = block ? await uploadInlineImage(png, await requireCloudinary(deps.store.root), { articleId: article.id, assetId: newAssetId }, deps.fetchImpl) : null
  await deps.store.update(next => {
    const current = next.articles.find(item => item.id === root.articleId)
    const target = current?.inlineDiagrams?.find(item => item.id === root.diagramId)
    if (!target) throw conflict('这条插图已经不在了。')
    if (block) {
      const live = current.blocks.find(item => item.id === block.id)
      if (live?.text !== expectedText) throw conflict('段落在替换期间被改动，请刷新后再试。')
      snapshot(current, '图库替换插图')
      live.text = replaceImageSources(live.text, new Map([[target.publicUrl, newUrl]]))
      target.publicUrl = newUrl
    } else {
      target.publicUrl = null
    }
    Object.assign(target, { assetId: newAssetId, format: 'png', generatedAt: new Date().toISOString() })
    touch(current)
  })
}

async function applyBody(deps, asset, root) {
  const cloudinary = await requireCloudinary(deps.store.root)
  await ensureSnapshot(deps, root)
  const state = await deps.store.read()
  const article = state.articles.find(item => item.id === root.articleId && !item.archivedAt)
  if (!article) throw conflict('图片所属文章不存在或已归档。')
  const { block, src } = bodySource(article, root.blockId, root.index)
  const expectedText = block.text
  const newUrl = await uploadLocalImage(await readLibraryFile(deps.store.root, asset.id, asset.format), cloudinary, deps.fetchImpl)
  await deps.store.update(next => {
    const current = next.articles.find(item => item.id === root.articleId)
    const live = current?.blocks.find(item => item.id === root.blockId)
    if (live?.text !== expectedText) throw conflict('段落在替换期间被改动，请刷新后再试。')
    snapshot(current, '图库替换正文图片')
    live.text = replaceImageSources(live.text, new Map([[src, newUrl]]))
    touch(current)
  })
}
```

> 同一段里出现两次相同地址时，`replaceImageSources` 会一起替换。这是可以接受的（同一张图），但要在测试里写明。

路由：

```js
    case 'library/apply': {
      await applyAsset(deps, body, helpers.guards)
      return helpers.json(res, 200, await libraryView(deps))
    }
```

**Step 4: 前端**

版本栏每一版（非在用、且链根不是 `asset:`）显示「用到文章」：`libraryPost('library/apply', { assetId: item.ref.assetId })`。正文图 / 已插入插图且 `data.cloudinaryReady === false` 时按钮禁用，并显示提示「需要先配置 Cloudinary 图床」（点击打开设置）。

**Step 5: 测试与提交**

Run: `npm run build && node --test test/library-apply.test.js test/inline-diagram-routes.test.js test/markdown-reimport.test.js && npm test`
Expected: PASS

```bash
git add src/library-apply.js src/markdown-images.js src/library-routes.js client/library.jsx client/image-canvas.jsx test/library-apply.test.js
git commit -m "feat(library): apply refined versions back to covers, inline diagrams and body images"
```

---

## Phase 4 · 画布 AI

### Task 17: mask 羽化、描边提示与回贴（`src/image-ops.js`）

**Files:**
- Modify: `src/image-ops.js`（追加）
- Test: `test/image-ops.test.js`（追加）

**约定：** 前端上传的 mask 是与原图同尺寸的 PNG，**alpha 通道即 mask**（涂抹处不透明，其余全透明）。尺寸不同会先双线性缩放到原图尺寸。

**Step 1: 写失败测试**

```js
// 追加到 test/image-ops.test.js
import { compositeMasked, featherMask, finishInpaint, hardMask, inpaintReference, outlineMask } from '../src/image-ops.js'

const maskPng = (width, height, rect) => {
  const data = Buffer.alloc(width * height * 4)
  for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) data[(y * width + x) * 4 + 3] = 255
  return PNG.sync.write({ width, height, data })
}

test('hardMask 取 alpha 并二值化，空 mask 报错', () => {
  const mask = hardMask(decodeImage(maskPng(10, 10, { x: 2, y: 2, w: 3, h: 3 })), 10, 10)
  assert.equal(mask.reduce((sum, v) => sum + v, 0), 9)
  assert.throws(() => hardMask(decodeImage(maskPng(4, 4, { x: 0, y: 0, w: 0, h: 0 })), 4, 4), /先涂出/)
})

test('featherMask 只在 mask 内部渐变，外部严格为 0', () => {
  const hard = hardMask(decodeImage(maskPng(40, 40, { x: 10, y: 10, w: 20, h: 20 })), 40, 40)
  const soft = featherMask(hard, 40, 40, 4)
  assert.equal(soft[5 * 40 + 5], 0)
  assert.equal(soft[10 * 40 + 9], 0)
  assert.ok(soft[20 * 40 + 20] > 0.99)
  assert.ok(soft[10 * 40 + 10] > 0 && soft[10 * 40 + 10] < 1)
})

test('finishInpaint：mask 外像素与原图逐字节相同', () => {
  const original = PNG.sync.write(solid(40, 20, [10, 20, 30]))
  const generated = PNG.sync.write(solid(80, 40, [250, 0, 0]))
  const out = decodeImage(finishInpaint(original, generated, maskPng(40, 20, { x: 10, y: 5, w: 10, h: 10 }), { feather: 2 }))
  assert.deepEqual([out.width, out.height], [40, 20])
  assert.deepEqual([...out.data.subarray(0, 4)], [10, 20, 30, 255])
  const center = (12 * 40 + 15) * 4
  assert.ok(out.data[center] > 200)
})

test('inpaintReference 在 mask 外围画出品红描边', () => {
  const original = PNG.sync.write(solid(40, 40, [0, 0, 0]))
  const ref = decodeImage(inpaintReference(original, maskPng(40, 40, { x: 15, y: 15, w: 10, h: 10 }), { width: 3 }))
  const ring = (13 * 40 + 20) * 4
  assert.deepEqual([...ref.data.subarray(ring, ring + 3)], [255, 0, 255])
  const inside = (20 * 40 + 20) * 4
  assert.deepEqual([...ref.data.subarray(inside, inside + 3)], [0, 0, 0])
})
```

**Step 2: 跑测试确认失败**

Run: `node --test test/image-ops.test.js`
Expected: FAIL

**Step 3: 实现（追加到 `src/image-ops.js`）**

```js
export function hardMask(maskImage, width, height) {
  const scaled = maskImage.width === width && maskImage.height === height ? maskImage : resizeBilinear(maskImage, width, height)
  const out = new Float32Array(width * height)
  let any = false
  for (let i = 0; i < out.length; i++) {
    if (scaled.data[i * 4 + 3] >= 128) { out[i] = 1; any = true }
  }
  if (!any) throw Object.assign(new Error('请先涂出要修改的区域。'), { status: 400 })
  return out
}

function blurH(src, dst, w, h, r) {
  const div = 2 * r + 1
  for (let y = 0; y < h; y++) {
    const row = y * w
    let sum = 0
    for (let x = -r; x <= r; x++) sum += src[row + Math.min(w - 1, Math.max(0, x))]
    for (let x = 0; x < w; x++) {
      dst[row + x] = sum / div
      sum += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)]
    }
  }
}

function blurV(src, dst, w, h, r) {
  const div = 2 * r + 1
  for (let x = 0; x < w; x++) {
    let sum = 0
    for (let y = -r; y <= r; y++) sum += src[Math.min(h - 1, Math.max(0, y)) * w + x]
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / div
      sum += src[Math.min(h - 1, y + r + 1) * w + x] - src[Math.max(0, y - r) * w + x]
    }
  }
}

function boxBlur(mask, w, h, r, passes = 2) {
  let a = Float32Array.from(mask)
  const b = new Float32Array(mask.length)
  for (let i = 0; i < passes; i++) { blurH(a, b, w, h, r); blurV(b, a, w, h, r) }
  return a
}

// 羽化只向内收：结果乘回硬 mask，保证涂抹区域以外的像素一个都不变。
export function featherMask(hard, w, h, radius) {
  if (radius <= 0) return Float32Array.from(hard)
  const soft = boxBlur(hard, w, h, radius)
  for (let i = 0; i < soft.length; i++) soft[i] = hard[i] ? Math.min(1, soft[i] * 2 - 1 > 0 ? soft[i] * 2 - 1 : 0.0001) : 0
  return soft
}

export function outlineMask(src, hard, { width = 6, color = [255, 0, 255] } = {}) {
  const grown = boxBlur(hard, src.width, src.height, width, 1)
  const data = Buffer.from(src.data)
  for (let i = 0; i < hard.length; i++) {
    if (!hard[i] && grown[i] > 0) data.set(color, i * 4)
  }
  return { width: src.width, height: src.height, data }
}

export function compositeMasked(base, edited, alpha) {
  const data = Buffer.from(base.data)
  for (let i = 0; i < alpha.length; i++) {
    const a = alpha[i]
    if (!a) continue
    const o = i * 4
    for (let c = 0; c < 3; c++) data[o + c] = Math.round(base.data[o + c] * (1 - a) + edited.data[o + c] * a)
  }
  return { width: base.width, height: base.height, data }
}

export function inpaintReference(originalBuffer, maskBuffer, { width } = {}) {
  const original = decodeImage(originalBuffer)
  const hard = hardMask(decodeImage(maskBuffer), original.width, original.height)
  const ring = width ?? Math.max(4, Math.round(Math.min(original.width, original.height) / 160))
  return encodeImage(outlineMask(original, hard, { width: ring }), 'png')
}

export function finishInpaint(originalBuffer, generatedBuffer, maskBuffer, { feather } = {}) {
  const original = decodeImage(originalBuffer)
  const edited = fitToSize(decodeImage(generatedBuffer), original.width, original.height)
  const hard = hardMask(decodeImage(maskBuffer), original.width, original.height)
  const radius = feather ?? Math.max(4, Math.round(Math.min(original.width, original.height) / 90))
  return encodeImage(compositeMasked(original, edited, featherMask(hard, original.width, original.height, radius)), 'png')
}
```

> `featherMask` 的映射 `soft * 2 - 1`：边缘处盒式模糊约为 0.5，映射后接近 0，中心为 1，形成只在 mask 内部的渐变。`0.0001` 兜底保证 mask 内每个像素至少取一点生成结果（避免边缘出现一圈完全没改的像素被误以为没生效）。测试已经覆盖「外部严格为 0」和「内部渐变」。

**Step 4: 跑测试确认通过**

Run: `npm run build && node --test test/image-ops.test.js`
Expected: PASS（10 tests）

**Step 5: 提交**

```bash
git add src/image-ops.js test/image-ops.test.js
git commit -m "feat(image): mask feathering, outline hint and masked composite"
```

---

### Task 18: AI 编辑任务 `library/edit`

**Files:**
- Modify: `src/library-jobs.js`（`startLibraryEdit`）
- Modify: `src/library-routes.js`（`library/edit`，JSON 上限放宽到 10 MB）
- Modify: `src/host.js`（分流时把 `readJson` 包装成 `limit => readJson(req, limit)` 已可用，无需改；确认 `library/edit` 读取时传 `10_000_000`）
- Test: `test/library-jobs.test.js`（追加）

**提示词：**

```js
export const INPAINT_PROMPT = instruction => [
  'Edit the supplied image. A bright magenta outline marks the only region you may change.',
  `Inside that region: ${instruction}`,
  'Outside the outline, reproduce the image exactly: same composition, framing, colors, text and details.',
  'Do not draw the magenta outline in the result. Keep the same aspect ratio.',
].join('\n')

export const REWRITE_PROMPT = instruction => [
  'Use the supplied image as the base.',
  instruction,
  'Keep the overall composition and aspect ratio unless the instruction asks otherwise. Do not add watermarks, logos or extra text.',
].join('\n')
```

**Step 1: 写失败测试**

```js
// 追加到 test/library-jobs.test.js
const maskDataUrl = (width, height) => {
  const data = Buffer.alloc(width * height * 4)
  for (let y = 4; y < 10; y++) for (let x = 4; x < 10; x++) data[(y * width + x) * 4 + 3] = 255
  return `data:image/png;base64,${PNG.sync.write({ width, height, data }).toString('base64')}`
}

test('局部重绘：结果尺寸等于原图，进入同一条版本链', async () => {
  const red = PNG.sync.write({ width: 64, height: 36, data: Buffer.alloc(64 * 36 * 4, 255) })
  const seen = []
  const fetchImpl = async (url, init) => {
    seen.push(JSON.parse(init.body))
    return { ok: true, status: 200, json: async () => ({ data: [{ b64_json: red.toString('base64') }] }) }
  }
  const { request, store } = await setupLibrary({ fetchImpl })
  await updateSettings(store.root, { arkKey: 'k' })
  const base = PNG.sync.write({ width: 32, height: 18, data: Buffer.alloc(32 * 18 * 4, 30) })
  const { body } = await request('library/upload?origin=upload', base)
  const assetId = body.items.find(item => item.kind === 'asset').ref.assetId
  const res = await request('library/edit', { ref: { kind: 'asset', assetId }, mode: 'inpaint', instruction: '把这块换成一只猫', mask: maskDataUrl(32, 18) })
  assert.equal(res.status, 200, res.body.error)
  const done = await waitJobs(request)
  const edited = done.items.find(item => item.origin === 'inpaint')
  assert.deepEqual([edited.width, edited.height], [32, 18])
  assert.equal(edited.chainKey, `asset:${assetId}`)
  assert.match(seen[0].prompt, /magenta outline/)
  assert.ok(seen[0].image, '局部重绘必须带参考图')
})

test('整图改写不需要 mask；局部重绘缺 mask 报错', async () => {
  const { request, store } = await setupLibrary({ fetchImpl: arkOk })
  await updateSettings(store.root, { arkKey: 'k' })
  const { body } = await request('library/upload?origin=upload', png)
  const assetId = body.items.find(item => item.kind === 'asset').ref.assetId
  assert.equal((await request('library/edit', { ref: { kind: 'asset', assetId }, mode: 'inpaint', instruction: 'x' })).status, 400)
  const ok = await request('library/edit', { ref: { kind: 'asset', assetId }, mode: 'rewrite', instruction: '换成水彩风' })
  assert.equal(ok.status, 200, ok.body.error)
  const done = await waitJobs(request)
  const rewritten = done.items.find(item => item.origin === 'rewrite')
  assert.deepEqual([rewritten.width, rewritten.height], [320, 180])
})
```

**Step 2: 跑测试确认失败**

Run: `npm run build && node --test test/library-jobs.test.js`
Expected: FAIL

**Step 3: 实现（追加到 `src/library-jobs.js`）**

```js
const nearestAspect = (width, height) => {
  const ratio = width / height
  return Object.entries(LIBRARY_ASPECTS).sort(([, a], [, b]) => Math.abs(a.ratio[0] / a.ratio[1] - ratio) - Math.abs(b.ratio[0] / b.ratio[1] - ratio))[0][0]
}

export async function startLibraryEdit(deps, body) {
  const { store, fetchImpl, ownerId = null, hostLabel = 'dsh' } = deps
  const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : ''
  if (!instruction) throw Object.assign(new Error('请先写一句改法。'), { status: 400 })
  if (instruction.length > 1000) throw Object.assign(new Error('改法不能超过 1000 字。'), { status: 400 })
  if (!['inpaint', 'rewrite'].includes(body.mode)) throw Object.assign(new Error('精修方式无效。'), { status: 400 })
  let mask = null
  if (body.mode === 'inpaint') {
    const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.mask ?? ''))
    if (!match) throw Object.assign(new Error('请先涂出要修改的区域。'), { status: 400 })
    mask = Buffer.from(match[1], 'base64')
  }
  const provider = await resolveImageProvider(store.root)
  const libraryStore = libraryStoreFor(store)
  const [state, library] = await Promise.all([store.read(), libraryStore.read()])
  const original = await readRefImage({ root: store.root, articles: state.articles, library, fetchImpl }, body.ref)
  const ops = await import('../dist/image-ops.mjs')
  const { width, height } = ops.decodeImage(original)
  const reference = body.mode === 'inpaint' ? ops.inpaintReference(original, mask) : original
  const job = {
    id: randomUUID(), kind: body.mode, status: 'running', prompt: instruction, aspect: nearestAspect(width, height),
    count: 1, done: 0, assetIds: [], errors: [], createdAt: new Date().toISOString(),
  }
  const lease = acquireJobLeaseSync(store.root, 'library', `edit-${job.id.slice(0, 8)}`, { ownerId, host: hostLabel, label: body.mode === 'inpaint' ? '局部重绘' : '整图改写', kind: 'library', jobId: job.id })
  table(store).set(job.id, job)
  const prompt = body.mode === 'inpaint' ? INPAINT_PROMPT(instruction) : REWRITE_PROMPT(instruction)
  const options = { ...libraryImageOptions(provider.provider, job.aspect), apiKey: provider.apiKey, model: provider.model, baseUrl: provider.baseUrl, format: 'png', referenceImage: toDataUrl(reference), storeRoot: store.root, subject: '图片' }
  const run = async () => {
    try {
      const raw = await generateCoverImage(provider.provider, prompt, options, fetchImpl)
      const finished = body.mode === 'inpaint'
        ? ops.finishInpaint(original, raw, mask)
        : ops.encodeImage(ops.fitToSize(ops.decodeImage(raw), width, height), 'png')
      const file = await saveLibraryFile(store.root, finished)
      const record = await libraryStore.update(next => addAssetRecord(next, {
        file, origin: body.mode, prompt: instruction, provider: provider.provider, model: provider.model, parentRef: body.ref,
      }))
      job.assetIds.push(record.id)
    } catch (err) {
      job.errors.push(err.name === 'TimeoutError' ? '生成超时，请重试。' : err.message)
    } finally {
      job.done = 1
    }
  }
  run().finally(() => {
    job.status = job.assetIds.length ? 'succeeded' : 'failed'
    job.finishedAt = Date.now()
    lease.release()
  })
  return job
}
```

路由（`library/edit` 需要更大的 JSON 上限，mask 是 data URL）：

```js
  const body = await helpers.readJson(req, path === 'library/edit' ? 10_000_000 : undefined)
  // switch 中
    case 'library/edit': {
      await startLibraryEdit(deps, body)
      return helpers.json(res, 200, await libraryView(deps))
    }
```

> `helpers.readJson` 就是 host 里的 `readJson(req, limit = MAX_JSON)`，传 `undefined` 会走默认值。

**Step 4: 跑测试确认通过**

Run: `npm run build && node --test test/library-jobs.test.js`
Expected: PASS

**Step 5: 提交**

```bash
git add src/library-jobs.js src/library-routes.js test/library-jobs.test.js
git commit -m "feat(library): AI inpaint and rewrite jobs with local composite"
```

---

### Task 19: 画布 AI 面板与版本对比

**Files:**
- Modify: `client/image-canvas.jsx`（「局部重绘」「整图改写」两个页签；mask 画笔；前后对比滑杆）
- Create: `client/canvas-mask.js`（画笔路径 → mask PNG，纯函数部分可测）
- Test: `test/canvas-mask.test.js`

**交互（以原型为准）：**
- 局部重绘：画笔（默认半径 = 短边 / 24，可用 `[` `]` 调整）与矩形两种涂抹方式；涂抹区域以半透明品牌橙 `rgba(201,100,62,0.42)` 显示；右侧面板一个改法输入框 +「开始重绘」；空 mask 时按钮禁用。
- 整图改写：右侧面板一个改法输入框 + 预置三个快捷改法（「换成水彩」「改成冷色调」「去掉画面里的文字」），点快捷改法只填入输入框，不直接提交。
- 提交后画布中央出现「显影中」遮罩（与图库占位卡同一个动画），任务结束后自动切到新版本并打开对比滑杆：左原图、右新版本，拖动分割线对比；底部「用到文章」「继续改这一版」「丢弃这一版」。
- 「丢弃这一版」= `library/delete`，确认文案「这一版会从素材库删除，原图不受影响。」。

**Step 1: 写失败测试**

```js
// test/canvas-mask.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { brushRadius, maskBounds, strokesToRects } from '../client/canvas-mask.js'

test('brushRadius 跟随短边并可调', () => {
  assert.equal(brushRadius(2400, 1200), 50)
  assert.equal(brushRadius(2400, 1200, 2), 100)
  assert.equal(brushRadius(100, 100, 0.1), 4)
})

test('maskBounds 计算涂抹范围，空涂抹返回 null', () => {
  assert.equal(maskBounds([]), null)
  assert.deepEqual(maskBounds([{ points: [[10, 10], [20, 30]], r: 5 }]), { x: 5, y: 5, w: 20, h: 30 })
})

test('矩形涂抹转成统一的笔画结构', () => {
  assert.deepEqual(strokesToRects([{ rect: { x: 1, y: 2, w: 3, h: 4 } }]), [{ x: 1, y: 2, w: 3, h: 4 }])
})
```

**Step 2: 实现 `client/canvas-mask.js`**

```js
// client/canvas-mask.js
// 局部重绘的 mask：笔画数据（原图像素坐标）→ 同尺寸 PNG，alpha 通道即 mask。
export function brushRadius(width, height, scale = 1) {
  return Math.max(4, Math.round((Math.min(width, height) / 24) * scale))
}

export function maskBounds(strokes) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const stroke of strokes) {
    if (stroke.rect) {
      minX = Math.min(minX, stroke.rect.x); minY = Math.min(minY, stroke.rect.y)
      maxX = Math.max(maxX, stroke.rect.x + stroke.rect.w); maxY = Math.max(maxY, stroke.rect.y + stroke.rect.h)
      continue
    }
    for (const [x, y] of stroke.points) {
      minX = Math.min(minX, x - stroke.r); minY = Math.min(minY, y - stroke.r)
      maxX = Math.max(maxX, x + stroke.r); maxY = Math.max(maxY, y + stroke.r)
    }
  }
  return Number.isFinite(minX) ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : null
}

export function strokesToRects(strokes) {
  return strokes.filter(stroke => stroke.rect).map(stroke => stroke.rect)
}

export function paintStrokes(ctx, strokes, fill) {
  ctx.save()
  ctx.fillStyle = fill
  ctx.strokeStyle = fill
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const stroke of strokes) {
    if (stroke.rect) { ctx.fillRect(stroke.rect.x, stroke.rect.y, stroke.rect.w, stroke.rect.h); continue }
    ctx.lineWidth = stroke.r * 2
    ctx.beginPath()
    stroke.points.forEach(([x, y], index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    if (stroke.points.length === 1) ctx.lineTo(stroke.points[0][0] + 0.01, stroke.points[0][1])
    ctx.stroke()
  }
  ctx.restore()
}

export function maskDataUrl(width, height, strokes) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  paintStrokes(canvas.getContext('2d'), strokes, '#000')
  return canvas.toDataURL('image/png')
}
```

**Step 3: 接入 `client/image-canvas.jsx`**

- 新增状态：`strokes`（数组）、`brushScale`（默认 1）、`maskMode`（`brush` / `rect`）、`instruction`、`job`（当前任务 id）、`compare`（`{ beforeUrl, afterUrl, position }`）。
- 局部重绘页签：mask 画布叠在标注画布之上，`paintStrokes(ctx, strokes, 'rgba(201,100,62,0.42)')` 实时绘制；提交 `libraryPost('library/edit', { ref: { kind: 'asset', assetId }, mode: 'inpaint', instruction, mask: maskDataUrl(state.width, state.height, strokes) })`。
- 用 `library.jobs` 轮询结果：找到 `kind` 匹配且 `createdAt` 晚于提交时间的任务，`succeeded` 后取 `assetIds[0]` 切换到对比视图。
- 对比视图：两张 `<img>` 叠放，上层 `clip-path: inset(0 0 0 ${position}%)`；分割线可拖动、可用 ←/→ 键每次移动 2%，`role="slider"`、`aria-valuenow`。

**Step 4: 测试、构建、人工验证**

Run: `npm run build && npm test`
Expected: 全部 PASS

人工检查（`npm run dev`，dev 宿主的假生图返回纯色图即可验证流程）：
- 涂抹后提交，结果只在涂抹区域变化，区域外完全不变（放大到像素级看边缘）
- 整图改写结果尺寸与原图一致；封面链上的改写结果仍是 2.35:1
- 对比滑杆鼠标、键盘都能用；「继续改这一版」把当前编辑对象切到新版本
- 生成中关闭画布，回到图库能看到占位卡，完成后版本数 +1（结果没丢）

**Step 5: 提交**

```bash
git add client/image-canvas.jsx client/canvas-mask.js client/styles.css test/canvas-mask.test.js
git commit -m "feat(canvas): AI inpaint and rewrite panels with before/after compare"
```

---

### Task 20: 文档与最终验证

**Files:**
- Modify: `README.md`（「走进工作台」新增「图库」一节，放在「03 · 视觉」之后，配原型截图 `docs/assets/library.webp`）
- Modify: `docs/superpowers/specs/2026-12-06-image-gallery-canvas-design.md`（确认第 12 节与最终实现一致）

**Step 1:** README 新增小节，内容覆盖：图库收哪些图、怎么跳回文章、生图抽屉与四种绑定、画布三种精修、精修结果是新版本且需要点「用到文章」、替换正文图需要 Cloudinary。

**Step 2: 全量验证**

```bash
npm ci
npm run build
npm test
npm run check:package
```

Expected: 全部通过；`check:package` 不报新增文件缺失（`src/library-*.js`、`src/image-*.js` 都在 `files: ["src"]` 范围内，`dist/image-ops.mjs` 在 `dist` 内）。

**Step 3:** `npm run dev` 走完整链路一遍并截图存档：图库 → 生图 → 绑定为封面 → 精修标注 → 局部重绘 → 用到文章 → 稿面确认封面已替换 → 撤销。

**Step 4: 提交**

```bash
git add README.md docs/assets/library.webp docs/superpowers/specs/2026-12-06-image-gallery-canvas-design.md
git commit -m "docs: document image library, canvas refine and generation"
```

---

## 附录 A · 风险与回退

| 风险 | 表现 | 处理 |
| --- | --- | --- |
| 百炼方图 / 竖图尺寸不被接受 | `library/generate` 返回 400 尺寸错误 | Task 10 落地时用真实 Key 各跑一张；不接受就把 `LIBRARY_ASPECTS.square.bailian` 改为 `1328*1328`、`portrait.bailian` 改为 `1140*1472` |
| 模型局部重绘时整体构图跑偏 | 回贴后边缘有接缝 | 回贴保证区域外像素不变，接缝只出现在 mask 内部羽化带；用户可在对比视图丢弃这一版。不在第一版做自动检测 |
| ChatGPT 订阅尺寸固定 | 结果比例不对 | 已统一 `toRatio` / `fitToSize` 后处理 |
| 远程正文图防盗链 | `library/import` 下载失败 | 报「图片下载失败，链接可能已失效」，卡片仍可查看，只是不能精修 |
| 素材库过大 | `images/` 占磁盘 | 上限 2000 张；素材卡片支持删除。不做自动清理 |

## 附录 B · 文件清单

新增：`src/library-aggregate.js`、`src/image-library.js`、`src/library-routes.js`、`src/library-refs.js`、`src/library-jobs.js`、`src/library-bind.js`、`src/library-apply.js`、`src/image-meta.js`、`src/image-ops.js`、`client/library-model.js`、`client/library.jsx`、`client/library-generate.jsx`、`client/library-bind.jsx`、`client/canvas-model.js`、`client/canvas-render.js`、`client/canvas-mask.js`、`client/image-canvas.jsx`，以及对应 `test/*.test.js`。

修改：`src/host.js`（分流 + 守卫注入 + `inlineAnchorOccupied` 改为 import）、`src/inline-diagrams.js`、`src/image-crop.js`、`src/markdown-images.js`、`scripts/build.mjs`、`client/app.jsx`、`client/state.js`、`client/styles.css`、`README.md`。

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { publicSettings, readSettings, updateSettings } from '../src/settings.js'
import { Store } from '../src/store.js'
import { computeNewspicCardKey, xhsNewspicContent } from '../src/derive-shared.js'
import { applyXhsDerivative, derivativesView, recordXhsNewspicPush, selectXhsRun, updateDerivative, xhsRunsView } from '../src/derive.js'
import { contentImageUrls, friendlyWechatError, latestCover, placeholderPng, pushWechatDraft, pushWechatNewspicDraft, rewriteContentImages, verifyCredentials } from '../src/wechat.js'
import { computeWechatCrop1x1, coverSquareFocusLabel, coverSquareObjectPosition, normalizeCoverSquareFocus } from '../src/wechat-meta.js'

test('40164 的报错把 IP 白名单里的 IP 报出来', () => {
  const message = friendlyWechatError(40164, 'invalid ip 203.0.113.7 ipv6 ::ffff:203.0.113.7, not in whitelist rid: 1')
  assert.match(message, /203\.0\.113\.7/)
  assert.match(message, /IP 白名单/)
  assert.doesNotMatch(friendlyWechatError(40164, 'invalid ip not in whitelist'), /undefined/)
})

test('其它错误码翻成给用户看的话', () => {
  assert.match(friendlyWechatError(40013, ''), /AppID/)
  assert.match(friendlyWechatError(40001, ''), /AppSecret/)
  assert.match(friendlyWechatError(48001, ''), /权限/)
  assert.match(friendlyWechatError(45110, 'author size out of limit'), /作者名.*8 个字/)
  assert.match(friendlyWechatError(99999, '自定义原因'), /自定义原因/)
})

test('contentImageUrls 只挑要转存的 http(s) 图', () => {
  const urls = contentImageUrls('<img src="https://a.com/1.png"><img src="https://mmbiz.qpic.cn/keep.gif"><img src="data:image/png;base64,xx"><img src="https://a.com/1.png"><img SRC="https://b.com/2.jpg">')
  assert.deepEqual(urls, ['https://a.com/1.png', 'https://b.com/2.jpg'])
})

test('rewriteContentImages 把正文里的图换成公众号地址，失败的保持原样', async () => {
  const calls = []
  const fetchImpl = async url => {
    calls.push(String(url))
    if (String(url).includes('bad.com')) return new Response('nope', { status: 404 })
    return new Response(placeholderPng(4, 4), { headers: { 'content-type': 'image/png' } })
  }
  const html = '<p><img src="https://good.com/a.png"></p><img src="https://bad.com/b.png">'
  const { content, warnings } = await rewriteContentImages(html, {
    token: 'tok',
    fetchImpl: url => {
      if (String(url).startsWith('https://good.com') || String(url).startsWith('https://bad.com')) return fetchImpl(url)
      // 微信 uploadimg
      calls.push(String(url))
      return Response.json({ url: 'https://mmbiz.qpic.cn/uploaded.png' })
    },
  })
  assert.match(content, /https:\/\/mmbiz\.qpic\.cn\/uploaded\.png/)
  assert.match(content, /https:\/\/bad\.com\/b\.png/)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /b\.png|转存/)
})

test('placeholderPng 是合法的 PNG 头', async () => {
  const { inflateSync } = await import('node:zlib')
  const png = placeholderPng()
  assert.equal(png.readUInt32BE(0), 0x89504e47)
  assert.equal(png.slice(png.length - 8, png.length - 4).toString('ascii'), 'IEND')
  assert.equal(png.readUInt32BE(16), 900)
  assert.equal(png.readUInt32BE(20), 383)
  // IDAT 解出来应该是 383 行，每行 1 个过滤字节 + 900×3 个像素
  const idatLength = png.readUInt32BE(33)
  const raw = inflateSync(png.slice(41, 41 + idatLength))
  assert.equal(raw.length, 383 * (1 + 900 * 3))
  // 第一行的像素是 (37,42,38) 重复 900 次
  assert.equal(raw[1], 37); assert.equal(raw[2], 42); assert.equal(raw[3], 38)
  assert.equal(raw[2700], 38)
})

test('latestCover 优先用「设为当前封面」选中的 cover，没有再回退到最新一批', () => {
  const article = { coverRuns: [{ images: [] }, { images: [{ id: 'old' }], format: 'png' }, { images: [{ id: 'new' }], format: 'jpeg' }] }
  assert.deepEqual(latestCover(article), { id: 'new', format: 'jpeg' })
  assert.equal(latestCover({}), null)
  // 用户在封面历史里点过「设为当前封面」，即使它不是最新生成的也要优先
  const selected = { ...article, cover: { id: 'picked', format: 'png' } }
  assert.deepEqual(latestCover(selected), { id: 'picked', format: 'png' })
  assert.deepEqual(latestCover({ cover: { id: 'picked' } }), { id: 'picked', format: 'png' })
})

const TOKEN_CALLS = () => [['https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential', Response.json({ access_token: 'tok' })]]

test('verifyCredentials 换到 token 就算通过，账号信息失败不拦', async () => {
  const fetchImpl = async url => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
    if (target.includes('getaccountinfo')) return Response.json({ errcode: -1, errmsg: 'nope' })
    return Response.json({})
  }
  const result = await verifyCredentials('wxid', 'secret', fetchImpl)
  assert.deepEqual(result, { nickname: '', headImg: '' })
})

test('verifyCredentials 的错误走友好文案', async () => {
  const fetchImpl = async () => Response.json({ errcode: 40164, errmsg: 'invalid ip 203.0.113.7, not in whitelist' })
  await assert.rejects(verifyCredentials('wxid', 'secret', fetchImpl), /203\.0\.113\.7/)
})

test('pushWechatDraft 没凭证、没正文时报 400，凭证错时带白名单提示', async () => {
  await assert.rejects(pushWechatDraft({ article: {}, html: '<p>x</p>', settings: {}, fetchImpl: async () => assert.fail() }), /公众号凭证/)
  await assert.rejects(pushWechatDraft({ article: {}, html: '  ', settings: { mp: { appId: 'a', appSecret: 'b' } }, fetchImpl: async () => assert.fail() }), /正文/)
  const fetchImpl = async () => Response.json({ errcode: 40164, errmsg: 'invalid ip 1.2.3.4, not in whitelist' })
  await assert.rejects(pushWechatDraft({ article: {}, html: '<p>x</p>', settings: { mp: { appId: 'a', appSecret: 'b' } }, fetchImpl }), /1\.2\.3\.4/)
})

test('pushWechatDraft 用真封面和转存后的正文推草稿', async () => {
  const seen = []
  const fetchImpl = async (url, init) => {
    const target = String(url)
    seen.push(target)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
    if (target.includes('add_material')) {
      // add_material 必须带 type=image
      assert.ok(target.includes('type=image'), `add_material 缺少 type=image：${target}`)
      return Response.json({ media_id: 'THUMB' })
    }
    if (target.includes('uploadimg')) return Response.json({ url: 'https://mmbiz.qpic.cn/up.png' })
    if (target.includes('draft/add')) {
      const payload = JSON.parse(init.body)
      assert.equal(payload.articles[0].title.length, 32) // draft/add 的 title 上限 32 字
      return Response.json({ media_id: 'DRAFT' })
    }
    if (target.startsWith('https://good.com')) return new Response(placeholderPng(4, 4), { headers: { 'content-type': 'image/png' } })
    throw new Error(`unexpected ${target}`)
  }
  const result = await pushWechatDraft({
    article: { title: '标题标题标题'.repeat(10), coverRuns: [{ images: [{ id: 'c1' }], format: 'png' }] },
    html: '<section>banner</section><p><img src="https://good.com/a.png"></p>',
    settings: { mp: { appId: 'a', appSecret: 'b', author: '作者' }, brand: { author: '品牌账号名' } },
    cover: { buffer: Buffer.from('cover-bytes'), format: 'png' },
    fetchImpl,
  })
  assert.equal(result.mediaId, 'DRAFT')
  assert.deepEqual(result.warnings, [])
  const draft = seen.find(u => u.includes('draft/add'))
  assert.ok(draft.includes('access_token=tok'))
  assert.ok(seen.some(u => u.includes('add_material')))
  assert.ok(seen.some(u => u.includes('uploadimg')))
})

test('rewriteContentImages：GIF 走永久素材，超 1MB 的图压成 JPEG，WebP/内网地址拒绝，&amp; 还原后下载', async () => {
  const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(10)])
  // 2000×1200 的随机噪点 PNG，远超 1MB
  const { PNG } = await import('pngjs')
  const noise = new PNG({ width: 2000, height: 1200 })
  for (let i = 0; i < noise.data.length; i++) noise.data[i] = (i * 2654435761) >>> 24
  const big = PNG.sync.write(noise)
  assert.ok(big.length > 1_000_000)
  const uploads = []
  const push = async (html, body) => rewriteContentImages(html, { token: 'tok', fetchImpl: async (url, init) => {
    const target = String(url)
    if (target.startsWith('https://api.weixin.qq.com')) {
      const file = init.body.get('media')
      uploads.push({ target, size: file.size, type: file.type })
      return Response.json({ url: `https://mmbiz.qpic.cn/${target.includes('add_material') ? 'm.gif' : 'u.jpg'}` })
    }
    if (target.includes('jump.com')) return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret.png' } })
    if (target.includes('amp.com')) assert.equal(target, 'https://amp.com/a.png?x=1&y=2')
    return new Response(body)
  } })
  const g = await push('<img src="https://gif.com/a.gif">', gif)
  assert.deepEqual(g.warnings, [])
  assert.match(uploads.at(-1).target, /add_material\?access_token=tok&type=image/)
  const b = await push('<img src="https://big.com/a.png">', big)
  assert.deepEqual(b.warnings, [])
  assert.match(uploads.at(-1).target, /uploadimg/)
  assert.equal(uploads.at(-1).type, 'image/jpeg')
  assert.ok(uploads.at(-1).size <= 1_000_000)
  const w = await push('<img src="https://webp.com/a.webp">', Buffer.from('RIFF0000WEBPVP8 '))
  assert.match(w.warnings[0], /WebP/)
  assert.match((await push('<img src="http://192.168.1.5/a.png">', placeholderPng(4, 4))).warnings[0], /内网/)
  assert.match((await push('<img src="https://jump.com/a.png">')).warnings[0], /内网/)
  const amp = await push('<img src="https://amp.com/a.png?x=1&amp;y=2">', placeholderPng(4, 4))
  assert.deepEqual(amp.warnings, [])
  assert.equal(amp.content, '<img src="https://mmbiz.qpic.cn/u.jpg">')
})

test('pushWechatDraft 封面没有时用占位图并提醒', async () => {
  const fetchImpl = async url => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
    if (target.includes('add_material')) return Response.json({ media_id: 'THUMB' })
    if (target.includes('draft/add')) return Response.json({ media_id: 'DRAFT' })
    throw new Error(`unexpected ${target}`)
  }
  const result = await pushWechatDraft({ article: { title: 't' }, html: '<p>x</p>', settings: { mp: { appId: 'a', appSecret: 'b' } }, fetchImpl })
  assert.deepEqual(result.warnings, ['这篇还没有生成封面，草稿里放了占位图；想用真封面，先生成封面再重新推送。'])
})

test('mp 凭证保存后 publicSettings 只报有没有', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wechat-mp-'))
  try {
    const next = await updateSettings(root, { mp: { name: '小钥 AI', appId: 'wx123', appSecret: 'a'.repeat(32) } })
    assert.deepEqual(next.mp, { name: '小钥 AI', author: '小钥', appId: 'wx123', appSecret: 'a'.repeat(32), headImg: '' })
    const pub = publicSettings(next)
    assert.equal(pub.mp.appId, 'wx123')
    assert.equal(pub.mp.appSecretSet, true)
    assert.equal(pub.mp.headImg, '')
    assert.ok(!('appSecret' in pub.mp))
    // 文件确实落盘且不在 publicSettings 里泄漏
    const saved = JSON.parse(await readFile(join(root, 'settings.json'), 'utf8'))
    assert.equal(saved.mp.appSecret, 'a'.repeat(32))
    // 缓存头像并验证更换 appId 时清空旧头像、非法协议不保存
    const withAvatar = await updateSettings(root, { mp: { headImg: 'https://cdn.example.com/avatar.png' } })
    assert.equal(withAvatar.mp.headImg, 'https://cdn.example.com/avatar.png')
    assert.equal(publicSettings(withAvatar).mp.headImg, 'https://cdn.example.com/avatar.png')
    const badAvatar = await updateSettings(root, { mp: { headImg: 'ftp://example.com/avatar.png' } })
    assert.equal(badAvatar.mp.headImg, '')
    await updateSettings(root, { mp: { headImg: 'https://cdn.example.com/avatar.png' } })
    // 不传 appSecret 时不改动；传非 32 位报 400；换了 appId 清空旧头像
    const untouched = await updateSettings(root, { mp: { appId: 'wx456' } })
    assert.equal(untouched.mp.appSecret, 'a'.repeat(32))
    assert.equal(untouched.mp.headImg, '')
    await assert.rejects(updateSettings(root, { mp: { appSecret: 'not-hex' } }), /AppSecret/)
    // 空字符串表示清除
    const cleared = await updateSettings(root, { mp: { appSecret: '' } })
    assert.equal(cleared.mp.appSecret, '')
    const again = await updateSettings(root, { mp: { appSecret: 'b'.repeat(32) } })
    assert.equal(again.mp.appSecret, 'b'.repeat(32))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('readSettings 对坏掉的 mp 字段有默认值', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wechat-mp-'))
  try {
    await writeFile(join(root, 'settings.json'), JSON.stringify({ mp: { name: 1, appId: null, appSecret: 3, headImg: 'ftp://bad.example/x.png' } }))
    const settings = await readSettings(root)
    assert.deepEqual(settings.mp, { name: '', author: '小钥', appId: '', appSecret: '', headImg: '' })
    assert.equal(publicSettings(settings).mp.appSecretSet, false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('草稿作者从旧品牌名迁移后可独立修改和清空', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wechat-mp-author-'))
  try {
    await writeFile(join(root, 'settings.json'), JSON.stringify({ brand: { author: '旧品牌账号名' }, mp: {} }))
    const legacy = await readSettings(root)
    assert.equal(legacy.mp.author, '旧品牌账号名')

    const renamed = await updateSettings(root, { brand: { author: '新品牌账号名' } })
    assert.equal(renamed.brand.author, '新品牌账号名')
    assert.equal(renamed.mp.author, '旧品牌账号名')

    const customized = await updateSettings(root, { mp: { author: '  独立草稿作者  ' } })
    assert.equal(customized.mp.author, '独立草稿作者')
    assert.equal(publicSettings(customized).mp.author, '独立草稿作者')

    await updateSettings(root, { mp: { author: '' } })
    const cleared = await readSettings(root)
    assert.equal(cleared.mp.author, '')
    assert.equal(cleared.brand.author, '新品牌账号名')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('pushWechatDraft 优先发送 article.summary 作为 digest，超长按 120 字截断', async () => {
  let sentPayload = null
  const fetchImpl = async (url, init) => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
    if (target.includes('add_material')) return Response.json({ media_id: 'THUMB' })
    if (target.includes('draft/add')) {
      sentPayload = JSON.parse(init.body)
      return Response.json({ media_id: 'DRAFT' })
    }
    throw new Error(`unexpected ${target}`)
  }
  const longSummary = `  ${'摘'.repeat(130)}  `
  await pushWechatDraft({
    article: { title: '测试标题', summary: longSummary, blocks: [{ text: '正文第一段' }] },
    html: '<p>正文第一段</p>',
    settings: { mp: { appId: 'a', appSecret: 'b' } },
    fetchImpl,
  })
  assert.equal(sentPayload.articles[0].digest, '摘'.repeat(120))
})

test('pushWechatDraft 无摘要时跳过标题/图片/代码块，取第一段正文纯文本作为 digest', async () => {
  const sentDigests = []
  const fetchImpl = async (url, init) => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
    if (target.includes('add_material')) return Response.json({ media_id: 'THUMB' })
    if (target.includes('draft/add')) {
      sentDigests.push(JSON.parse(init.body).articles[0].digest)
      return Response.json({ media_id: 'DRAFT' })
    }
    throw new Error(`unexpected ${target}`)
  }
  await pushWechatDraft({
    article: {
      title: '测试标题',
      summary: '   ',
      blocks: [
        { text: '## 小标题' },
        { text: '![配图](https://example.com/a.png)' },
        { text: '```js\nconsole.log(1)\n```' },
        { text: '这是**第一段**正文，里面有 `代码` 和   多余空格。' },
      ],
    },
    html: '<p>x</p>',
    settings: { mp: { appId: 'a', appSecret: 'b' } },
    fetchImpl,
  })
  await pushWechatDraft({
    article: {
      title: '只有非正文块',
      summary: '',
      blocks: [{ text: '## 仅标题' }, { text: '![图](https://example.com/b.png)' }],
    },
    html: '<p>x</p>',
    settings: { mp: { appId: 'a', appSecret: 'b' } },
    fetchImpl,
  })
  assert.deepEqual(sentDigests, ['这是第一段正文，里面有 代码 和 多余空格。', ''])
})

test('deriveDigest 按 120 UTF-16 码元截断时不拆分末尾 emoji 代理对', async () => {
  const { deriveDigest } = await import('../src/wechat-meta.js')
  const summary = '文'.repeat(119) + '🚀'
  const direct = deriveDigest({ summary })
  assert.equal(direct.text, '文'.repeat(119))
  assert.equal(direct.text.length, 119)

  const fromBlock = deriveDigest({ summary: '', blocks: [{ kind: 'para', text: '文'.repeat(119) + '🚀后续' }] })
  assert.equal(fromBlock.text, '文'.repeat(119))
  assert.equal(fromBlock.fallback, true)
})

test('pushWechatDraft 截断超长标题时不拆分末尾 emoji 代理对', async () => {
  let sentTitle = null
  const fetchImpl = async (url, init) => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
    if (target.includes('add_material')) return Response.json({ media_id: 'THUMB' })
    if (target.includes('draft/add')) {
      sentTitle = JSON.parse(init.body).articles[0].title
      return Response.json({ media_id: 'DRAFT' })
    }
    throw new Error(`unexpected ${target}`)
  }
  await pushWechatDraft({
    article: { title: '文'.repeat(31) + '🚀', blocks: [{ text: '正文' }] },
    html: '<p>正文</p>',
    settings: { mp: { appId: 'a', appSecret: 'b' } },
    fetchImpl,
  })
  assert.equal(sentTitle, '文'.repeat(31))
})

test('pushWechatDraft 按 8 字口径截断作者，半角字符和 emoji 不越界', async () => {
  const sentAuthors = []
  const fetchImpl = async (url, init) => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
    if (target.includes('add_material')) return Response.json({ media_id: 'THUMB' })
    if (target.includes('draft/add')) {
      sentAuthors.push(JSON.parse(init.body).articles[0].author)
      return Response.json({ media_id: 'DRAFT' })
    }
    throw new Error(`unexpected ${target}`)
  }
  const authors = [
    '小钥',
    '一二三四五六七八九',
    'abcdefghijklmnopq',
    `${'文'.repeat(6)}🚀`,
    `${'文'.repeat(7)}🚀`,
  ]
  for (const author of authors) {
    await pushWechatDraft({
      article: { title: '测试标题' },
      html: '<p>正文</p>',
      settings: { mp: { appId: 'a', appSecret: 'b', author }, brand: { author: '不应使用的品牌名' } },
      fetchImpl,
    })
  }
  assert.deepEqual(sentAuthors, [
    '小钥',
    '一二三四五六七八',
    'abcdefghijklmnop',
    `${'文'.repeat(6)}🚀`,
    '文'.repeat(7),
  ])
})

test('computeWechatCrop1x1 按焦点精确算出 1:1 归一化坐标，pushWechatDraft 推草稿自动携带 pic_crop_1_1', async () => {
  assert.equal(normalizeCoverSquareFocus(-0.5), 0)
  assert.equal(normalizeCoverSquareFocus(1.5), 1)
  assert.equal(normalizeCoverSquareFocus('bad'), 0.5)
  assert.equal(coverSquareObjectPosition(0), '0% 0%')
  assert.equal(coverSquareObjectPosition(0.5), '50% 50%')
  assert.equal(coverSquareObjectPosition(1), '100% 100%')
  assert.equal(coverSquareFocusLabel(0), '靠左')
  assert.equal(coverSquareFocusLabel(0.5), '居中')
  assert.equal(coverSquareFocusLabel(1), '靠右')
  assert.equal(coverSquareFocusLabel(0.72), '72%')

  // 2000×1000 横图：span = 0.5
  assert.equal(computeWechatCrop1x1(2000, 1000, 0), '0_0_0.5_1')
  assert.equal(computeWechatCrop1x1(2000, 1000, 0.5), '0.25_0_0.75_1')
  assert.equal(computeWechatCrop1x1(2000, 1000, 1), '0.5_0_1_1')
  // 竖图与方图
  assert.equal(computeWechatCrop1x1(1000, 2000, 0), '0_0_1_0.5')
  assert.equal(computeWechatCrop1x1(1000, 2000, 1), '0_0.5_1_1')
  assert.equal(computeWechatCrop1x1(1000, 1000, 0.3), '0_0_1_1')
  assert.equal(computeWechatCrop1x1(0, 1000, 0.5), null)

  // 用真实 900×383 PNG 封面推草稿，核对 pic_crop_1_1 落入 draft/add 请求体
  const realCoverPng = placeholderPng() // 900x383
  const sentCrops = []
  const fetchImpl = async (url, init) => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
    if (target.includes('add_material')) return Response.json({ media_id: 'THUMB' })
    if (target.includes('draft/add')) {
      sentCrops.push(JSON.parse(init.body).articles[0].pic_crop_1_1)
      return Response.json({ media_id: 'DRAFT' })
    }
    throw new Error(`unexpected ${target}`)
  }
  for (const focus of [0, 0.5, 1]) {
    await pushWechatDraft({
      article: { title: '测试标题', coverSquareFocus: focus },
      html: '<p>正文</p>',
      settings: { mp: { appId: 'a', appSecret: 'b' } },
      cover: { buffer: realCoverPng, format: 'png' },
      fetchImpl,
    })
  }
  assert.equal(sentCrops[0], computeWechatCrop1x1(900, 383, 0))
  assert.equal(sentCrops[1], computeWechatCrop1x1(900, 383, 0.5))
  assert.equal(sentCrops[2], computeWechatCrop1x1(900, 383, 1))
  // 每个坐标框在 900×383 下的像素宽高都严格保持 1:1（383×383）
  for (const crop of sentCrops) {
    const [x1, y1, x2, y2] = crop.split('_').map(Number)
    assert.ok(Math.abs((x2 - x1) * 900 - (y2 - y1) * 383) < 0.01, `比例应严格 1:1：${crop}`)
  }
})

test('xhsNewspicContent 组装小绿书正文与微信原生可点击 wx_topic_link 话题标签，空内容回退标题', () => {
  let seq = 0
  const fixedId = () => `mxtest00-00000${++seq}`
  assert.equal(
    xhsNewspicContent({
      title: '不该重复进正文的标题',
      body: '  第一段核心观点。\n第二段补充细节。  ',
      tags: ['AI写作', '#公众号运营', '  ', 'AI写作', 'R&D工具'],
      createTopicId: fixedId,
    }),
    [
      '第一段核心观点。\n第二段补充细节。',
      [
        '<a class="wx_topic_link" topic-id="mxtest00-000001" style="color: #576B95 !important;" data-topic="1" data-recommend="">#AI写作</a>',
        '<a class="wx_topic_link" topic-id="mxtest00-000002" style="color: #576B95 !important;" data-topic="1" data-recommend="">#公众号运营</a>',
        '<a class="wx_topic_link" topic-id="mxtest00-000003" style="color: #576B95 !important;" data-topic="1" data-recommend="">#R&amp;D工具</a>',
      ].join(' '),
    ].join('\n\n'),
  )
  assert.equal(
    xhsNewspicContent({ body: '只有正文没有标签', tags: [] }),
    '只有正文没有标签',
  )
  const autoTag = xhsNewspicContent({ body: '   ', tags: ['AI工具', '效率'], fallbackTitle: '兜底标题' })
  assert.match(
    autoTag,
    /^<a class="wx_topic_link" topic-id="[a-z0-9]+-[a-z0-9]{6}" style="color: #576B95 !important;" data-topic="1" data-recommend="">#AI工具<\/a> <a class="wx_topic_link" topic-id="[a-z0-9]+-[a-z0-9]{6}" style="color: #576B95 !important;" data-topic="1" data-recommend="">#效率<\/a>$/,
  )
  assert.equal(
    xhsNewspicContent({ body: '   ', tags: [], fallbackTitle: '  兜底标题  ' }),
    '兜底标题',
  )
})

test('recordXhsNewspicPush 按 runId 记录小绿书回执，且编辑保存与切换版本后不丢失', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ws-newspic-meta-'))
  try {
    const store = new Store(dir)
    const articleId = 'art_newspic_1'
    await store.update(state => {
      state.articles.push({
        id: articleId,
        title: '母稿标题',
        summary: '',
        blocks: [
          { id: 'b1', kind: 'para', text: '这是一段充足的母稿测试正文，用来校验小红书多套版本回执持久化与指定版本编辑。' },
        ],
        history: [],
        chat: [],
      })
      state.currentId = articleId
    })

    const makeDeck = (title, bodyText) => ({
      deckStyle: 'editorial',
      title,
      body: bodyText,
      tags: ['AI写作', '公众号', '小绿书'],
      cards: [
        { kind: 'cover', heading: '封面主标题', lines: ['副标题说明'] },
        { kind: 'list', heading: '要点一', lines: ['第一条 | 说明文字', '第二条 | 说明文字'] },
        { kind: 'steps', heading: '三步落地', lines: ['第一步 | 准备素材', '第二步 | 一键光栅化', '第三步 | 直推草稿箱'] },
        { kind: 'quote', heading: '核心金句', lines: ['一套卡片资产，双份公域流量。'] },
        { kind: 'end', heading: '收藏备用', lines: ['下篇写完直接推'] },
      ],
    })

    const run1 = await applyXhsDerivative(store, {
      id: articleId,
      payload: makeDeck('第一套标题', '这是第一套小红书正文，字数超过一百字下限。'.repeat(6)),
    })
    const run2 = await applyXhsDerivative(store, {
      id: articleId,
      payload: makeDeck('第二套标题', '这是第二套小红书正文，字数超过一百字下限。'.repeat(6)),
    })
    assert.notEqual(run1.id, run2.id)

    // 先给非当前活动版本 run1 记录推送回执
    await recordXhsNewspicPush(store, {
      id: articleId,
      runId: run1.id,
      mediaId: 'MEDIA_RUN_1',
      appId: 'wx_app_1',
      pushedAt: '2026-12-13T10:00:00.000Z',
    })
    // 再给当前活动版本 run2 记录不同的推送回执
    await recordXhsNewspicPush(store, {
      id: articleId,
      runId: run2.id,
      mediaId: 'MEDIA_RUN_2',
      appId: 'wx_app_1',
      pushedAt: '2026-12-13T10:05:00.000Z',
    })

    // 按指定 runId 更新非当前版本 run1 的文案，不应覆盖活动版本为 run1，且保留 run1 的 wechatNewspic
    await updateDerivative(store, {
      id: articleId,
      platform: 'xhs',
      runId: run1.id,
      payload: makeDeck('第一套改后标题', '这是第一套修改后的小红书正文，字数同样充足。'.repeat(6)),
    })

    // 更新当前活动版本 run2 的文案，也应保留 run2 的 wechatNewspic
    await updateDerivative(store, {
      id: articleId,
      platform: 'xhs',
      runId: run2.id,
      payload: makeDeck('第二套改后标题', '这是第二套修改后的小红书正文，字数同样充足。'.repeat(6)),
    })

    const afterEdit = (await store.read()).articles[0]
    const runs = xhsRunsView(afterEdit)
    const r1 = runs.find(r => r.id === run1.id)
    const r2 = runs.find(r => r.id === run2.id)
    assert.equal(r1.payload.title, '第一套改后标题')
    assert.deepEqual(r1.wechatNewspic, {
      mediaId: 'MEDIA_RUN_1',
      appId: 'wx_app_1',
      pushedAt: '2026-12-13T10:00:00.000Z',
    })
    assert.equal(r2.active, true)
    assert.equal(r2.payload.title, '第二套改后标题')
    assert.deepEqual(r2.wechatNewspic, {
      mediaId: 'MEDIA_RUN_2',
      appId: 'wx_app_1',
      pushedAt: '2026-12-13T10:05:00.000Z',
    })
    const activeView = derivativesView(afterEdit).find(d => d.platform === 'xhs')
    assert.deepEqual(activeView.wechatNewspic, r2.wechatNewspic)

    // 切换活动版本回 run1 后，活动版本回执同步变成 MEDIA_RUN_1
    await selectXhsRun(store, { id: articleId, runId: run1.id })
    const afterSwitch = (await store.read()).articles[0]
    const switchedActive = derivativesView(afterSwitch).find(d => d.platform === 'xhs')
    assert.equal(switchedActive.id, run1.id)
    assert.equal(switchedActive.wechatNewspic.mediaId, 'MEDIA_RUN_1')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('pushWechatNewspicDraft 参数校验：缺凭证、空卡片、超 20 张卡片均报 400', async () => {
  const card = { buffer: placeholderPng(108, 144), label: '卡片 01' }
  await assert.rejects(
    () => pushWechatNewspicDraft({ title: '标题', content: '正文', images: [card], settings: { mp: {} } }),
    err => err.status === 400 && /AppID/.test(err.message),
  )
  await assert.rejects(
    () => pushWechatNewspicDraft({ title: '标题', content: '正文', images: [], settings: { mp: { appId: 'a', appSecret: 'b' } } }),
    err => err.status === 400 && /贴图至少需要 1 张/.test(err.message),
  )
  const tooMany = Array.from({ length: 21 }, (_, i) => ({ buffer: placeholderPng(40, 40), label: `卡 ${i + 1}` }))
  await assert.rejects(
    () => pushWechatNewspicDraft({ title: '标题', content: '正文', images: tooMany, settings: { mp: { appId: 'a', appSecret: 'b' } } }),
    err => err.status === 400 && /公众号贴图最多支持 20 张/.test(err.message),
  )
})

test('pushWechatNewspicDraft 上传永久图片素材、组装 newspic 请求体并支持超限自动压图', async () => {
  const { encodeImage } = await import('../dist/image-ops.mjs')
  // 造一张超过 12KB 的伪随机像素 PNG，验证超 maxMaterialBytes 时自动压成 JPEG
  const noisy = Buffer.alloc(96 * 96 * 4)
  let seed = 1234567
  for (let i = 0; i < noisy.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0
    noisy[i] = seed & 0xff
    noisy[i + 1] = (seed >>> 8) & 0xff
    noisy[i + 2] = (seed >>> 16) & 0xff
    noisy[i + 3] = 255
  }
  const bigPng = encodeImage({ width: 96, height: 96, data: noisy }, 'png')
  assert.ok(bigPng.length > 12000)
  const smallPng = placeholderPng(80, 100, [90, 40, 30])
  const gif = Buffer.from('47494638396101000100800000ffffff00000021f90401000000002c00000000010001000002024401003b', 'hex')

  const uploadedFiles = []
  let draftPayload = null
  const events = []

  const fetchImpl = async (url, init) => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok_np' })
    if (target.includes('/cgi-bin/material/add_material')) {
      assert.match(target, /type=image/)
      const media = init.body.get('media')
      uploadedFiles.push({ name: media.name, type: media.type, size: media.size })
      return Response.json({ media_id: `PERM_${uploadedFiles.length}`, url: `https://mmbiz.qpic.cn/${uploadedFiles.length}` })
    }
    if (target.includes('/cgi-bin/draft/add')) {
      draftPayload = JSON.parse(init.body)
      return Response.json({ media_id: 'NEWSPIC_DRAFT_1' })
    }
    throw new Error(`unexpected ${target}`)
  }

  const res = await pushWechatNewspicDraft({
    article: { title: '母稿标题' },
    title: '小绿书 20 字内标题',
    content: '小绿书正文段落\n\n#AI写作 #公众号',
    images: [
      { buffer: bigPng, label: '01 · 封面' },
      { buffer: smallPng, label: '02 · 清单' },
      { buffer: gif, label: '03 · 动图' },
    ],
    settings: { mp: { appId: 'wx1', appSecret: 'sec1', author: '小钥' } },
    maxMaterialBytes: 12000,
    imageConcurrency: 1,
    fetchImpl,
    onProgress: ev => events.push(ev),
  })
  assert.equal(res.mediaId, 'NEWSPIC_DRAFT_1')
  assert.equal(res.updated, false)
  assert.equal(uploadedFiles.length, 3)
  assert.equal(uploadedFiles[0].type, 'image/jpeg')
  assert.ok(uploadedFiles[0].size <= 12000)
  assert.equal(uploadedFiles[1].type, 'image/png')
  assert.equal(uploadedFiles[2].type, 'image/gif')
  assert.deepEqual(draftPayload, {
    articles: [
      {
        article_type: 'newspic',
        title: '小绿书 20 字内标题',
        author: '小钥',
        content: '小绿书正文段落\n\n#AI写作 #公众号',
        need_open_comment: 1,
        only_fans_can_comment: 0,
        image_info: {
          image_list: [
            { image_media_id: 'PERM_1' },
            { image_media_id: 'PERM_2' },
            { image_media_id: 'PERM_3' },
          ],
        },
      },
    ],
  })
  const stages = events.filter(e => e.type === 'stage').map(e => e.stage)
  assert.deepEqual(stages, ['auth', 'images', 'draft'])
  assert.equal(events.at(-1)?.type, 'done')
})

test('pushWechatNewspicDraft 命中 SHA-256 永久素材缓存、支持原地 draft/update 与后台删草稿降级及 40007 素材失效自愈', async () => {
  const cardA = placeholderPng(60, 80, [10, 20, 30])
  const cardB = placeholderPng(60, 80, [40, 50, 60])
  const cardBEdited = placeholderPng(60, 80, [70, 80, 90])

  const cacheMap = new Map()
  const uploadedMaterialCache = {
    get: key => cacheMap.get(key) ?? null,
    set: (key, val) => { cacheMap.set(key, val) },
    delete: key => { cacheMap.delete(key) },
  }

  let uploadCount = 0
  let updateCalls = 0
  let addCalls = 0
  let mode = 'normal'

  const fetchImpl = async (url, init) => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
    if (target.includes('/cgi-bin/material/add_material')) {
      uploadCount += 1
      return Response.json({ media_id: `MAT_${uploadCount}`, url: `https://mmbiz.qpic.cn/m${uploadCount}.png` })
    }
    if (target.includes('/cgi-bin/draft/update')) {
      updateCalls += 1
      const body = JSON.parse(init.body)
      if (mode === 'draft-deleted') {
        return Response.json({ errcode: 40007, errmsg: 'invalid media_id' })
      }
      if (mode === 'material-deleted' && body.articles.image_info.image_list.some(x => x.image_media_id === 'MAT_1')) {
        return Response.json({ errcode: 40007, errmsg: 'invalid media_id' })
      }
      return Response.json({ errcode: 0, errmsg: 'ok' })
    }
    if (target.includes('/cgi-bin/draft/add')) {
      addCalls += 1
      const body = JSON.parse(init.body)
      if (mode === 'material-deleted' && body.articles[0].image_info.image_list.some(x => x.image_media_id === 'MAT_1')) {
        return Response.json({ errcode: 40007, errmsg: 'invalid media_id' })
      }
      return Response.json({ media_id: `DRAFT_NEW_${addCalls}` })
    }
    throw new Error(`unexpected ${target}`)
  }

  // 1) 首次推送：上传 2 张永久素材并新建草稿
  const first = await pushWechatNewspicDraft({
    title: '首推',
    content: '正文',
    images: [{ buffer: cardA }, { buffer: cardB }],
    settings: { mp: { appId: 'wx', appSecret: 'sec' } },
    uploadedMaterialCache,
    fetchImpl,
  })
  assert.equal(first.mediaId, 'DRAFT_NEW_1')
  assert.equal(first.updated, false)
  assert.equal(uploadCount, 2)
  assert.equal(cacheMap.size, 2)

  // 2) 修改第 2 张卡后重推：第 1 张命中 SHA-256 缓存不重传，仅上传第 2 张，并走 draft/update 原地更新
  const second = await pushWechatNewspicDraft({
    title: '改第2张',
    content: '正文2',
    images: [{ buffer: cardA }, { buffer: cardBEdited }],
    settings: { mp: { appId: 'wx', appSecret: 'sec' } },
    uploadedMaterialCache,
    existingMediaId: first.mediaId,
    fetchImpl,
  })
  assert.equal(second.mediaId, 'DRAFT_NEW_1')
  assert.equal(second.updated, true)
  assert.equal(uploadCount, 3)
  assert.equal(updateCalls, 1)
  assert.equal(addCalls, 1)

  // 3) 用户在公众号后台删掉了原草稿（draft/update 返回 40007），但图片永久素材仍在：不重传图片，直接降级 draft/add
  mode = 'draft-deleted'
  const third = await pushWechatNewspicDraft({
    title: '草稿被删后重推',
    content: '正文3',
    images: [{ buffer: cardA }, { buffer: cardBEdited }],
    settings: { mp: { appId: 'wx', appSecret: 'sec' } },
    uploadedMaterialCache,
    existingMediaId: first.mediaId,
    fetchImpl,
  })
  assert.equal(third.mediaId, 'DRAFT_NEW_2')
  assert.equal(third.updated, false)
  assert.equal(uploadCount, 3) // 0 次重传！

  // 4) 用户在公众号后台素材库删掉了 MAT_1（图片永久素材失效）：自动淘汰缓存、重传素材并恢复原地更新
  mode = 'material-deleted'
  const fourth = await pushWechatNewspicDraft({
    title: '素材被删后自愈',
    content: '正文4',
    images: [{ buffer: cardA }, { buffer: cardBEdited }],
    settings: { mp: { appId: 'wx', appSecret: 'sec' } },
    uploadedMaterialCache,
    existingMediaId: third.mediaId,
    fetchImpl,
  })
  assert.equal(fourth.mediaId, third.mediaId)
  assert.equal(fourth.updated, true)
  assert.equal(uploadCount, 5) // 重新上传了 2 张新永久素材
})

test('pushWechatNewspicDraft 单张卡片上传失败时中止入匣，且保留同批已成功卡片的永久素材缓存', async () => {
  const card1 = placeholderPng(50, 50, [1, 2, 3])
  const card2 = placeholderPng(50, 50, [4, 5, 6])
  const cacheMap = new Map()
  const uploadedMaterialCache = {
    get: key => cacheMap.get(key) ?? null,
    set: (key, val) => { cacheMap.set(key, val) },
    delete: key => { cacheMap.delete(key) },
  }
  let uploads = 0
  let draftCalled = false

  const fetchImpl = async url => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
    if (target.includes('/cgi-bin/material/add_material')) {
      uploads += 1
      if (uploads === 2) return Response.json({ errcode: 45009, errmsg: 'reach max api daily quota limit' })
      return Response.json({ media_id: `OK_${uploads}`, url: 'https://mmbiz.qpic.cn/ok.png' })
    }
    if (target.includes('/cgi-bin/draft/')) {
      draftCalled = true
      return Response.json({ media_id: 'NEVER' })
    }
    throw new Error(`unexpected ${target}`)
  }

  await assert.rejects(
    () => pushWechatNewspicDraft({
      title: '测试部分失败',
      content: '正文',
      images: [{ buffer: card1 }, { buffer: card2 }],
      settings: { mp: { appId: 'wx', appSecret: 'sec' } },
      imageConcurrency: 1,
      imageRetries: 0,
      uploadedMaterialCache,
      fetchImpl,
    }),
    /第 2 张卡片上传失败/,
  )
  assert.equal(draftCalled, false)
  assert.equal(cacheMap.size, 1)
})

test('computeNewspicCardKey 生成标准 SHA-256 跨端稳定指纹，仅对单卡渲染入参敏感', () => {
  const baseCard = { kind: 'list', heading: '要点', lines: ['第一条', '第二条'], html: '<section>A</section>' }
  const reorderedCard = { html: '<section>A</section>', lines: ['第一条', '第二条'], heading: '要点', kind: 'list' }
  const k1 = computeNewspicCardKey({
    card: baseCard,
    index: 1,
    total: 5,
    palette: { bg: '#fff', accent: '#111' },
    author: '小钥',
    deckStyle: 'editorial',
    tweaks: { theme: 'ink', decor: 'auto' },
  })
  const k2 = computeNewspicCardKey({
    card: reorderedCard,
    index: 1,
    total: 5,
    palette: { accent: '#111', bg: '#fff' },
    author: '小钥',
    deckStyle: 'editorial',
    tweaks: { decor: 'auto', theme: 'ink' },
  })
  assert.equal(k1, k2)
  assert.match(k1, /^card:sha256:[0-9a-f]{64}$/)

  // 验证纯 JS SHA-256 与 node:crypto 严格一致
  const expectedPayload = '{"artDirection":null,"author":"小钥","card":{"heading":"要点","html":"<section>A</section>","kind":"list","lines":["第一条","第二条"]},"customCss":"","deckStyle":"editorial","designPrompt":"","index":1,"palette":{"accent":"#111","bg":"#fff"},"total":5,"tweaks":{"decor":"auto","theme":"ink"},"v":1}'
  assert.equal(k1, `card:sha256:${createHash('sha256').update(expectedPayload).digest('hex')}`)

  // 改动该卡内容或页序或样式，指纹应变化
  const kEdited = computeNewspicCardKey({
    card: { ...baseCard, heading: '要点已改' },
    index: 1,
    total: 5,
    palette: { bg: '#fff', accent: '#111' },
    author: '小钥',
    deckStyle: 'editorial',
    tweaks: { theme: 'ink', decor: 'auto' },
  })
  assert.notEqual(kEdited, k1)
})

test('pushWechatNewspicDraft 支持纯文案原地更新、单张增量更新、非 40007 绝不新建重复草稿与复用素材失效信号', async () => {
  const card2New = placeholderPng(60, 80, [120, 40, 200])
  let uploads = 0
  let updates = 0
  let adds = 0
  let mode = 'ok'
  let lastUpdateBody = null

  const fetchImpl = async (url, init) => {
    const target = String(url)
    if (target.includes('/cgi-bin/token')) return Response.json({ access_token: 'tok' })
    if (target.includes('/cgi-bin/material/add_material')) {
      uploads += 1
      return Response.json({ media_id: `NEW_MAT_${uploads}`, url: `https://mmbiz.qpic.cn/n${uploads}.png` })
    }
    if (target.includes('/cgi-bin/draft/update')) {
      updates += 1
      lastUpdateBody = JSON.parse(init.body)
      if (mode === 'content-error') {
        return Response.json({ errcode: 45166, errmsg: 'invalid content' })
      }
      if (mode === 'reused-expired' || mode === 'draft-deleted') {
        return Response.json({ errcode: 40007, errmsg: 'invalid media_id' })
      }
      return Response.json({ errcode: 0, errmsg: 'ok' })
    }
    if (target.includes('/cgi-bin/draft/add')) {
      adds += 1
      if (mode === 'reused-expired') {
        return Response.json({ errcode: 40007, errmsg: 'invalid media_id' })
      }
      return Response.json({ media_id: `FALLBACK_DRAFT_${adds}` })
    }
    throw new Error(`unexpected ${target}`)
  }

  // 1) 纯文案更新：全部卡片复用已有永久 media_id -> 0 上传、跳过 images 阶段、直接 draft/update
  const stages1 = []
  const textRes = await pushWechatNewspicDraft({
    title: '只改了标题',
    content: '只改了正文文案',
    images: [
      { reused: true, mediaId: 'OLD_M1', cardKey: 'card:sha256:aaa', label: '01 · 封面', format: 'png', finalBytes: 120_000 },
      { reused: true, mediaId: 'OLD_M2', cardKey: 'card:sha256:bbb', label: '02 · 清单', format: 'png', finalBytes: 130_000 },
    ],
    settings: { mp: { appId: 'wx', appSecret: 'sec' } },
    existingMediaId: 'DRAFT_EXIST_1',
    fetchImpl,
    onProgress: ev => { if (ev.type === 'stage') stages1.push(ev.stage) },
  })
  assert.equal(textRes.updated, true)
  assert.equal(textRes.textOnly, true)
  assert.equal(textRes.mediaId, 'DRAFT_EXIST_1')
  assert.equal(textRes.reusedCount, 2)
  assert.equal(uploads, 0)
  assert.equal(updates, 1)
  assert.equal(adds, 0)
  assert.deepEqual(stages1, ['auth', 'draft'])
  assert.deepEqual(lastUpdateBody.articles.image_info.image_list, [
    { image_media_id: 'OLD_M1' },
    { image_media_id: 'OLD_M2' },
  ])
  assert.equal(textRes.cardReceipts.length, 2)

  // 2) 只改第 2 张图：第 1 张直接复用，只上传第 2 张
  const partialRes = await pushWechatNewspicDraft({
    title: '改了第2张图',
    content: '正文',
    images: [
      { reused: true, mediaId: 'OLD_M1', cardKey: 'card:sha256:aaa', label: '01 · 封面' },
      { buffer: card2New, cardKey: 'card:sha256:bbb2', label: '02 · 清单' },
    ],
    settings: { mp: { appId: 'wx', appSecret: 'sec' } },
    existingMediaId: 'DRAFT_EXIST_1',
    fetchImpl,
  })
  assert.equal(partialRes.updated, true)
  assert.equal(partialRes.textOnly, false)
  assert.equal(partialRes.reusedCount, 1)
  assert.equal(uploads, 1)
  assert.equal(adds, 0)
  assert.deepEqual(lastUpdateBody.articles.image_info.image_list, [
    { image_media_id: 'OLD_M1' },
    { image_media_id: 'NEW_MAT_1' },
  ])
  assert.deepEqual(partialRes.cardReceipts.map(c => [c.cardKey, c.mediaId]), [
    ['card:sha256:aaa', 'OLD_M1'],
    ['card:sha256:bbb2', 'NEW_MAT_1'],
  ])

  // 3) 非 40007 错误（如 45166 正文不合规）：直接抛出真实错误，绝不降级调 draft/add 制造重复草稿
  mode = 'content-error'
  await assert.rejects(
    () => pushWechatNewspicDraft({
      title: '报错测试',
      content: '异常正文',
      images: [{ reused: true, mediaId: 'OLD_M1', cardKey: 'card:sha256:aaa' }],
      settings: { mp: { appId: 'wx', appSecret: 'sec' } },
      existingMediaId: 'DRAFT_EXIST_1',
      imageRetries: 0,
      fetchImpl,
    }),
    err => err.errcode === 45166,
  )
  assert.equal(adds, 0)

  // 4) 复用素材在微信素材库已失效（update 与 add 均报 40007）：抛出 NEWSPIC_REUSED_MEDIA_EXPIRED 信号，便于前端自动全量补传
  mode = 'reused-expired'
  await assert.rejects(
    () => pushWechatNewspicDraft({
      title: '素材失效',
      content: '正文',
      images: [{ reused: true, mediaId: 'OLD_M1', cardKey: 'card:sha256:aaa' }],
      settings: { mp: { appId: 'wx', appSecret: 'sec' } },
      existingMediaId: 'DRAFT_EXIST_1',
      imageRetries: 0,
      fetchImpl,
    }),
    err => err.code === 'NEWSPIC_REUSED_MEDIA_EXPIRED' && err.errcode === 40007,
  )

  // 5) 原草稿在后台被删，但复用素材有效：0 重传降级新建，并附带清晰提醒 warning
  mode = 'draft-deleted'
  const recreated = await pushWechatNewspicDraft({
    title: '原草稿已删',
    content: '正文',
    images: [{ reused: true, mediaId: 'OLD_M1', cardKey: 'card:sha256:aaa' }],
    settings: { mp: { appId: 'wx', appSecret: 'sec' } },
    existingMediaId: 'DRAFT_EXIST_1',
    imageRetries: 0,
    fetchImpl,
  })
  assert.equal(recreated.updated, false)
  assert.equal(recreated.mediaId, 'FALLBACK_DRAFT_2')
  assert.equal(uploads, 1)
  assert.ok(recreated.warnings.some(w => /原贴图草稿已在公众号后台删除或发布/.test(w)))
})

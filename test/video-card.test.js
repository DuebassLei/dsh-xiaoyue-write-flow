import test from 'node:test'
import assert from 'node:assert/strict'
import {
  formatTimecode,
  formatVideoCardMarkdown,
  isVideoCardText,
  parseVideoCardBlock,
  renderVideoCardHtml,
  VIDEO_CARD_STYLES,
  VIDEO_CARD_STYLE_IDS,
} from '../src/video-card.js'
import { plainMd, renderFragment, renderPage, STYLES, THEMES } from '../vendor/layout/layout.js'
import { toPortableMarkdown } from '../src/derive-markdown.js'

test('video-card 解析、序列化与时间码格式化', () => {
  const md = formatVideoCardMarkdown({
    style: 'cinema',
    index: 'CASE 02',
    title: '《热气球》',
    model: 'SEEDANCE 2.5 · 1080P',
    duration: '00:29',
    spec: 'REC.709',
    note: '清晨六点升空实拍',
    poster: 'https://example.com/balloon.jpg',
  })
  assert.equal(isVideoCardText(md), true)
  const parsed = parseVideoCardBlock(md)
  assert.deepEqual(parsed, {
    style: 'cinema',
    index: 'CASE 02',
    title: '《热气球》',
    model: 'SEEDANCE 2.5 · 1080P',
    duration: '00:29',
    spec: 'REC.709',
    note: '清晨六点升空实拍',
    poster: 'https://example.com/balloon.jpg',
  })
  assert.equal(formatTimecode('00:29'), 'TC 00:00:29')
  assert.equal(formatTimecode('1:05'), 'TC 00:01:05')
  assert.equal(formatTimecode('01:02:03'), 'TC 01:02:03')
})

test('video-card 拒绝非 HTTP(S) 或带凭证的 poster 并转义 HTML', () => {
  const parsed = parseVideoCardBlock([
    '```video cinema',
    'title: <script>alert(1)</script>',
    'poster: javascript:alert(1)',
    '```',
  ].join('\n'))
  assert.equal(parsed.poster, '')
  const html = renderVideoCardHtml(parsed)
  assert.doesNotMatch(html, /<script/i)
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
})

test('video-card 全部 10 套风格在 15 套排版皮肤下输出公众号合规 HTML 且含 data-video-slot', () => {
  for (const style of VIDEO_CARD_STYLE_IDS) {
    const md = `# 标题\n\n${formatVideoCardMarkdown({
      style,
      index: 'CASE 02',
      title: '《热气球》',
      model: 'SEEDANCE 2.5 · 1080P',
      duration: '00:29',
      spec: 'REC.709',
      note: '实拍测试',
    })}\n`
    const page = renderPage(md, { style: 'std', theme: 'orange', outro: 'false' })
    assert.match(page.report, /视频占位 1/)
    for (const layoutStyle of Object.keys(STYLES)) {
      const { html } = renderFragment(md, { style: layoutStyle, theme: 'orange', outro: 'false' })
      assert.match(html, /data-video-slot="《热气球》"/, `${style}/${layoutStyle} 应包含 data-video-slot`)
      assert.doesNotMatch(html, /<script|<iframe|on\w+=/i, `${style}/${layoutStyle} 不应包含脚本或事件属性`)
      const slotMatch = /data-video-slot="[^"]*"([^>]*)>([\s\S]*?)<\/section>/.exec(html)
      assert.ok(slotMatch, `${style}/${layoutStyle} 应闭合 data-video-slot 容器`)
      assert.match(slotMatch[1], /font-size:0;line-height:0;/, `${style}/${layoutStyle} 视频槽应清零字体与行高，避免公众号插入视频后底部留白`)
      assert.doesNotMatch(slotMatch[1], /border(?:-bottom)?:/i, `${style}/${layoutStyle} 视频槽外层不应带边框，避免公众号预览页视频底部自带外边距把框线撑出空槽`)
      assert.doesNotMatch(slotMatch[2], /<svg/i, `${style}/${layoutStyle} 的视频槽内部不应放 SVG，避免公众号插入视频时劈裂占位`)
    }
  }
})

test('video-card 在朱雀纯文本中剔除并在通用 Markdown 导出中优雅降级', () => {
  const blockText = formatVideoCardMarkdown({
    style: 'editorial',
    index: 'CASE 02',
    title: '《热气球》',
    duration: '00:29',
    note: '日出航拍片段',
  })
  const plain = plainMd(`# 标题\n\n正文第一段。\n\n${blockText}\n\n正文第二段。`)
  assert.doesNotMatch(plain, /CASE 02|REC\.709|《热气球》/)
  assert.match(plain, /正文第一段/)

  const exported = toPortableMarkdown({
    title: '标题',
    blocks: [{ id: 'b1', text: blockText }],
  })
  assert.match(exported.markdown, /> 视频：CASE 02 《热气球》（00:29）/)
  assert.match(exported.markdown, /> 日出航拍片段/)
  assert.equal(exported.warnings.length, 1)
})

test('video-card 全部 11 套风格联动 15 套主题色、兼容缺省字段与暗夜模式，且动态硬件风含 SMIL 动效', () => {
  assert.deepEqual(VIDEO_CARD_STYLES.map(s => s.name), ['原色钛金属', '典藏白页', '悬浮视窗', '导演监视器', '田野磁带机', '放映暗盒', '月相银幕', '水墨长卷', '工程蓝图', '松影剧场', '极简色条'])
  for (const style of VIDEO_CARD_STYLE_IDS) {
    for (const [themeKey, palette] of Object.entries(THEMES)) {
      const html = renderVideoCardHtml({
        style,
        index: 'CASE 01',
        title: '实机演示片段',
        model: '1080P · 60FPS',
        duration: '00:30',
        spec: 'REC.709',
        note: '一镜到底实测',
      }, { st: 'std', ...palette })
      assert.ok(html.includes(palette.main), `${style}/${themeKey} 应联动主题色 ${palette.main}`)
      assert.doesNotMatch(html, /position\s*:\s*absolute/i, `${style}/${themeKey} 不应使用公众号不稳定的绝对定位`)
      assert.doesNotMatch(html, /<defs|<clipPath|<linearGradient|<radialGradient/i, `${style}/${themeKey} 不应包含公众号禁用的 SVG 特性`)
      if (['monitor', 'field', 'reel', 'minimal'].includes(style)) {
        assert.match(html, /<animate(?:Transform)?\b/, `${style} 动态硬件装裱应包含白名单 SMIL 动效`)
      }
    }

    // 仅填标题时不应出现孤立分隔符或空占位异常
    const minimalLight = renderVideoCardHtml({ style, title: '极简片段' }, { st: 'std', ...THEMES.orange })
    assert.match(minimalLight, /data-video-slot="极简片段"/)
    assert.doesNotMatch(minimalLight, /undefined|null|NaN/)

    // 封面图内层 <p> 应保留背景色兜底（透明 PNG 或加载失败时不透出外框底色）
    const posterHtml = renderVideoCardHtml({ style, title: '封面兜底', poster: 'https://example.com/poster.png' }, { st: 'std', ...THEMES.orange })
    const posterSlotMatch = /data-video-slot="[^"]*"[^>]*><p style="([^"]*)"><img /.exec(posterHtml)
    assert.ok(posterSlotMatch, `${style} 封面分支应由内层 <p> 包裹 <img>`)
    assert.match(posterSlotMatch[1], /background:/i, `${style} 封面内层 <p> 应包含背景兜底`)

    // 暗夜皮肤应输出深色适配
    const darkHtml = renderVideoCardHtml({ style, index: 'CASE 01', title: '暗夜实测', duration: '00:30' }, { st: 'dark', ...THEMES.orange })
    assert.notEqual(darkHtml, renderVideoCardHtml({ style, index: 'CASE 01', title: '暗夜实测', duration: '00:30' }, { st: 'std', ...THEMES.orange }))
  }
})

test('十款装裱可往返编辑，模拟成片仅用于预览，真实封面优先', () => {
  for (const style of VIDEO_CARD_STYLE_IDS) {
    const card = parseVideoCardBlock(formatVideoCardMarkdown({ style, title: '山湖之间', note: '落日' }))
    assert.equal(card.style, style)
    const preview = { previewSlotHtml: '<section>模拟成片</section>' }
    assert.match(renderVideoCardHtml(card, {}, preview), /模拟成片/)
    const exported = renderVideoCardHtml(card)
    assert.doesNotMatch(exported, /模拟成片/)
    assert.match(exported, /删掉此行/)
    assert.match(exported, /落日/)
    const poster = renderVideoCardHtml({ ...card, poster: 'https://example.org/a.png' }, {}, preview)
    assert.doesNotMatch(poster, /模拟成片|删掉此行/)
    assert.match(poster, /<img src="https:\/\/example\.org\/a\.png"/)
  }
})

test('松影剧场沿用旧稿 classic 标识，参数在画面上方，标题与时长在下方', () => {
  const card = parseVideoCardBlock('```video classic\nindex: CASE 01\nmodel: 1080P\nspec: REC.709\ntitle: 小钥\nduration: 01:34\n```')
  assert.equal(card.style, 'classic')
  const html = renderVideoCardHtml(card)
  const [head, body] = html.split('data-video-slot=')
  assert.match(head, /CASE 01.*1080P.*REC\.709/)
  assert.match(body, /删掉此行.*小钥.*01:34/)
})

test('旧票根稿件在整篇排版和公众号导出中都使用月相银幕', () => {
  const md = '# 测试\n\n```video ticket\nindex: CASE 01\nmodel: 1080P\ntitle: 月色\nduration: 00:30\n```'
  for (const render of [renderPage, renderFragment]) {
    const { html } = render(md, { style: 'std', theme: 'orange', outro: 'false' })
    assert.match(html, /#E3E7F5/)
    assert.doesNotMatch(html, /ADMIT ONE|#FFF1D9/)
    const slot = html.indexOf('data-video-slot=')
    assert.ok(slot > 0)
    assert.match(html.slice(0, slot), /CASE 01.*1080P/)
    assert.match(html.slice(slot), /删掉此行.*月色.*00:30/)
  }
})

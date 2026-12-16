import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, test } from 'node:test'
import { route } from '../src/host.js'
import { PREP_EMPTY } from '../src/prep.js'
import {
  clearHotCache,
  decodeEntities,
  hotCatalog,
  normalizeHotItems,
  parseAppStore,
  parseCodelife,
  parseDevto,
  parseDouban,
  parseHackerNews,
  parseNetease,
  parseRss,
  parseSinaHot,
  parseThepaper,
  parseTrends,
  planHotRequest,
  readHotSource,
  resolveHotRequest,
} from '../src/hot-topics.js'
import { JsonStore, Store } from '../src/store.js'

const jsonResponse = (payload, init = {}) => ({
  ok: true,
  status: 200,
  headers: new Map(),
  async text() { return typeof payload === 'string' ? payload : JSON.stringify(payload) },
  ...init,
})

const HOUR = 60 * 60 * 1000

beforeEach(() => {
  clearHotCache()
})

test('hotCatalog exposes public whitelist only', () => {
  const catalog = hotCatalog()
  assert.deepEqual(catalog.categories.map(c => c.id), ['hot', 'tech', 'global', 'news', 'fun'])
  assert.equal(catalog.sources.length, 46)
  assert.equal(catalog.attribution.url, 'https://yiktt.github.io/hotboard/')
  assert.equal(catalog.ttlMs, 5 * 60 * 1000)
  const ids = new Set()
  for (const source of catalog.sources) {
    assert.ok(source.id && !ids.has(source.id), `duplicate or empty id: ${source.id}`)
    ids.add(source.id)
    assert.match(source.home, /^https:\/\//)
    assert.match(source.color, /^#[0-9a-f]{6}$/i)
    assert.ok(source.name && source.char && source.sub && source.cat)
    assert.equal(Object.hasOwn(source, 'cid'), false)
    assert.equal(Object.hasOwn(source, 'api'), false)
    assert.equal(Object.hasOwn(source, 'feed'), false)
  }
  const appstore = catalog.sources.find(s => s.id === 'appstore')
  assert.equal(appstore.region, 'us')
  assert.equal(appstore.regions.length, 34)
  const x = catalog.sources.find(s => s.id === 'x')
  assert.equal(x.region, 'united-states')
  assert.equal(x.regions.length, 63)
  assert.equal(x.regions[0].id, 'worldwide')
})

test('source parsers normalize upstream shapes', () => {
  assert.deepEqual(
    parseCodelife(JSON.stringify({ data: [{ title: '微博话题', link: 'https://s.weibo.com/a', hotValue: 123 }] })),
    [{ title: '微博话题', url: 'https://s.weibo.com/a', hot: 123 }],
  )
  assert.deepEqual(parseCodelife('not json'), [])

  const sina = parseSinaHot('var all_1_data = {"data":[{"title":"新浪头条","url":"https://news.sina.com.cn/x","top_num":456}]};')
  assert.deepEqual(sina, [{ title: '新浪头条', url: 'https://news.sina.com.cn/x', hot: 456 }])

  assert.deepEqual(
    parseNetease(JSON.stringify({ data: { list: [{ title: '网易', link: 'https://163.com/a', hotScore: 9 }] } })),
    [{ title: '网易', url: 'https://163.com/a', hot: 9 }],
  )

  const paper = parseThepaper(JSON.stringify({ data: { hotNews: [{ name: '澎湃', contId: 42, praiseTimes: 7 }] } }))
  assert.equal(paper[0].url, 'https://www.thepaper.cn/newsDetail_forward_42')
  assert.equal(paper[0].title, '澎湃')

  assert.deepEqual(
    parseDouban(JSON.stringify({ subjects: [{ title: '电影', url: 'https://movie.douban.com/subject/1/', rate: '8.2' }] })),
    [{ title: '电影', url: 'https://movie.douban.com/subject/1/', score: '8.2' }],
  )

  const app = parseAppStore(JSON.stringify({
    feed: {
      entry: {
        'im:name': { label: '某应用' },
        link: [{ attributes: { rel: 'self', href: 'https://apps.apple.com/self' } }, { attributes: { href: 'https://apps.apple.com/app/id1' } }],
      },
    },
  }))
  assert.deepEqual(app, [{ title: '某应用', url: 'https://apps.apple.com/app/id1' }])
  const appById = parseAppStore(JSON.stringify({ feed: { entry: [{ 'im:name': { label: '回退' }, id: { label: 'https://apps.apple.com/id9' } }] } }))
  assert.equal(appById[0].url, 'https://apps.apple.com/id9')

  const hn = parseHackerNews(JSON.stringify({ hits: [{ title: 'Show HN', objectID: '77', points: 120 }] }))
  assert.deepEqual(hn, [{ title: 'Show HN', url: 'https://news.ycombinator.com/item?id=77', hot: '120 分' }])

  const devto = parseDevto(JSON.stringify([{ title: 'Post', path: '/a/post', positive_reactions_count: 5 }]))
  assert.deepEqual(devto, [{ title: 'Post', url: 'https://dev.to/a/post', hot: '5 赞' }])
})

test('parseTrends reads getdaytrends rows', () => {
  const html = `
    <table>
      <tr class="pos"><td>1</td><td class="main"><a href="/united-states/foo/">#Alpha &amp; Beta</a><span>25.2K tweets</span></td></tr>
      <tr class="pos"><td>2</td><td class="main"><a href="/united-states/bar/">#Gamma</a></td></tr>
      <tr><td>ad</td><td><a href="/x">忽略</a></td></tr>
    </table>`
  const items = parseTrends(html)
  assert.equal(items.length, 2)
  assert.equal(items[0].title, '#Alpha & Beta')
  assert.equal(items[0].hot, '25.2K 条推文')
  assert.equal(items[0].url, `https://x.com/search?q=${encodeURIComponent('#Alpha & Beta')}&src=trend_click&f=top`)
  assert.equal(items[1].hot, '')
})

test('parseRss supports RSS items, Atom entries, entities and guid fallback', () => {
  const rss = `<?xml version="1.0"?><rss><channel>
    <item><title><![CDATA[News <b>One</b>]]></title><link>https://example.com/one?a=1&amp;b=2</link></item>
    <item><title>Guid Only &amp; More</title><guid isPermaLink="true">https://example.com/two</guid></item>
    <item><title>No Http Guid</title><guid>urn:uuid:1234</guid></item>
  </channel></rss>`
  const items = parseRss(rss)
  assert.equal(items.length, 3)
  assert.equal(items[0].title, 'News One')
  assert.equal(items[0].url, 'https://example.com/one?a=1&b=2')
  assert.equal(items[1].title, 'Guid Only & More')
  assert.equal(items[1].url, 'https://example.com/two')
  assert.equal(items[2].url, '')

  const atom = `<?xml version="1.0"?><feed>
    <entry><title>Atom A</title><link rel="self" href="https://example.com/self"/><link rel="alternate" href="https://example.com/atom-a"/></entry>
    <entry><title>Atom B</title><link rel="alternate" href="https://example.com/atom-b"/></entry>
  </feed>`
  const entries = parseRss(atom)
  assert.deepEqual(entries.map(e => e.url), ['https://example.com/atom-a', 'https://example.com/atom-b'])
})

test('decodeEntities handles named and numeric entities safely', () => {
  assert.equal(decodeEntities('a &amp; b &#x4e2d;&#25991; &unknown; &nbsp;'), 'a & b 中文 &unknown;  ')
  assert.equal(decodeEntities('&#xD800;&#99999999;'), '&#xD800;&#99999999;')
})

test('normalizeHotItems filters unsafe links, dedupes, truncates and caps', () => {
  const longTitle = '长'.repeat(200)
  const items = normalizeHotItems([
    null,
    'x',
    { title: '', url: 'https://example.com/empty' },
    { title: '坏协议', url: 'javascript:alert(1)' },
    { title: '数据协议', url: 'data:text/html,<script>' },
    { title: '相对地址', url: '/relative' },
    { title: '超长链接', url: `https://example.com/${'a'.repeat(2100)}` },
    { title: '重复', url: 'https://example.com/dup' },
    { title: '重复', url: 'https://example.com/dup' },
    { title: longTitle, url: 'https://example.com/long', hot: 123456789, score: NaN },
    { title: '带控制符\u0000标题', url: 'https://example.com/ctl', hot: 'h'.repeat(80) },
  ])
  assert.equal(items.length, 3)
  assert.deepEqual(items.map(i => i.title.slice(0, 3)), ['重复', '长长长', '带控制'])
  const long = items[1]
  assert.equal(Array.from(long.title).length, 160)
  assert.ok(long.title.endsWith('…'))
  assert.equal(long.hot, '123456789')
  assert.equal(long.score, '')
  assert.equal(items[2].hot.length, 40)
  assert.equal(items[2].title, '带控制符 标题')

  const many = Array.from({ length: 45 }, (_, i) => ({ title: `条目 ${i}`, url: `https://example.com/${i}` }))
  const capped = normalizeHotItems(many)
  assert.equal(capped.length, 30)
  assert.ok(capped.every(i => typeof i.hot === 'string' && typeof i.score === 'string'))
})

test('planHotRequest builds whitelisted upstream URLs only', () => {
  const now = Date.UTC(2026, 11, 15, 17, 0, 0)
  assert.equal(
    planHotRequest('weibo', { now }).url,
    `https://api.codelife.cc/api/top/list?lang=cn&id=KqndgxeLl9&_=${now}`,
  )
  assert.match(planHotRequest('sinahot', { now }).url, /top_time=20261216/)
  assert.equal(planHotRequest('appstore').region, 'us')
  assert.equal(planHotRequest('appstore').url, 'https://itunes.apple.com/us/rss/topfreeapplications/limit=10/json')
  assert.equal(planHotRequest('appstore', { region: 'jp' }).url, 'https://itunes.apple.com/jp/rss/topfreeapplications/limit=10/json')
  assert.equal(planHotRequest('x').url, 'https://getdaytrends.com/united-states/')
  assert.equal(planHotRequest('x', { region: 'worldwide' }).url, 'https://getdaytrends.com/')
  assert.equal(planHotRequest('bbc').url, 'https://feeds.bbci.co.uk/news/world/rss.xml')
  assert.equal(planHotRequest('hackernews').url, 'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=20')

  assert.throws(() => planHotRequest('unknown'), err => err.status === 400 && err.code === 'hot_bad_source')
  assert.throws(() => planHotRequest(''), err => err.status === 400 && err.code === 'hot_bad_source')
  assert.throws(() => planHotRequest('appstore', { region: 'zz' }), err => err.status === 400 && err.code === 'hot_bad_region')
  assert.throws(() => planHotRequest('x', { region: '../evil' }), err => err.status === 400 && err.code === 'hot_bad_region')
  assert.throws(() => planHotRequest('weibo', { region: 'us' }), err => err.status === 400 && err.code === 'hot_bad_region')
  for (const source of hotCatalog().sources) {
    const plan = planHotRequest(source.id)
    assert.match(plan.url, /^https:\/\//, `${source.id} must resolve to https`)
  }
})

function mockFetch(handler) {
  const calls = []
  const impl = async (url, init) => {
    calls.push({ url, init })
    return handler(url, init, calls.length)
  }
  impl.calls = calls
  return impl
}

const FETCH_NOW = 1_700_000_000_000

test('readHotSource fetches with fixed headers, caches and refreshes', async () => {
  const fetchImpl = mockFetch(() => jsonResponse({ data: [{ title: '话题一', link: 'https://s.weibo.com/1', hotValue: 12 }] }))
  const first = await readHotSource('weibo', { fetchImpl, now: () => FETCH_NOW })
  assert.equal(fetchImpl.calls.length, 1)
  assert.equal(first.cached, false)
  assert.equal(first.source.id, 'weibo')
  assert.deepEqual(first.items, [{ title: '话题一', url: 'https://s.weibo.com/1', hot: '12', score: '' }])
  assert.equal(first.fetchedAt, new Date(FETCH_NOW).toISOString())
  const call = fetchImpl.calls[0]
  assert.equal(call.url, `https://api.codelife.cc/api/top/list?lang=cn&id=KqndgxeLl9&_=${FETCH_NOW}`)
  assert.equal(call.init.method, 'GET')
  assert.equal(call.init.redirect, 'follow')
  assert.ok(call.init.signal instanceof AbortSignal)
  assert.match(call.init.headers['User-Agent'], /Chrome\/\d+/)
  assert.ok(call.init.headers.Accept.includes('application/json'))

  const second = await readHotSource('weibo', { fetchImpl, now: () => FETCH_NOW + 60_000 })
  assert.equal(second.cached, true)
  assert.equal(second.items.length, 1)
  assert.equal(fetchImpl.calls.length, 1)

  const forced = await readHotSource('weibo', { fetchImpl, now: () => FETCH_NOW + 120_000, refresh: true })
  assert.equal(forced.cached, false)
  assert.equal(fetchImpl.calls.length, 2)

  const expired = await readHotSource('weibo', { fetchImpl, now: () => FETCH_NOW + 3 * HOUR })
  assert.equal(expired.cached, false)
  assert.equal(fetchImpl.calls.length, 3)
})

test('readHotSource dedupes concurrent requests for the same source', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const fetchImpl = mockFetch(async () => {
    await gate
    return jsonResponse({ data: [{ title: '并发', link: 'https://s.weibo.com/c', hotValue: 1 }] })
  })
  const first = readHotSource('weibo', { fetchImpl, now: () => FETCH_NOW })
  const second = readHotSource('weibo', { fetchImpl, now: () => FETCH_NOW })
  release()
  const [a, b] = await Promise.all([first, second])
  assert.equal(fetchImpl.calls.length, 1)
  assert.equal(a.items[0].title, '并发')
  assert.equal(b.items[0].title, '并发')
})

test('readHotSource maps upstream failures to friendly errors without upstream text', async () => {
  const base = { now: () => FETCH_NOW }
  await assert.rejects(
    readHotSource('weibo', {
      ...base,
      fetchImpl: mockFetch(() => ({ ok: false, status: 503, body: { cancel() {} }, async text() { return 'SECRET_UPSTREAM_BODY' } })),
    }),
    err => err.status === 502 && err.code === 'hot_upstream' && err.message === '热点来源暂时不可用，请稍后再试。' && !err.message.includes('SECRET'),
  )
  await assert.rejects(
    readHotSource('weibo', {
      ...base,
      fetchImpl: mockFetch(() => { throw new Error('SECRET_NETWORK_ERR') }),
    }),
    err => err.status === 502 && err.message === '热点数据暂时读取失败，请稍后重试。' && !err.message.includes('SECRET'),
  )
  await assert.rejects(
    readHotSource('weibo', { ...base, fetchImpl: mockFetch(() => jsonResponse({ data: [] })) }),
    err => err.status === 502 && err.code === 'hot_upstream' && err.message === '这个来源暂时没有可显示的热点条目。',
  )
  await assert.rejects(
    readHotSource('weibo', { ...base, fetchImpl: mockFetch(() => jsonResponse('not json at all')) }),
    err => err.status === 502 && err.code === 'hot_upstream',
  )
  await assert.rejects(
    readHotSource('weibo', { ...base, maxBytes: 512, fetchImpl: mockFetch(() => jsonResponse('x'.repeat(4000))) }),
    err => err.status === 502 && err.message === '热点来源返回内容过大，已跳过。',
  )
})

test('readHotSource aborts slow upstream', async () => {
  const fetchImpl = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => {
      const err = new Error('The operation was aborted')
      err.name = 'AbortError'
      reject(err)
    })
  })
  // 超时定时器带 unref，测试里用一个 ref 定时器保持事件循环存活直到中止。
  const keepAlive = setInterval(() => {}, 100)
  try {
    await assert.rejects(
      readHotSource('weibo', { fetchImpl, timeoutMs: 60, now: () => FETCH_NOW }),
      err => err.status === 502 && err.code === 'hot_upstream' && err.message === '热点来源响应超时，请稍后再试。',
    )
  } finally {
    clearInterval(keepAlive)
  }
})

test('readHotSource cancels oversized streaming body', async () => {
  let cancelled = false
  const fetchImpl = mockFetch(() => ({
    ok: true,
    status: 200,
    body: {
      getReader() {
        let served = false
        return {
          async read() {
            if (served) return { done: true, value: undefined }
            served = true
            return { done: false, value: new Uint8Array(2048).fill(120) }
          },
          async cancel() { cancelled = true },
        }
      },
    },
  }))
  await assert.rejects(
    readHotSource('weibo', { fetchImpl, maxBytes: 1024, now: () => FETCH_NOW }),
    err => err.status === 502 && err.message === '热点来源返回内容过大，已跳过。',
  )
  assert.equal(cancelled, true)
})

test('resolveHotRequest ignores arbitrary url params', async () => {
  const fetchImpl = mockFetch(() => jsonResponse({ data: [{ title: 't', link: 'https://s.weibo.com/x', hotValue: 1 }] }))
  const catalog = await resolveHotRequest('http://local/prep/hot?url=http://127.0.0.1:9/secret', { fetchImpl })
  assert.equal(catalog.sources.length, 46)
  assert.equal(fetchImpl.calls.length, 0)
  const data = await resolveHotRequest(new URL('http://local/prep/hot?source=weibo&url=http://127.0.0.1:9/secret'), {
    fetchImpl,
    now: () => FETCH_NOW,
  })
  assert.equal(data.source.id, 'weibo')
  assert.equal(data.items.length, 1)
  assert.equal(fetchImpl.calls.length, 1)
  assert.match(fetchImpl.calls[0].url, /^https:\/\/api\.codelife\.cc\//)
  assert.equal(fetchImpl.calls[0].url.includes('127.0.0.1'), false)
})

async function hostRequest(fetchImpl, path) {
  const root = mkdtempSync(join(tmpdir(), 'ws-prep-hot-'))
  try {
    const store = new Store(root)
    const prepStore = new JsonStore(root, { file: 'prep.json', empty: PREP_EMPTY })
    const deps = {
      ctx: { get: () => null },
      store,
      prepStore,
      pipeline: { job: () => null, draft() {}, titles() {} },
      fetchImpl,
    }
    const req = {
      url: `/dsh-xiaoyue-write-flow/${path}`,
      method: 'GET',
      headers: {},
      async *[Symbol.asyncIterator]() {},
    }
    let ended
    const res = {
      statusCode: 200,
      headers: {},
      headersSent: false,
      setHeader(name, value) { this.headers[name.toLowerCase()] = value },
      end(value) {
        this.headersSent = true
        const ct = this.headers['content-type'] ?? ''
        ended = ct.startsWith('application/json') ? JSON.parse(String(value ?? 'null')) : String(value ?? '')
      },
    }
    try {
      await route(deps, req, res)
    } catch (err) {
      res.statusCode = err.status || 500
      ended = { error: err.message, ...(err.code ? { code: err.code } : {}) }
    }
    return { status: res.statusCode, body: ended }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('route GET prep/hot serves catalog and whitelisted source data', async () => {
  const fetchImpl = mockFetch(url => {
    if (url.includes('itunes.apple.com')) {
      return jsonResponse({
        feed: { entry: { 'im:name': { label: 'App' }, link: { attributes: { href: 'https://apps.apple.com/app/id1' } } } },
      })
    }
    return jsonResponse({ data: [{ title: '微博热一', link: 'https://s.weibo.com/1', hotValue: 99 }] })
  })
  const catalog = await hostRequest(fetchImpl, 'prep/hot')
  assert.equal(catalog.status, 200)
  assert.equal(catalog.body.sources.length, 46)
  assert.equal(catalog.body.categories.length, 5)
  const serialized = JSON.stringify(catalog.body)
  assert.equal(serialized.includes('"cid"'), false)
  assert.equal(serialized.includes('"feed"'), false)
  assert.equal(fetchImpl.calls.length, 0)

  const weibo = await hostRequest(fetchImpl, 'prep/hot?source=weibo&url=http://127.0.0.1/secret')
  assert.equal(weibo.status, 200)
  assert.equal(weibo.body.source.id, 'weibo')
  assert.deepEqual(weibo.body.items, [{ title: '微博热一', url: 'https://s.weibo.com/1', hot: '99', score: '' }])
  assert.equal(weibo.body.cached, false)
  assert.match(fetchImpl.calls[0].url, /^https:\/\/api\.codelife\.cc\//)

  clearHotCache()
  const app = await hostRequest(fetchImpl, 'prep/hot?source=appstore&region=jp')
  assert.equal(app.status, 200)
  assert.equal(fetchImpl.calls[1].url, 'https://itunes.apple.com/jp/rss/topfreeapplications/limit=10/json')
  assert.equal(app.body.items[0].title, 'App')
})

test('route GET prep/hot rejects bad sources and regions without fetching', async () => {
  const fetchImpl = mockFetch(() => jsonResponse({ data: [] }))
  const badSource = await hostRequest(fetchImpl, 'prep/hot?source=nope')
  assert.equal(badSource.status, 400)
  assert.deepEqual(badSource.body, { error: '不支持的平台来源。', code: 'hot_bad_source' })
  const noRegion = await hostRequest(fetchImpl, 'prep/hot?source=weibo&region=us')
  assert.equal(noRegion.status, 400)
  assert.deepEqual(noRegion.body, { error: '这个来源不支持切换地区。', code: 'hot_bad_region' })
  const badAppRegion = await hostRequest(fetchImpl, 'prep/hot?source=appstore&region=zz')
  assert.equal(badAppRegion.status, 400)
  assert.equal(badAppRegion.body.code, 'hot_bad_region')
  assert.equal(fetchImpl.calls.length, 0)
})

test('route GET prep/hot maps upstream failure to a friendly 502', async () => {
  const fetchImpl = mockFetch(() => ({
    ok: false,
    status: 500,
    body: { cancel() {} },
    async text() { return 'INTERNAL_STACK_TRACE' },
  }))
  const res = await hostRequest(fetchImpl, 'prep/hot?source=weibo')
  assert.equal(res.status, 502)
  assert.equal(res.body.error, '热点来源暂时不可用，请稍后再试。')
  assert.equal(res.body.code, 'hot_upstream')
  assert.equal(JSON.stringify(res.body).includes('INTERNAL_STACK_TRACE'), false)
})

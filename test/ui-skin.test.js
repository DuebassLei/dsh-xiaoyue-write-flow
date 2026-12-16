import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { publicSettings, readSettings, updateSettings } from '../src/settings.js'
import { DEFAULT_BRAND } from '../src/settings-shared.js'
import { Store } from '../src/store.js'
import { DEFAULT_UI_SKIN, DEFAULT_UI_PALETTE, RECOMMENDED_UI_PALETTES, UI_PALETTES, UI_SKINS, normalizeUiPalette, normalizeUiSkin } from '../src/ui-skin-shared.js'
import { formatColophon, readCachedUiPalette, readCachedUiSkin, writeCachedUiPalette, writeCachedUiSkin } from '../client/ui-skin.js'

test('missing and invalid skins default to landscape, explicit choices survive', () => {
  assert.equal(normalizeUiSkin(undefined), 'landscape')
  assert.equal(normalizeUiSkin('unknown'), 'landscape')
  assert.equal(normalizeUiSkin('editorial'), 'editorial')
  assert.equal(normalizeUiSkin('classic'), 'classic')
  assert.equal(normalizeUiSkin('landscape'), 'landscape')
  assert.equal(normalizeUiSkin('orbit'), 'orbit')
})

test('default appearance uses the recommended palette and every skin has a valid pairing', () => {
  assert.equal(DEFAULT_UI_SKIN, 'landscape')
  assert.equal(DEFAULT_UI_PALETTE, 'pine')
  assert.equal(RECOMMENDED_UI_PALETTES[DEFAULT_UI_SKIN], DEFAULT_UI_PALETTE)
  for (const skin of UI_SKINS) assert.ok(UI_PALETTES.includes(RECOMMENDED_UI_PALETTES[skin]))
})

test('skin cache round trips and tolerates blocked storage', () => {
  const cache = new Map()
  const storage = { getItem: key => cache.get(key), setItem: (key, value) => cache.set(key, value) }
  assert.equal(readCachedUiSkin(storage), 'landscape')
  writeCachedUiSkin('classic', storage)
  assert.equal(readCachedUiSkin(storage), 'classic')

  const blocked = {
    getItem() { throw new Error('blocked') },
    setItem() { throw new Error('blocked') },
  }
  assert.equal(readCachedUiSkin(blocked), 'landscape')
  assert.doesNotThrow(() => writeCachedUiSkin('classic', blocked))
})

test('colophon uses the trimmed name and omits empty values', () => {
  assert.equal(formatColophon(' 品牌名 '), '品牌名 · 编辑部')
  assert.equal(formatColophon('  '), '')
  assert.equal(formatColophon(null), '')
})

test('skin writes preserve whether the brand author has been explicitly set', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ws-skin-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, 'settings.json')
  await writeFile(file, JSON.stringify({ uiSkin: 'unknown', brand: { author: DEFAULT_BRAND.author } }))

  const legacy = await readSettings(root)
  assert.equal(legacy.uiSkin, 'landscape')
  assert.equal(legacy.brandAuthorCustom, false)
  await updateSettings(root, { uiSkin: 'classic' })
  const saved = await readSettings(root)
  assert.equal(publicSettings(saved).uiSkin, 'classic')
  assert.equal(saved.brandAuthorCustom, false)

  await updateSettings(root, { brand: { author: DEFAULT_BRAND.author } })
  assert.equal((await readSettings(root)).brandAuthorCustom, true)
  await updateSettings(root, { brand: { author: ' ' } })
  const reset = await readSettings(root)
  assert.equal(reset.brand.author, DEFAULT_BRAND.author)
  assert.equal(reset.brandAuthorCustom, false)
  await assert.rejects(() => updateSettings(root, { uiSkin: 'unknown' }), { status: 400 })
  assert.equal((await readSettings(root)).uiSkin, 'classic')
})

test('a custom legacy brand survives unrelated settings writes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ws-skin-legacy-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'settings.json'), JSON.stringify({ brand: { author: '旧版品牌' } }))
  await updateSettings(root, { uiSkin: 'classic' })
  const saved = await readSettings(root)
  assert.equal(saved.brand.author, '旧版品牌')
  assert.equal(saved.brandAuthorCustom, true)
})

test('state exposes the selected skin and prefers the configured public-account name', async t => {
  const { route } = await import('../src/host.js')
  const root = await mkdtemp(join(tmpdir(), 'ws-colophon-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const deps = { ctx: { get: () => null }, store: new Store(root), pipeline: { job: () => null } }
  async function state() {
    let result
    await route(deps, { url: '/dsh-xiaoyue-write-flow/state', method: 'GET' }, {
      setHeader() {},
      end(value) { result = JSON.parse(value) },
    })
    return result
  }

  assert.equal((await state()).uiSkin, 'landscape')
  assert.equal((await state()).colophonName, '')
  await updateSettings(root, { uiSkin: 'classic', uiPalette: 'seal', brand: { author: '品牌名' } })
  const saved = await state()
  assert.equal(saved.uiSkin, 'classic')
  assert.equal(saved.uiPalette, 'seal')
  assert.equal(saved.colophonName, '品牌名')
  await updateSettings(root, { uiSkin: 'landscape' })
  assert.equal((await state()).uiSkin, 'landscape')
  await updateSettings(root, { uiSkin: 'orbit' })
  assert.equal((await state()).uiSkin, 'orbit')
  assert.equal((await state()).uiPalette, 'seal')
  await updateSettings(root, { mp: { name: ' 公众号名 ' } })
  assert.equal((await state()).colophonName, '公众号名')
})

test('editorial chrome exposes the components and both skins provide its shared tokens', async () => {
  const [source, css] = await Promise.all([
    readFile(new URL('../client/editorial-chrome.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../client/styles.css', import.meta.url), 'utf8'),
  ])
  for (const component of ['EditorialMasthead', 'ProofBar', 'ReadinessSeals', 'EditorialColophon']) {
    assert.ok(source.includes(`export function ${component}(`), component)
  }
  assert.ok(source.includes('formatColophon(name)'))
  for (const skin of ['editorial', 'classic']) {
    const block = css.split(`.ws-root[data-ui-skin="${skin}"] {`)[1]?.split('}')[0]
    assert.ok(block, skin)
    for (const token of ['ink3', 'hair', 'cinnabar-soft', 'cinnabar-ring', 'kraft', 'kraft-line', 'rail-on', 'row-hover']) {
      assert.ok(block.includes(`--${token}:`), `${skin}: --${token}`)
    }
  }
})

test('palette defaults and cache are independent of the layout skin', () => {
  const cache = new Map()
  const storage = { getItem: key => cache.get(key), setItem: (key, value) => cache.set(key, value) }
  assert.equal(normalizeUiPalette('unknown'), 'pine')
  assert.equal(readCachedUiPalette(storage), 'pine')
  writeCachedUiSkin('classic', storage)
  writeCachedUiPalette('plum', storage)
  assert.equal(readCachedUiPalette(storage), 'plum')
  assert.equal(readCachedUiSkin(storage), 'classic')
  const blocked = { getItem() { throw Error() }, setItem() { throw Error() } }
  assert.equal(readCachedUiPalette(blocked), 'pine')
  assert.doesNotThrow(() => writeCachedUiPalette('iris', blocked))
})

test('every palette persists across all skins without changing article colors', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ws-palette-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const css = await readFile(new URL('../client/styles.css', import.meta.url), 'utf8')
  assert.equal((await readSettings(root)).uiPalette, 'pine')
  for (const uiSkin of UI_SKINS) {
    await updateSettings(root, { uiSkin })
    for (const uiPalette of UI_PALETTES) {
      const tokens = css.split('[data-ui-palette="' + uiPalette + '"] {')[1]?.split('}')[0]
      assert.ok(tokens?.includes('--day-accent:') && tokens.includes('--night-accent:'), uiPalette)
      await updateSettings(root, { uiPalette })
      const saved = publicSettings(await readSettings(root))
      assert.equal(saved.uiPalette, uiPalette)
      assert.equal(saved.uiSkin, uiSkin)
      assert.equal(saved.theme, null)
    }
  }
  await assert.rejects(updateSettings(root, { uiPalette: 'invalid' }), { status: 400 })
  assert.equal((await readSettings(root)).uiPalette, UI_PALETTES.at(-1))
})

function rgb(hex) {
  const full = hex.length === 3 ? [...hex].map(c => c + c).join('') : hex
  return full.match(/../g).map(pair => parseInt(pair, 16) / 255)
}

function luminance(channels) {
  const [r, g, b] = channels.map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

test('palette text, navigation and primary actions keep at least 4.5:1 contrast', async () => {
  const css = await readFile(new URL('../client/styles.css', import.meta.url), 'utf8')
  for (const id of UI_PALETTES) {
    const block = css.split('[data-ui-palette="' + id + '"] {')[1].split('}')[0]
    const colors = Object.fromEntries([...block.matchAll(/--([a-z-]+): #([0-9a-f]{6})/gi)]
      .map(([, key, value]) => [key, luminance(rgb(value))]))
    for (const [fg, bg] of [
      ['day-ink', 'day-bg'], ['day-secondary', 'day-bg'], ['day-muted', 'day-bg'],
      ['day-accent', 'day-bg'], ['nav-text', 'nav-bg'], ['nav-active-text', 'nav-active'],
      ['night-ink', 'night-card'], ['night-muted', 'night-card'], ['night-accent', 'night-card'],
      ['night-accent', 'night-bg'],
    ]) {
      const [dark, light] = [colors[fg], colors[bg]].sort((a, b) => a - b)
      const ratio = (light + 0.05) / (dark + 0.05)
      assert.ok(ratio >= 4.5, id + ' ' + fg + ' / ' + bg + ' = ' + ratio)
    }
  }
})

// Evaluate opaque sRGB tokens directly from the stylesheet.
function resolveColor(value, tokens) {
  if (/^#([\da-f]{3}|[\da-f]{6})$/i.test(value)) return rgb(value.slice(1))
  const ref = /^var\(--([\w-]+)\)$/.exec(value)
  if (ref) return resolveColor(tokens[ref[1]], tokens)
  const mix = /^color-mix\(in srgb, (\S+) (\d+)%, (\S+)\)$/.exec(value)
  assert.ok(mix, 'Unknown masthead color: ' + value)
  const a = resolveColor(mix[1], tokens)
  const b = resolveColor(mix[3], tokens)
  const weight = Number(mix[2]) / 100
  return a.map((c, i) => c * weight + b[i] * (1 - weight))
}

function styleBlocks(css) {
  return selector => {
    const body = css.split(selector + ' {')[1]?.split('}')[0]
    assert.ok(body, selector)
    return Object.fromEntries([...body.matchAll(/(?:^|[;\s])(?:--)?([\w-]+):\s*([^;]+)/g)]
      .map(([, name, value]) => [name, value.trim()]))
  }
}

test('masthead text contrast and moonlit depth across all palettes and modes', async t => {
  const css = await readFile(new URL('../client/styles.css', import.meta.url), 'utf8')
  const block = styleBlocks(css)
  const dark = 'body[data-ds-dark-theme] '
  const land = '.ws-root:is([data-ui-skin="landscape"], [data-ui-skin="orbit"])'
  const orbit = '.ws-root[data-ui-skin="orbit"]'
  const meta = ' :is(.ws-ed-meta, .ws-lib-date)'
  const stops = block('.ws-orbit-sky').background.match(/linear-gradient\([^,]+, (\S+), (#[\da-f]+) \d+%, (#[\da-f]+)\)/i)
  assert.ok(stops)
  for (const id of UI_PALETTES) for (const mode of ['', dark]) {
    const tokens = {
      ...block('[data-ui-palette="' + id + '"]'),
      ...block('.ws-root[data-ui-palette]'), ...block(land), ...block(orbit),
      ...(mode ? { ...block(dark + '.ws-root[data-ui-palette]'), ...block(dark + land) } : {}),
    }
    const label = id + (mode ? ' night' : ' day')
    const light = value => luminance(resolveColor(value, tokens))
    function contrast(fg, bg, minimum) {
      const [lo, hi] = [light(fg), light(bg)].sort((a, b) => a - b)
      const ratio = (hi + 0.05) / (lo + 0.05)
      assert.ok(ratio >= minimum, label + ' ' + fg + ' / ' + bg + ' = ' + ratio)
      return ratio
    }
    const landscape = ['var(--ink)', block(land + meta).color, block('.ws-land-caption').color,
      block('.ws-land-caption b').color].map(fg => contrast(fg, 'var(--land-sky)', 4.5))
    const space = stops.slice(1).flatMap(bg => [block(orbit + meta).color, block('.ws-orbit-caption').color,
      block(orbit + ' :is(.ws-ed-masthead, .ws-lib-mast) h1').color].map(fg => contrast(fg, bg, 7)))
    t.diagnostic(label + ' minimum landscape ' + Math.min(...landscape).toFixed(2) + ', orbit ' + Math.min(...space).toFixed(2))
    if (mode) {
      const layers = ['deep', 'water', 'near', 'mountain', 'falls'].map(key => light('var(--land-' + key + ')'))
      assert.ok(layers.every((v, i) => !i || v > layers[i - 1]), label + ' ' + layers)
    }
  }
})

test('editorial paper keeps labels legible without changing article or navigation colors', async t => {
  const css = await readFile(new URL('../client/styles.css', import.meta.url), 'utf8')
  const block = styleBlocks(css)
  const sample = '.ws-look [data-look="editorial"]'
  const dark = 'body[data-ds-dark-theme] '
  for (const id of UI_PALETTES) for (const mode of ['', dark]) {
    const paper = { ...block(sample), ...(mode ? block(dark + sample) : {}) }
    assert.ok(!Object.keys(paper).some(name => /^(paper|nav|day|night)-|^(paper|accent)$/.test(name)))
    const tokens = {
      ...block('[data-ui-palette="' + id + '"]'), ...block('.ws-root[data-ui-palette]'),
      ...(mode ? block(dark + '.ws-root[data-ui-palette]') : {}), ...paper,
    }
    const [red, , blue] = resolveColor(tokens.bg, tokens)
    assert.ok(red > blue, id + ' should retain a warm paper tone')
    const light = key => luminance(resolveColor(tokens[key], tokens))
    assert.ok(light('card') > light('bg'), id + ' card should be lighter than the page')
    let minimum = Infinity
    for (const surface of ['bg', 'card', 'panel']) for (const text of ['ink', 'ink2', 'ink3', 'accent']) {
      const [lo, hi] = [light(surface), light(text)].sort((a, b) => a - b)
      const ratio = (hi + .05) / (lo + .05)
      assert.ok(ratio >= 4.5, id + ' ' + text + ' / ' + surface + ' = ' + ratio)
      minimum = Math.min(minimum, ratio)
    }
    t.diagnostic(id + (mode ? ' night ' : ' day ') + minimum.toFixed(2))
  }
})

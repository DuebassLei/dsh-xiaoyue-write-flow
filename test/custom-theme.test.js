import assert from 'node:assert/strict'
import test from 'node:test'
import { THEMES } from '../vendor/layout/layout.js'
import { contrastOnWhite, deriveCustomTheme, normalizeHex } from '../src/custom-theme.js'

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
const maxDiff = (a, b) => Math.max(...rgb(a).map((v, i) => Math.abs(v - rgb(b)[i])))

test('normalizeHex accepts only 6-digit hex with optional #, case-free', () => {
  assert.equal(normalizeHex('c9643e'), '#C9643E')
  assert.equal(normalizeHex('#c9643e'), '#C9643E')
  assert.equal(normalizeHex('#C9643'), null)
  assert.equal(normalizeHex('#abc'), null)
  assert.equal(normalizeHex('red'), null)
  assert.equal(normalizeHex(null), null)
  assert.equal(normalizeHex(undefined), null)
})

test('built-in mains are never darkened and pass through unchanged', () => {
  for (const { main } of Object.values(THEMES)) {
    const t = deriveCustomTheme(main)
    assert.equal(t.darkened, false, main)
    assert.equal(t.main, main)
  }
})

test('mid-tone built-in palettes are reproduced within 10 per channel', () => {
  for (const key of ['blue', 'teal', 'rose', 'amber', 'morandi', 'mist', 'matcha']) {
    const t = deriveCustomTheme(THEMES[key].main)
    for (const slot of ['soft', 'tint', 'line']) {
      assert.ok(maxDiff(t[slot], THEMES[key][slot]) <= 10, `${key}.${slot}: ${t[slot]} vs ${THEMES[key][slot]}`)
    }
  }
})

test('light yellow is darkened to reach 3:1 and gets the blue mark', () => {
  const t = deriveCustomTheme('#FFD400')
  assert.equal(t.darkened, true)
  assert.ok(contrastOnWhite(t.main) >= 3)
  assert.equal(t.mark, '#CEE9FD')
})

test('mark colour follows hue and saturation', () => {
  assert.equal(deriveCustomTheme('#2952B6').mark, '#FCE7A6')
  assert.equal(deriveCustomTheme('#9D6311').mark, '#CEE9FD')
  assert.equal(deriveCustomTheme('#808080').mark, '#FCE7A6')
})

test('invalid input throws TypeError', () => {
  assert.throws(() => deriveCustomTheme('nope'), TypeError)
})

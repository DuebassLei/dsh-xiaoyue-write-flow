// 自定义主色 → 五色配色。纯函数，服务端、引擎、前端共用，不依赖 Node 专有 API。

const HEX6 = /^[0-9a-fA-F]{6}$/
const MIN_CONTRAST = 3
const MARK_LIGHT = '#CEE9FD'
const MARK_WARM = '#FCE7A6'

// 合法返回大写 #RRGGBB，否则 null。
export function normalizeHex(value) {
  if (typeof value !== 'string') return null
  const body = value.startsWith('#') ? value.slice(1) : value
  return HEX6.test(body) ? `#${body.toUpperCase()}` : null
}

const toRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
const toHex = rgb => `#${rgb.map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()}`

function requireHex(hex) {
  const normalized = normalizeHex(hex)
  if (!normalized) throw new TypeError(`invalid hex colour: ${String(hex)}`)
  return normalized
}

// WCAG 相对亮度对比度，对白色。
export function contrastOnWhite(hex) {
  const lum = rgb => {
    const [r, g, b] = rgb.map(v => {
      const c = v / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  return 1.05 / (lum(toRgb(requireHex(hex))) + 0.05)
}

// RGB ↔ HSL（h 0–360，s/l 0–1）。
function rgbToHsl([r, g, b]) {
  const max = Math.max(r, g, b) / 255
  const min = Math.min(r, g, b) / 255
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l }
  const s = d / (1 - Math.abs(2 * l - 1))
  const rn = r / 255, gn = g / 255, bn = b / 255
  let h
  if (max === rn) h = ((gn - bn) / d) % 6
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  h = (h * 60 + 360) % 360
  return { h, s, l }
}

function hslToRgb({ h, s, l }) {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] = h < 60 ? [c, x, 0]
    : h < 120 ? [x, c, 0]
    : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c]
    : h < 300 ? [x, 0, c]
    : [c, 0, x]
  return [r, g, b].map(v => (v + m) * 255)
}

const mixWithWhite = (rgb, weight) => rgb.map(v => Math.round(255 * (1 - weight) + v * weight))

// 输入规范化后的 #RRGGBB；非法输入抛 TypeError。
export function deriveCustomTheme(hex) {
  const original = requireHex(hex)
  const originalRgb = toRgb(original)
  const { h, s } = rgbToHsl(originalRgb)

  let main = original
  let darkened = false
  if (contrastOnWhite(original) < MIN_CONTRAST) {
    darkened = true
    let { l } = rgbToHsl(originalRgb)
    do {
      l -= 0.005
      main = toHex(hslToRgb({ h, s, l: Math.max(l, 0) }))
    } while (contrastOnWhite(main) < MIN_CONTRAST && l > 0)
  }

  const mainRgb = toRgb(main)
  const warmHue = h >= 30 && h <= 75
  return {
    main,
    soft: toHex(mixWithWhite(mainRgb, 0.05)),
    tint: toHex(mixWithWhite(mainRgb, 0.15)),
    line: toHex(mixWithWhite(mainRgb, 0.43)),
    mark: warmHue && s >= 0.1 ? MARK_LIGHT : MARK_WARM,
    darkened,
  }
}

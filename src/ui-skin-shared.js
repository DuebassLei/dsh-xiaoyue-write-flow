export const UI_SKINS = Object.freeze(['editorial', 'classic', 'landscape', 'orbit', 'plain'])
export const RECOMMENDED_UI_PALETTES = Object.freeze({
  editorial: 'seal',
  classic: 'iris',
  landscape: 'pine',
  orbit: 'plum',
  plain: 'xuan',
})
export const DEFAULT_UI_SKIN = 'landscape'

export function normalizeUiSkin(value) {
  return UI_SKINS.includes(value) ? value : DEFAULT_UI_SKIN
}

export const UI_PALETTES = Object.freeze(['pine', 'seal', 'iris', 'plum', 'xuan'])
export const DEFAULT_UI_PALETTE = RECOMMENDED_UI_PALETTES[DEFAULT_UI_SKIN]

export function normalizeUiPalette(value) {
  return UI_PALETTES.includes(value) ? value : DEFAULT_UI_PALETTE
}

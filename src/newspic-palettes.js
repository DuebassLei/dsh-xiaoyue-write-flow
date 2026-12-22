// 贴图工作台的 15 套主题色轻量表：与 vendor/layout/layout.js THEMES 同色值，
// 独立成文件供 client 直接引入，避免把整个排版引擎打进前端 bundle。
export const NEWSPIC_PALETTES = [
  { id: 'orange', label: '品牌橙', main: '#C9643E', soft: '#FCF6F2', tint: '#F7E3D5', line: '#DAB196', mark: '#FCE7A6' },
  { id: 'blue', label: '科技蓝', main: '#2952B6', soft: '#F4F8FD', tint: '#DDE8FB', line: '#A6BBE2', mark: '#F9E8A7' },
  { id: 'teal', label: '薄荷绿', main: '#0C7D6C', soft: '#F3F9F7', tint: '#D8EDE6', line: '#9BC5B9', mark: '#F8E8AB' },
  { id: 'ink', label: '墨黑', main: '#1A1D23', soft: '#F9F7F4', tint: '#EAE7E1', line: '#BFBAB2', mark: '#FAE39F' },
  { id: 'navy', label: '藏青金', main: '#183053', soft: '#F5F8FB', tint: '#E0E8F3', line: '#CAAD71', mark: '#F3E0B0' },
  { id: 'violet', label: '葡萄紫', main: '#5F3F98', soft: '#F8F6FD', tint: '#E9E4F9', line: '#BFB3DD', mark: '#F8E8AB' },
  { id: 'rose', label: '胭脂红', main: '#A6344C', soft: '#FDF5F6', tint: '#FAE0E3', line: '#DEABB2', mark: '#FBE6B3' },
  { id: 'amber', label: '琥珀', main: '#9D6311', soft: '#FAF7F2', tint: '#F2E5D3', line: '#CFB791', mark: '#CEE9FD' },
  { id: 'morandi', label: '莫兰迪', main: '#7D6560', soft: '#FAF7F5', tint: '#ECE6E3', line: '#C4B8B2', mark: '#F1E4C3' },
  { id: 'forest', label: '松柏金', main: '#184731', soft: '#F5F8F6', tint: '#E0EAE2', line: '#CAAD71', mark: '#F3E0B0' },
  { id: 'petrol', label: '孔雀青', main: '#0A5765', soft: '#F4F8F9', tint: '#DAEBEE', line: '#A0C2C8', mark: '#FBE7AB' },
  { id: 'mist', label: '雾霾蓝', main: '#4B6D8A', soft: '#F5F8FA', tint: '#DFE9F0', line: '#AABECC', mark: '#F9E7B7' },
  { id: 'matcha', label: '橄榄绿', main: '#596B3A', soft: '#F7F8F4', tint: '#E6E9DB', line: '#B9BEA3', mark: '#FDE4BB' },
  { id: 'cocoa', label: '可可棕', main: '#603F2C', soft: '#F9F7F5', tint: '#EEE5DF', line: '#C8B7A9', mark: '#F8E3B0' },
  { id: 'dusty', label: '豆沙粉', main: '#9D5C61', soft: '#FBF6F6', tint: '#F5E2E2', line: '#D5B0AF', mark: '#F9E6BF' },
]

export const NEWSPIC_PALETTE_IDS = NEWSPIC_PALETTES.map(item => item.id)

export function newspicPalette(paletteId) {
  return NEWSPIC_PALETTES.find(item => item.id === paletteId) ?? NEWSPIC_PALETTES[0]
}

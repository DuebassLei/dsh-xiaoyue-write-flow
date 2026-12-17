// 内置插图风格的缩略图。技能页「插图风格」卡片与封面风格卡片一样，用缩略图展示内置风格。
function svg(body) {
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90">${body}</svg>`,
  )}`
}

function frame(background, body) {
  return svg(`<rect width="160" height="90" fill="${background}"/>${body}`)
}

export const inlineStylePreviews = {
  notebook: frame('#F7F4EC', `
    <g stroke="#D9D3C4" stroke-width="1">
      <path d="M0 18h160M0 36h160M0 54h160M0 72h160"/>
      <path d="M28 0v90"/>
    </g>
    <path d="M42 28h34M42 40h48M42 52h28" stroke="#1F1F1F" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M96 34h28" stroke="#2F8F4E" stroke-width="2" stroke-linecap="round"/>
    <rect x="108" y="46" width="28" height="16" fill="none" stroke="#C4473A" stroke-width="1.6" rx="2"/>
  `),
  infographic: frame('#FFF8F0', `
    <rect x="16" y="18" width="40" height="54" rx="4" fill="#F3E4D4"/>
    <rect x="64" y="18" width="40" height="54" rx="4" fill="#E8D4C4"/>
    <rect x="112" y="18" width="32" height="54" rx="4" fill="#6B2C2C"/>
    <rect x="24" y="28" width="18" height="6" rx="2" fill="#6B2C2C"/>
    <rect x="72" y="28" width="18" height="6" rx="2" fill="#6B2C2C"/>
    <rect x="120" y="28" width="16" height="6" rx="2" fill="#FFF8F0"/>
  `),
  'cartoon-infographic': frame('#F5F0E8', `
    <rect x="14" y="20" width="62" height="50" rx="12" fill="#E4EFE4" stroke="#1F1F1F" stroke-width="1.6"/>
    <rect x="86" y="20" width="60" height="50" rx="12" fill="#F6E2D2" stroke="#1F1F1F" stroke-width="1.6"/>
    <path d="M76 45h10" stroke="#1F1F1F" stroke-width="1.6" stroke-linecap="round"/>
    <circle cx="40" cy="40" r="8" fill="#C9D8EA" stroke="#1F1F1F" stroke-width="1.4"/>
    <circle cx="112" cy="40" r="8" fill="#E7D7F0" stroke="#1F1F1F" stroke-width="1.4"/>
  `),
  'cozy-handdrawn': frame('#FBF6EE', `
    <rect x="14" y="16" width="132" height="58" rx="16" fill="#F4E7D6" stroke="#2A2A2A" stroke-width="1.5"/>
    <rect x="26" y="28" width="48" height="34" rx="10" fill="#D9E8F2" stroke="#2A2A2A" stroke-width="1.3"/>
    <rect x="84" y="28" width="48" height="34" rx="10" fill="#F3D4C8" stroke="#2A2A2A" stroke-width="1.3"/>
    <circle cx="42" cy="42" r="5" fill="#C9E4D4"/>
    <circle cx="104" cy="42" r="5" fill="#E4D4F0"/>
  `),
  'saas-flat': frame('#F8F9FC', `
    <rect x="14" y="16" width="40" height="58" rx="10" fill="#FFFFFF"/>
    <rect x="60" y="16" width="40" height="58" rx="10" fill="#FFFFFF"/>
    <rect x="106" y="16" width="40" height="58" rx="10" fill="#EEF2FF"/>
    <rect x="22" y="26" width="18" height="5" rx="2.5" fill="#4F6BED"/>
    <rect x="68" y="26" width="18" height="5" rx="2.5" fill="#7C8CF8"/>
    <rect x="114" y="26" width="18" height="5" rx="2.5" fill="#4F6BED"/>
    <rect x="22" y="40" width="24" height="4" rx="2" fill="#E6E9F2"/>
    <rect x="68" y="40" width="24" height="4" rx="2" fill="#E6E9F2"/>
    <rect x="114" y="40" width="24" height="4" rx="2" fill="#D9E0FF"/>
  `),
  'tech-doodle': frame('#FDF9F4', `
    <path d="M22 30h46M22 42h58M22 54h36" stroke="#2B2B2B" stroke-width="1.4" stroke-linecap="round"/>
    <rect x="92" y="26" width="42" height="22" rx="4" fill="#F3E2C8" fill-opacity="0.8" stroke="#2B2B2B" stroke-width="1.2"/>
    <rect x="92" y="52" width="34" height="12" rx="3" fill="#D9E4F2" fill-opacity="0.9"/>
    <circle cx="132" cy="72" r="5" fill="none" stroke="#B7B7B7" stroke-width="1.2"/>
    <path d="M128 64c2-6 8-8 12-6" fill="none" stroke="#C8C8C8" stroke-width="1"/>
  `),
  'whiteboard-sketch': frame('#F7F2EA', `
    <rect x="18" y="18" width="54" height="28" rx="8" fill="#F7DCC8" stroke="#1F1F1F" stroke-width="1.5"/>
    <rect x="90" y="18" width="52" height="28" rx="8" fill="#D7E4F4" stroke="#1F1F1F" stroke-width="1.5"/>
    <path d="M72 32h18" stroke="#1F1F1F" stroke-width="1.5" stroke-linecap="round"/>
    <circle cx="36" cy="64" r="7" fill="none" stroke="#1F1F1F" stroke-width="1.4"/>
    <path d="M36 71v10M30 78h12" stroke="#1F1F1F" stroke-width="1.4" stroke-linecap="round"/>
    <path d="M96 58h34" stroke="#1F1F1F" stroke-width="1.3" stroke-linecap="round"/>
  `),
}

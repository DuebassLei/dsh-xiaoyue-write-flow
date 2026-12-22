import React from 'react'

export function StyleTemplateThumbnail({ id }) {
  switch (id) {
    case 'archive':
      return <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true"><rect width="90" height="120" fill="#101318" /><path d="M7 9h76M7 110h76" stroke="#5DD6FF" strokeWidth=".7" /><text x="7" y="18" fill="#5DD6FF" fontSize="5" fontFamily="monospace">CASE FILE / 07</text><text x="7" y="42" fill="#F8FAFC" fontSize="14" fontWeight="900" fontFamily="monospace">午夜</text><text x="7" y="56" fill="#F8FAFC" fontSize="14" fontWeight="900" fontFamily="monospace">档案</text><path d="M7 67h76M7 73h52M7 79h66" stroke="#44505C" strokeWidth="2" /><rect x="7" y="88" width="32" height="10" fill="#F28C38" /><text x="10" y="95" fill="#101318" fontSize="4" fontFamily="monospace">EVIDENCE</text><circle cx="76" cy="91" r="7" fill="none" stroke="#5DD6FF" /></svg>
    case 'soft-editorial':
      return <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true"><rect width="90" height="120" fill="#F7F1E8" /><path d="M7 8h76M7 112h76" stroke="#3C302A" strokeWidth=".6" /><text x="7" y="16" fill="#8E3B32" fontSize="4" fontFamily="Georgia,serif">THE SLOW REVIEW</text><text x="7" y="43" fill="#29221E" fontSize="15" fontFamily="Georgia,serif">米白</text><text x="7" y="58" fill="#29221E" fontSize="15" fontFamily="Georgia,serif">杂志</text><path d="M7 67h76M7 82h35M48 82h35M7 87h31M48 87h29M7 97h76" stroke="#A99A8C" strokeWidth="1.2" /><path d="M7 74h22" stroke="#8E3B32" strokeWidth="2" /></svg>
    case 'urban-poster':
      return <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true"><rect width="90" height="120" fill="#F4F0E8" /><path d="M0 0h90v35H0z" fill="#D91E5B" /><path d="M51 35h39v60H51z" fill="#2457D6" /><text x="6" y="20" fill="#FFF" fontSize="12" fontWeight="900">CITY</text><text x="7" y="52" fill="#171717" fontSize="18" fontWeight="900">画报</text><path d="M7 63h34v7H7zM7 75h27v4H7z" fill="#171717" /><circle cx="72" cy="66" r="13" fill="#F4D35E" /><path d="M7 101h76" stroke="#171717" strokeWidth="3" /><text x="7" y="111" fontSize="4" fontFamily="monospace">URBAN / ISSUE 04</text></svg>
    case 'field-journal':
      return <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true"><rect width="90" height="120" fill="#F2F0E7" /><path d="M7 9h76M7 111h76" stroke="#356B4A" strokeWidth=".7" /><text x="7" y="18" fill="#356B4A" fontSize="4" fontFamily="serif">FIELD JOURNAL</text><path d="M45 27c-12 14-12 34 0 48M45 43c-9-3-16-1-22 5M45 52c10-5 17-3 23 4" fill="none" stroke="#356B4A" strokeWidth="1.2" /><circle cx="45" cy="27" r="3" fill="#B27A3D" /><path d="M7 83h76M7 90h49M7 97h62" stroke="#827D6E" strokeWidth="1.4" /><text x="7" y="106" fill="#B27A3D" fontSize="4" fontFamily="serif">SPECIMEN / 01</text></svg>
    case 'swiss':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#FAFAFA" />
          <path d="M6 6h78v1.5H6z M6 57h78v1H6z" fill="#141414" />
          <text x="6" y="14" fontSize="4" fontWeight="800" letterSpacing=".5">SWISS GRID</text>
          <text x="76" y="14" fontSize="5" fontWeight="900" textAnchor="middle">03</text>
          <path d="M80 9C74 7 66 11 69 15S86 15 83 11Q81 8 74 10" fill="none" stroke="#E03131" strokeWidth=".85" />
          <path d="M6 34l63-4 1 10-64 3z" fill="#FFDF42" />
          <text x="5" y="40" fontFamily="Arial, sans-serif" fontWeight="900" letterSpacing="-1.6" fontSize="25" fill="#131313">3.5×</text>
          <path d="M6 47h69v5H6z" fill="#131313" />
          {[6, 47].map(x => (
            <g key={x} transform={`translate(${x} 70)`}>
              <path d="M0 0h37" stroke="#181818" strokeWidth=".5" />
              <path d="M0 4h25v3H0z" fill="#131313" />
              <path d="M0 12h35M0 16h29" stroke="#646464" strokeWidth="2" />
            </g>
          ))}
          <path d="M7 97v9" stroke="#E03131" strokeWidth="2" />
          <path d="M11 99h55v2H11z M11 103h36v2H11z" fill="#181818" />
          <path d="M6 113h78" stroke="#181818" strokeWidth=".5" />
        </svg>
      )
    case 'newyorker':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#FBF9F4" />
          <path d="M6 6h78M6 19h78M6 55h78M6 110h78" stroke="#25201C" strokeWidth=".7" />
          <text x="45" y="16" textAnchor="middle" fontSize="8.4" fontWeight="900" fontFamily="Georgia, serif" fill="#211F1A">THE DISPATCH</text>
          <path d="M6 25h18" stroke="#AF442B" strokeWidth="2" />
          <path d="M6 30h77v7H6z M6 40h60v7H6z" fill="#211F1A" />
          <path d="M45 55v37M6 97h78M6 99h78" stroke="#938A7D" strokeWidth=".45" />
          <text x="5" y="73" fontSize="18" fontFamily="Georgia, serif" fontWeight="900" fill="#211F1A">T</text>
          {[61, 66, 71, 76, 81, 86, 91].map((y, i) => (
            <path key={y} d={`M${i < 3 ? 20 : 6} ${y}H${i === 6 ? 31 : 41} M49 ${y}H${i === 5 ? 73 : 84}`} stroke="#504A43" strokeWidth="1.8" />
          ))}
          <path d="M6 104h46" stroke="#AF442B" strokeWidth="2.4" />
          <rect x="80" y="112" width="4" height="4" fill="#211F1A" />
        </svg>
      )
    case 'monocle':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#FAF6EE" />
          <text x="6" y="9" fontFamily="Georgia, serif" fontSize="4.6" letterSpacing="1" fill="#42362C">JOURNAL</text>
          <path d="M6 12H84M6 111H84" stroke="#887760" strokeWidth=".4" />
          <text x="84" y="35" textAnchor="end" fontFamily="Georgia, serif" fontSize="21" fill="#D8CFC3">02</text>
          <g fill="#282219" fontSize="10" fontWeight="700" fontFamily="Songti SC, serif">
            <text x="6" y="28">日常的</text>
            <text x="6" y="41">小观察</text>
          </g>
          <path d="M6 47h32" stroke="#8C5A2B" strokeWidth="1.6" />
          <path d="M12 60v29" stroke="#D8CFC3" strokeWidth=".6" />
          <text transform="translate(7 60) rotate(90)" fontSize="4" letterSpacing=".7" fill="#8C5A2B">NOTES</text>
          {[60, 78].map(y => (
            <g key={y} transform={`translate(16 ${y})`}>
              <path d="M0 0h68" stroke="#C4B5A5" strokeWidth=".45" />
              <path d="M0 5h14" stroke="#8C5A2B" strokeWidth="2" />
              <path d="M21 5h47M21 9h41M21 13h33" stroke="#504A42" strokeWidth="1.6" />
            </g>
          ))}
          <path d="M16 102h43" stroke="#282219" strokeWidth="2.2" />
        </svg>
      )
    case 'manual':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#F1F0EB" />
          <rect x="6" y="6" width="18" height="7" fill="#14181D" />
          <text x="15" y="11" fontSize="4.5" textAnchor="middle" fill="white" fontWeight="700" fontFamily="monospace">UNIT</text>
          <path d="M28 9h19" stroke="#14181D" strokeWidth="2" />
          {[66, 71, 76, 81].map(x => <path key={x} d={`M${x} 6l-3 7`} stroke="#EA580C" strokeWidth="2.7" />)}
          <path d="M6 16H84M6 111H84" stroke="#14181D" strokeWidth=".7" />
          <text x="5" y="38" fill="#EA580C" fontFamily="monospace" letterSpacing="-1" fontSize="22" fontWeight="900">01</text>
          <path d="M34 23h50v5H34z M34 31h38v5H34z" fill="#14181D" />
          <rect x="6" y="50" width="78" height="40" fill="none" stroke="#14181D" strokeWidth=".8" />
          <path d="M27 50v40M6 63h78M6 76h78" stroke="#14181D" strokeWidth=".55" />
          {[56, 69, 82].map(y => (
            <g key={y} transform={`translate(10 ${y})`}>
              <path d="M0 0h12" stroke="#14181D" strokeWidth="2.6" />
              <path d="M21 -1h46M21 3h35" stroke="#52555A" strokeWidth="1.7" />
            </g>
          ))}
          <path d="M6 97h78" stroke="#14181D" strokeDasharray="2 1.4" strokeWidth=".7" />
          <path d="M6 101h4v4H6z" fill="#EA580C" />
          <path d="M13 103h54" stroke="#14181D" strokeWidth="2.5" />
        </svg>
      )
    case 'notebook':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#FCF9F0" />
          {Array.from({ length: 12 }, (_, i) => <path key={i} d={`M0 ${11 + 9 * i}h90`} stroke="#DCD6C9" strokeWidth=".5" />)}
          <path d="M14 0v120" stroke="#D99181" strokeWidth=".9" />
          {[14, 37, 60, 83, 106].map(y => <circle key={y} cx="6" cy={y} r="2.2" fill="#DFD9CF" />)}
          <text x="20" y="10" fontSize="4" fontWeight="700" fontFamily="monospace" fill="#605A50">FIELD NOTES</text>
          <path d="M19 31l43-1" stroke="#F7DB7B" strokeWidth="6" />
          <path d="M20 16h61v6H20z M20 26h43v6H20z" fill="#282627" />
          <path d="M59 24C41 22 35 36 53 35S74 22 54 23" fill="none" stroke="#C83E31" strokeWidth="1.1" />
          {[45, 54, 63].map(y => (
            <g key={y} transform={`translate(20 ${y})`}>
              <path d="M0 -2l2 2 4-5" stroke="#C83E31" fill="none" strokeWidth="1.2" />
              <path d="M10 -2h45" stroke="#42403D" strokeWidth="2.2" />
            </g>
          ))}
          <g transform="rotate(-3 51 87)">
            <rect x="20" y="75" width="61" height="25" fill="#F6E5DD" />
            <rect x="39" y="72" width="22" height="6" fill="#E4D4AD" opacity=".8" />
            <path d="M25 84h30" stroke="#AE382B" strokeWidth="3" />
            <path d="M25 90h48M25 95h37" stroke="#594641" strokeWidth="2" />
          </g>
        </svg>
      )
    case 'tech':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#F3F6FB" />
          <path d="M7 6h5l-1 2H6z M14 6h13v2H14z" fill="#2563EB" />
          <path d="M6 10H84M6 112H84" stroke="#0F172A" strokeWidth=".55" />
          <text x="84" y="8" textAnchor="end" fontFamily="monospace" fontSize="4">01 / 08</text>
          <path d="M6 18h71v8H6z M6 29h51v8H6z" fill="#0F172A" />
          <path d="M6 42h38v3H6z" fill="#2563EB" />
          <rect x="6" y="53" width="78" height="41" rx=".6" fill="#0F172A" />
          <text x="10" y="61" fill="#BCD6FF" fontFamily="monospace" fontSize="5">›_ NOTES</text>
          <path d="M64 59h16" stroke="#93C5FD" strokeWidth="2" strokeDasharray=".5 1.5" />
          {[66, 75, 84].map(y => (
            <g key={y} transform={`translate(10 ${y})`}>
              <path d="M0 0h70" stroke="#334155" strokeWidth=".5" />
              <path d="M0 4h13" stroke="#93C5FD" strokeWidth="2.4" />
              <path d={y === 75 ? 'M19 4h38' : 'M19 4h50'} stroke="#F8FAFC" strokeWidth="2.4" />
            </g>
          ))}
          <path d="M7 101v6" stroke="#2563EB" strokeWidth="2" />
          <path d="M11 104h53" stroke="#0F172A" strokeWidth="3" />
        </svg>
      )
    case 'editorial':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#FAF7F2" />
          <path d="M6 10H84M6 110H84" stroke="#35291F" strokeWidth=".5" />
          <text x="6" y="8" fontFamily="Georgia, serif" fontSize="5" letterSpacing=".75" fill="#AD4726">FEATURE</text>
          <text x="84" y="8" textAnchor="end" fontFamily="Georgia, serif" fontSize="4">01 / 08</text>
          <text x="5" y="47" fontSize="35" fontFamily="Georgia, serif" fill="#C85A32">“</text>
          <path d="M6 39h75v7H6z M6 49h54v7H6z" fill="#2A221D" />
          <path d="M6 62h36v3H6z" fill="#C85A32" />
          <path d="M6 75H84M6 87H84" stroke="#BBAFA3" strokeWidth=".45" />
          <path d="M6 80h16M6 92h12" stroke="#35291F" strokeWidth="2.8" />
          <path d="M34 80h48M34 84h33M34 92h43M34 96h36" stroke="#83756B" strokeWidth="1.8" />
          <path d="M34 103h50" stroke="#C85A32" />
        </svg>
      )
    case 'shanshui':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#F6FAF7" />
          <path d="M8 10h15m3 0h7M8 106h31m3 0h12" stroke="#789C91" strokeWidth="1.3" />
          <text x="7" y="28" fontFamily="Songti SC,serif" fontSize="12" fontWeight="700" fill="#153D34">青绿山水</text>
          <text x="8" y="40" fontFamily="Songti SC,serif" fontSize="7" letterSpacing="2" fill="#087B61">数字长卷</text>
          <circle cx="70" cy="39" r="7" fill="#C64D38" />
          <path d="M0 65L18 51 30 61 47 42 74 67 90 54V98H0Z" fill="#C9E6DE" />
          <path d="M0 73L11 62 24 71 42 56 64 75 80 61 90 68V98H0Z" fill="#84BBAA" />
          <path d="M0 98V77L21 69 39 81 62 76 90 70V98Z" fill="#247B68" />
          <path d="M49 62Q65 69 46 77T68 98H27Q19 85 43 76T49 62" fill="#F6FAF7" />
          <path d="M38 89h12l-3 2h-6zM44 88v-8l-5 8z" fill="#AC402C" />
        </svg>
      )
    case 'alpine':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#F4EEDF" />
          <circle cx="7" cy="6" r="1.4" stroke="#D94826" fill="none" />
          <path d="M11 6h18M72 6h12" stroke="#18283E" strokeWidth="1.4" />
          <path d="M6 15h37v5H6z M6 23h57v8H6z" fill="#18283E" />
          <path d="M6 37h28" stroke="#D94826" strokeWidth="1.3" />
          <path d="M0 80 14 65 25 69 38 54 47 61 59 48 80 57V120H0Z" fill="#C6BEB3" />
          <path d="M0 90 22 70 40 77 58 53 75 47 90 27V120H0Z" fill="#0E1B38" />
          <path d="M58 53 75 47 65 71 41 90ZM90 27V69L75 47Z" fill="#25314A" />
          <path d="M17 75l5-5 6 2-4 1 1 3-3-2-2 2z M53 60l5-7 9-3-6 6v3l-3-3-2 3z M84 35l6-8v10l-2-4-2 3z" fill="#F4EEDF" />
          <path d="M0 68l90-29M51 52v5" stroke="#D94826" fill="none" />
          <rect x="46" y="56" width="10" height="7" rx="1.5" fill="#D94826" />
          <path d="M47 58h3v2h-3z M52 58h3v2h-3z" fill="#F4EEDF" />
          <path d="M6 99h53M6 104h39M6 114h30" stroke="#F4EEDF" strokeWidth="1.7" />
          <path d="M6 109h78" stroke="#F4EEDF" strokeWidth=".4" />
        </svg>
      )
    case 'vinyl':
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#111015" />
          <circle cx="82" cy="33" r="30" fill="#1B191E" stroke="#67616C" />
          {[12, 15, 18, 21, 24, 27].map(r => <circle key={r} cx="82" cy="33" r={r} fill="none" stroke="#49434F" strokeWidth=".55" />)}
          <circle cx="82" cy="33" r="10" fill="#E11D48" />
          <circle cx="82" cy="33" r="2.4" fill="#111015" />
          <g transform="rotate(-4 20 13)">
            <rect x="6" y="8" width="26" height="9" fill="#E11D48" />
            <text x="9" y="14" fontSize="5" fontWeight="900" fill="#FFF">SIDE A</text>
          </g>
          <path d="M6 26h42v8H6z M6 38h34v8H6z M6 50h24v8H6z" fill="#FFF" />
          <path d="M6 73l78-4" stroke="#E11D48" strokeWidth="9" />
          {[87, 98, 109].map((y, i) => (
            <g key={y} transform={`translate(6 ${y})`}>
              <path d="M0 -4h78" stroke="#544D5A" strokeWidth=".5" />
              <text y="3" fontSize="5" fontFamily="monospace" fontWeight="900" fill="#FF466A">0{i + 1}</text>
              <path d={i === 1 ? 'M12 1h61' : 'M12 1h45'} stroke="#F2EEF5" strokeWidth="2.6" />
            </g>
          ))}
        </svg>
      )
    default:
      return (
        <svg viewBox="0 0 90 120" className="ws-style-thumb-svg" aria-hidden="true">
          <rect width="90" height="120" fill="#F7FAF8" />
          <path d="M10 14h70M10 106h70" stroke="#CBD5D1" strokeWidth=".6" />
          <circle cx="45" cy="52" r="21" fill="none" stroke="#0F766E" strokeWidth="1" strokeDasharray="2.5 2.5" opacity=".45" />
          <path d="M45 35l4 13 13 4-13 4-4 13-4-13-13-4 13-4z" fill="#0F766E" opacity=".88" />
          <circle cx="63" cy="36" r="3" fill="#D97706" opacity=".8" />
          <text x="45" y="88" textAnchor="middle" fontSize="8" fontWeight="600" fill="#1E293B">智能匹配</text>
          <text x="45" y="98" textAnchor="middle" fontSize="5.2" fill="#64748B">按主题定制版式</text>
        </svg>
      )
  }
}

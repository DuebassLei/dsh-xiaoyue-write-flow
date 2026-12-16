export const alpineCss = `.xhs-artboard:has(.ap-layout) {
  padding: 0;
  background: var(--alpine-sky);
  --alpine-sky: var(--xhs-bg);
  --alpine-blue: var(--xhs-dark);
  --alpine-far: color-mix(in srgb, var(--xhs-accent) 42%, var(--xhs-dark));
  --alpine-rail: var(--xhs-accent);
  --cable-red: var(--xhs-accent);
  font-family: var(--xhs-font);
}
:where(.xhs-artboard:has(.ap-layout)) .ap-sky { background: var(--alpine-sky); }
:where(.xhs-artboard:has(.ap-layout)) .ap-station { display: inline-flex; align-items: center; gap: 10px; font-weight: 800; color: var(--cable-red); }
:where(.xhs-artboard:has(.ap-layout)) .ap-station::before { content: ""; width: 16px; height: 16px; border: 4px solid var(--cable-red); border-radius: 50%; background: var(--alpine-sky); flex: none; }
:where(.xhs-artboard:has(.ap-layout)) .ap-hairline { border: 0; border-top: 1px solid var(--xhs-line); margin: 0; }
:where(.xhs-artboard:has(.ap-layout)) .ap-heavy { font-weight: 900; letter-spacing: 0.02em; color: var(--xhs-ink); }
:where(.xhs-artboard:has(.ap-layout)) .ap-contour { position: absolute; border: 1px solid color-mix(in srgb, var(--alpine-sky) 30%, transparent); border-radius: 50%; pointer-events: none; }
:where(.xhs-artboard:has(.ap-layout)) .ap-tag { font-size: 19px; letter-spacing: 0.18em; color: var(--xhs-ink3); text-transform: uppercase; }
:where(.xhs-artboard:has(.ap-layout)) .cd-shot-window { border: 2.5px solid var(--xhs-ink); box-shadow: 6px 6px 0 var(--alpine-blue); background: var(--xhs-card); overflow: hidden; border-radius: 6px; }
:where(.xhs-artboard:has(.ap-layout)) .cd-shot-window img { display: block; width: 100%; height: auto; max-height: 440px; object-fit: contain; background: var(--xhs-card); }
:where(.xhs-artboard:has(.ap-layout)) .p1-scene { position: relative; flex: 1; width: 100%; height: 100%; overflow: hidden; }
:where(.xhs-artboard:has(.ap-layout)) .p1-scene svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
:where(.xhs-artboard:has(.ap-layout)) .p1-head { position: absolute; top: 56px; left: 64px; right: 64px; display: flex; justify-content: space-between; align-items: center; gap: 16px; z-index: 3; }
:where(.xhs-artboard:has(.ap-layout)) .p1-badge { display: inline-flex; align-items: center; gap: 12px; font-size: 21px; font-weight: 800; letter-spacing: 0.14em; color: var(--xhs-ink); }
:where(.xhs-artboard:has(.ap-layout)) .p1-badge::before { content: ""; width: 16px; height: 16px; border: 4px solid var(--cable-red); border-radius: 50%; background: var(--alpine-sky); }
:where(.xhs-artboard:has(.ap-layout)) .p1-no { font: 700 20px/1.3 var(--xhs-mono); letter-spacing: 0.1em; color: var(--xhs-ink2); font-weight: 700; white-space: nowrap; }
:where(.xhs-artboard:has(.ap-layout)) .p1-hero { position: absolute; top: 140px; left: 64px; right: 64px; max-width: 816px; max-height: 440px; overflow: hidden; z-index: 3; display: flex; flex-direction: column; gap: 18px; }
:where(.xhs-artboard:has(.ap-layout)) .p1-kicker { font-size: 20px; letter-spacing: 0.18em; color: var(--xhs-ink2); font-weight: 700; }
:where(.xhs-artboard:has(.ap-layout)) .p1-title { margin: 0; overflow-wrap: anywhere; font-weight: 900; color: var(--xhs-ink); letter-spacing: 0.02em; }
:where(.xhs-artboard:has(.ap-layout)) .p1-title .t1 { display: block; font-size: 48px; line-height: 1.2; }
:where(.xhs-artboard:has(.ap-layout)) .p1-title .t2 { display: block; font-size: 88px; line-height: 1.14; margin-top: 6px; }
:where(.xhs-artboard:has(.ap-layout)) .p1-accent { max-width: 680px; font-size: 30px; font-weight: 900; color: var(--xhs-ink); }
:where(.xhs-artboard:has(.ap-layout)) .p1-accent u { text-decoration: none; background: linear-gradient(transparent 62%, var(--xhs-tint) 62%, var(--xhs-tint) 92%, transparent 92%); border-bottom: 5px solid var(--cable-red); padding-bottom: 2px; }
:where(.xhs-artboard:has(.ap-layout)) .p1-station-label { position: absolute; left: 64px; top: 736px; width: fit-content; max-width: 520px; display: inline-flex; align-items: center; padding: 6px 16px; border-radius: 999px; background: var(--alpine-sky); font-size: 19px; font-weight: 800; color: var(--cable-red); letter-spacing: 0.08em; box-shadow: 0 6px 18px rgba(0,0,0,0.14); z-index: 3; }
:where(.xhs-artboard:has(.ap-layout)) .p1-foot { position: absolute; left: 0; right: 0; bottom: 0; z-index: 3; padding: 0 64px 52px; display: flex; flex-direction: column; gap: 22px; }
:where(.xhs-artboard:has(.ap-layout)) .p1-lines { display: flex; flex-direction: column; gap: 12px; }
:where(.xhs-artboard:has(.ap-layout)) .p1-line { display: flex; align-items: center; gap: 16px; font-size: 28px; line-height: 1.4; color: #FFFFFF; font-weight: 600; }
:where(.xhs-artboard:has(.ap-layout)) .p1-line i { width: 12px; height: 12px; border: 3px solid #FFFFFF; border-radius: 50%; flex: none; }
:where(.xhs-artboard:has(.ap-layout)) .p1-bottom { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-top: 1px solid rgba(255,255,255,0.32); padding-top: 22px; }
:where(.xhs-artboard:has(.ap-layout)) .p1-callout { font-size: 22px; font-weight: 800; color: #FFFFFF; }
:where(.xhs-artboard:has(.ap-layout)) .p1-tags { display: flex; gap: 10px; flex-wrap: wrap; }
:where(.xhs-artboard:has(.ap-layout)) .p1-tags span { font-size: 19px; font-weight: 700; color: #FFFFFF; border: 1px solid rgba(255,255,255,0.58); padding: 6px 14px; border-radius: 4px; }
:where(.xhs-artboard:has(.ap-layout)) .p2-head { padding: 52px 64px 0; flex: none; }
:where(.xhs-artboard:has(.ap-layout)) .p2-badge { margin-bottom: 16px; }
:where(.xhs-artboard:has(.ap-layout)) .p2-title { margin: 0; font-size: 56px; line-height: 1.16; }
:where(.xhs-artboard:has(.ap-layout)) .p2-sub { font-size: 23px; color: var(--xhs-ink2); margin: 12px 0 0; line-height: 1.45; }
:where(.xhs-artboard:has(.ap-layout)) .p2-pano { display: block; width: 100%; height: 240px; flex: none; background: var(--alpine-sky); margin-top: 14px; }
:where(.xhs-artboard:has(.ap-layout)) .p2-main { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 28px 64px 0; overflow: hidden; }
:where(.xhs-artboard:has(.ap-layout)) .p2-route { display: grid; grid-template-columns: minmax(0, 1fr) 330px; gap: 36px; align-items: start; flex: 1; min-height: 0; }
:where(.xhs-artboard:has(.ap-layout)) .p2-route:not(:has(.p2-shot)) { grid-template-columns: minmax(0, 1fr); }
:where(.xhs-artboard:has(.ap-layout)) .p2-rows { min-width: 0; display: flex; flex-direction: column; }
:where(.xhs-artboard:has(.ap-layout)) .p2-row { display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 6px 14px; align-items: baseline; padding: 18px 0; border-top: 1px solid var(--xhs-line); }
:where(.xhs-artboard:has(.ap-layout)) .p2-row:first-child { border-top: 0; padding-top: 4px; }
:where(.xhs-artboard:has(.ap-layout)) .p2-num { grid-column: 1; grid-row: 1; font-size: 20px; font-weight: 800; color: var(--cable-red); font-family: var(--xhs-mono); letter-spacing: .06em; }
:where(.xhs-artboard:has(.ap-layout)) .p2-name { grid-column: 2; grid-row: 1; font-size: 28px; font-weight: 900; color: var(--xhs-ink); line-height: 1.25; }
:where(.xhs-artboard:has(.ap-layout)) .p2-desc { grid-column: 2; grid-row: 2; font-size: 21px; line-height: 1.48; color: var(--xhs-ink2); margin: 0; text-align: left; }
:where(.xhs-artboard:has(.ap-layout)) .p2-shot { min-width: 0; }
:where(.xhs-artboard:has(.ap-layout)) .p2-shot img { max-height: 440px; object-fit: contain; }
:where(.xhs-artboard:has(.ap-layout)) .p2-cap { font-size: 19px; color: var(--xhs-ink3); margin: 12px 0 0; line-height: 1.4; }
:where(.xhs-artboard:has(.ap-layout)) .p2-foot { padding: 16px 64px 46px; flex: none; }
:where(.xhs-artboard:has(.ap-layout)) .p2-call { display: flex; align-items: center; gap: 16px; padding-top: 20px; font-size: 22px; font-weight: 800; color: var(--xhs-ink); }
:where(.xhs-artboard:has(.ap-layout)) .p3-head { flex-direction: row; display: flex; align-items: center; justify-content: space-between; padding: 52px 64px 0; flex: none; }
:where(.xhs-artboard:has(.ap-layout)) .p3-badge { display: inline-flex; align-items: center; gap: 10px; font-size: 20px; font-weight: 900; letter-spacing: .14em; color: var(--alpine-blue); }
:where(.xhs-artboard:has(.ap-layout)) .p3-badge::before { content: ""; width: 13px; height: 13px; border: 4px solid var(--cable-red); border-radius: 50%; background: var(--alpine-sky); flex: none; }
:where(.xhs-artboard:has(.ap-layout)) .p3-pageno { font-size: 20px; font-weight: 900; letter-spacing: .14em; color: var(--xhs-ink3); }
:where(.xhs-artboard:has(.ap-layout)) .p3-main { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 12px 64px 0; overflow: hidden; }
:where(.xhs-artboard:has(.ap-layout)) .p3-title { font-size: 58px; line-height: 1.15; margin: 8px 0 22px; }
:where(.xhs-artboard:has(.ap-layout)) .p3-shot { flex: none; max-height: 460px; }
:where(.xhs-artboard:has(.ap-layout)) .p3-shot img { width: 100%; height: auto; max-height: 454px; object-fit: contain; background: var(--xhs-card); }
:where(.xhs-artboard:has(.ap-layout)) .p3-cap { display: block; position: relative; padding-left: 24px; font-size: 22px; font-weight: 800; line-height: 1.48; color: var(--xhs-ink); margin: 16px 0 0; }
:where(.xhs-artboard:has(.ap-layout)) .p3-cap::before { content: ""; position: absolute; left: 0; top: 0.42em; width: 12px; height: 12px; background: var(--cable-red); }
:where(.xhs-artboard:has(.ap-layout)) .p3-route { margin-top: 26px; }
:where(.xhs-artboard:has(.ap-layout)) .p3-rail { position: relative; height: 50px; }
:where(.xhs-artboard:has(.ap-layout)) .p3-rail svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
:where(.xhs-artboard:has(.ap-layout)) .p3-dot { position: absolute; width: 18px; height: 18px; border: 4px solid var(--alpine-blue); border-radius: 50%; background: var(--alpine-sky); transform: translate(-50%,-50%); }
:where(.xhs-artboard:has(.ap-layout)) .p3-d1 { left: 16.67%; top: 77%; }
:where(.xhs-artboard:has(.ap-layout)) .p3-d2 { left: 50%; top: 52%; }
:where(.xhs-artboard:has(.ap-layout)) .p3-d3 { left: 83.33%; top: 26%; }
:where(.xhs-artboard:has(.ap-layout)) .p3-stations { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 28px; margin-top: 12px; }
:where(.xhs-artboard:has(.ap-layout)) .p3-st { min-width: 0; }
:where(.xhs-artboard:has(.ap-layout)) .p3-no { font-size: 18px; font-weight: 900; letter-spacing: .14em; color: var(--cable-red); font-family: var(--xhs-mono); }
:where(.xhs-artboard:has(.ap-layout)) .p3-st h3 { font-size: 25px; font-weight: 900; line-height: 1.28; color: var(--xhs-ink); margin: 4px 0 6px; }
:where(.xhs-artboard:has(.ap-layout)) .p3-st p { font-size: 20px; line-height: 1.46; color: var(--xhs-ink2); margin: 0; }
:where(.xhs-artboard:has(.ap-layout)) .p3-foot { padding: 14px 64px 44px; flex: none; }
:where(.xhs-artboard:has(.ap-layout)) .p3-footrow { display: flex; justify-content: space-between; align-items: baseline; padding: 16px 0 4px; }
:where(.xhs-artboard:has(.ap-layout)) .p3-footrow b { font-size: 23px; font-weight: 900; color: var(--xhs-ink); }
:where(.xhs-artboard:has(.ap-layout)) .p3-footrow span { font-size: 20px; font-weight: 900; letter-spacing: .14em; color: var(--xhs-ink3); }
:where(.xhs-artboard:has(.ap-layout)) .p4-wrap { display: flex; flex-direction: column; flex: 1; background: var(--alpine-sky); position: relative; overflow: hidden; }
:where(.xhs-artboard:has(.ap-layout)) .p4-top { padding: 56px 64px 0; }
:where(.xhs-artboard:has(.ap-layout)) .p4-route { display: flex; align-items: center; justify-content: space-between; }
:where(.xhs-artboard:has(.ap-layout)) .p4-km { font-size: 19px; letter-spacing: 0.14em; color: var(--xhs-ink3); font-family: var(--xhs-mono); }
:where(.xhs-artboard:has(.ap-layout)) .p4-hair { margin: 22px 0 0; }
:where(.xhs-artboard:has(.ap-layout)) .p4-main { flex: 1; display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); padding: 40px 64px 0; gap: 40px; }
:where(.xhs-artboard:has(.ap-layout)) .p4-left { min-width: 0; container-type: inline-size; display: flex; flex-direction: column; justify-content: center; }
:where(.xhs-artboard:has(.ap-layout)) .p4-lead { font-size: 25px; color: var(--xhs-ink2); margin: 0 0 18px; line-height: 1.5; }
:where(.xhs-artboard:has(.ap-layout)) .p4-big { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; margin: 6px 0 4px; }
:where(.xhs-artboard:has(.ap-layout)) .p4-big .n { max-width: 100%; white-space: nowrap; font-size: clamp(46px, 11cqi, 96px); font-weight: 900; line-height: 1; color: var(--xhs-ink); letter-spacing: -0.02em; }
:where(.xhs-artboard:has(.ap-layout)) .p4-big .n.from { color: var(--xhs-ink3); position: relative; }
:where(.xhs-artboard:has(.ap-layout)) .p4-big .n.from::after { content: ""; position: absolute; left: -4px; right: -4px; top: 52%; height: 8px; background: var(--cable-red); }
:where(.xhs-artboard:has(.ap-layout)) .p4-arrow { font-size: 44px; color: var(--cable-red); font-weight: 900; }
:where(.xhs-artboard:has(.ap-layout)) .p4-big .unit { font-size: 30px; font-weight: 800; color: var(--xhs-ink2); }
:where(.xhs-artboard:has(.ap-layout)) .p4-under { width: min(300px, 100%); height: 14px; margin: 4px 0 36px; }
:where(.xhs-artboard:has(.ap-layout)) .p4-rows { display: flex; flex-direction: column; }
:where(.xhs-artboard:has(.ap-layout)) .p4-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 20px; align-items: baseline; padding: 20px 0; border-top: 1px solid var(--xhs-line); }
:where(.xhs-artboard:has(.ap-layout)) .p4-row .k { font-size: 30px; font-weight: 900; color: var(--alpine-blue); line-height: 1.3; min-width: 0; }
:where(.xhs-artboard:has(.ap-layout)) .p4-row .k em { display: block; font-style: normal; font-size: 19px; color: var(--xhs-ink3); font-weight: 600; margin-top: 4px; }
:where(.xhs-artboard:has(.ap-layout)) .p4-row .v { font-size: 24px; line-height: 1.45; color: var(--xhs-ink); font-weight: 800; text-align: right; max-width: 280px; }
:where(.xhs-artboard:has(.ap-layout)) .p4-right { min-width: 0; display: flex; flex-direction: column; justify-content: flex-end; }
:where(.xhs-artboard:has(.ap-layout)) .p4-right svg { width: 100%; height: auto; max-height: 760px; display: block; }
:where(.xhs-artboard:has(.ap-layout)) .p4-footer { padding: 24px 64px 52px; display: flex; align-items: center; gap: 16px; border-top: 1px solid var(--xhs-line); margin: 0; }
:where(.xhs-artboard:has(.ap-layout)) .p4-foot-txt { font-size: 22px; line-height: 1.48; color: var(--xhs-ink); font-weight: 700; }
:where(.xhs-artboard:has(.ap-layout)) .p5-wrap { display: flex; flex-direction: column; flex: 1; position: relative; overflow: hidden; }
:where(.xhs-artboard:has(.ap-layout)) .p5-head { flex-direction: row; display: flex; align-items: center; justify-content: space-between; padding: 56px 64px 0; }
:where(.xhs-artboard:has(.ap-layout)) .p5-no { font-size: 112px; font-weight: 900; line-height: 1; color: transparent; -webkit-text-stroke: 2px var(--xhs-line); letter-spacing: -0.02em; }
:where(.xhs-artboard:has(.ap-layout)) .p5-main { flex: 1; display: flex; flex-direction: column; justify-content: center; padding: 16px 64px 0; position: relative; z-index: 2; }
:where(.xhs-artboard:has(.ap-layout)) .p5-qmark { font-size: 120px; font-weight: 900; line-height: .55; color: var(--cable-red); font-family: Georgia, serif; margin-bottom: 18px; }
:where(.xhs-artboard:has(.ap-layout)) .p5-quote { font-size: 40px; font-weight: 900; line-height: 1.4; color: var(--xhs-ink); letter-spacing: .01em; max-width: 880px; }
:where(.xhs-artboard:has(.ap-layout)) .p5-flip { margin-top: 14px; font-size: 62px; font-weight: 900; line-height: 1.15; color: var(--cable-red); letter-spacing: .04em; }
:where(.xhs-artboard:has(.ap-layout)) .p5-sub { margin-top: 22px; font-size: 24px; line-height: 1.55; color: var(--xhs-ink2); max-width: 800px; }
:where(.xhs-artboard:has(.ap-layout)) .p5-facts { display: flex; margin: 36px 64px 0; border-top: 1px solid var(--xhs-line); position: relative; z-index: 2; }
:where(.xhs-artboard:has(.ap-layout)) .p5-fact { flex: 1; padding: 22px 20px 0 0; }
:where(.xhs-artboard:has(.ap-layout)) .p5-fact + .p5-fact { border-left: 1px solid var(--xhs-line); padding-left: 20px; }
:where(.xhs-artboard:has(.ap-layout)) .p5-num { font-size: 48px; font-weight: 900; color: var(--xhs-ink); line-height: 1.05; font-family: var(--xhs-mono); }
:where(.xhs-artboard:has(.ap-layout)) .p5-num small { font-size: 22px; font-weight: 800; font-family: var(--xhs-font); }
:where(.xhs-artboard:has(.ap-layout)) .p5-lab { margin-top: 10px; font-size: 19px; color: var(--xhs-ink3); letter-spacing: .06em; }
:where(.xhs-artboard:has(.ap-layout)) .p5-foot { display: flex; align-items: center; gap: 14px; margin: 28px 64px 0; position: relative; z-index: 2; }
:where(.xhs-artboard:has(.ap-layout)) .p5-foot i { width: 14px; height: 14px; background: var(--cable-red); flex: none; }
:where(.xhs-artboard:has(.ap-layout)) .p5-foot span { font-size: 22px; font-weight: 800; color: var(--xhs-ink); line-height: 1.4; }
:where(.xhs-artboard:has(.ap-layout)) .p5-slope { position: relative; height: 340px; margin-top: 24px; flex: none; }
:where(.xhs-artboard:has(.ap-layout)) .p6-wrap { position: relative; flex: 1; display: flex; flex-direction: column; padding: 54px 64px 48px; overflow: hidden; }
:where(.xhs-artboard:has(.ap-layout)) .p6-mtn { position: absolute; left: 0; bottom: 0; width: 64%; height: 220px; background: var(--alpine-blue); clip-path: polygon(0 32%, 100% 100%, 0 100%); pointer-events: none; }
:where(.xhs-artboard:has(.ap-layout)) .p6-snow { position: absolute; left: 0; bottom: 0; width: 64%; height: 220px; background: var(--alpine-sky); clip-path: polygon(0 32%, 9% 58%, 0 68%); pointer-events: none; }
:where(.xhs-artboard:has(.ap-layout)) .p6-c1 { width: 340px; height: 340px; left: -140px; bottom: -180px; }
:where(.xhs-artboard:has(.ap-layout)) .p6-c2 { width: 190px; height: 190px; left: 130px; bottom: -100px; }
:where(.xhs-artboard:has(.ap-layout)) .p6-head { position: relative; z-index: 2; display: flex; flex-direction: column; gap: 20px; }
:where(.xhs-artboard:has(.ap-layout)) .p6-h { margin: 0; font-size: 60px; line-height: 1.18; font-weight: 900; letter-spacing: 0.02em; color: var(--xhs-ink); }
:where(.xhs-artboard:has(.ap-layout)) .p6-main { position: relative; z-index: 2; flex: 1; display: flex; flex-direction: column; }
:where(.xhs-artboard:has(.ap-layout)) .p6-cable { display: block; width: 100%; height: 120px; margin: 16px 0 4px; }
:where(.xhs-artboard:has(.ap-layout)) .p6-grid { flex: 1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 56px; align-content: space-evenly; }
:where(.xhs-artboard:has(.ap-layout)) .p6-item { border-top: 1px solid var(--xhs-line); padding: 26px 0 30px; min-width: 0; }
:where(.xhs-artboard:has(.ap-layout)) .p6-item:nth-child(even) { border-left: 1px solid var(--xhs-line); padding-left: 44px; }
:where(.xhs-artboard:has(.ap-layout)) .p6-num { font-family: var(--xhs-mono); font-size: 54px; font-weight: 800; line-height: 1; color: var(--alpine-blue); opacity: 0.28; }
:where(.xhs-artboard:has(.ap-layout)) .p6-t { margin: 12px 0 8px; font-size: 30px; font-weight: 900; color: var(--xhs-ink); }
:where(.xhs-artboard:has(.ap-layout)) .p6-d { margin: 0; font-size: 22px; line-height: 1.5; color: var(--xhs-ink2); }
:where(.xhs-artboard:has(.ap-layout)) .p6-d b { color: var(--cable-red); font-weight: 800; }
:where(.xhs-artboard:has(.ap-layout)) .p6-foot { position: relative; z-index: 2; display: flex; justify-content: space-between; align-items: center; font-size: 20px; color: var(--xhs-ink3); }
:where(.xhs-artboard:has(.ap-layout)) .p6-foot > :first-child { color: #FFFFFF; background: var(--alpine-blue); padding: 5px 12px; border-radius: 4px; }
:where(.xhs-artboard:has(.ap-layout)) .p6-next { display: inline-flex; align-items: center; gap: 10px; font-weight: 800; color: var(--cable-red); }
:where(.xhs-artboard:has(.ap-layout)) .p6-next::after { content: ""; width: 34px; height: 4px; background: var(--cable-red); }
:where(.xhs-artboard:has(.ap-layout)) .p7-wrap { position: relative; flex: 1; display: flex; flex-direction: column; overflow: hidden; background: var(--alpine-sky); padding: 0 64px 344px; }
:where(.xhs-artboard:has(.ap-layout)) .p7-mountain { position: absolute; left: 0; right: 0; bottom: 0; height: 320px; overflow: hidden; z-index: 0; pointer-events: none; }
:where(.xhs-artboard:has(.ap-layout)) .p7-mountain svg { display: block; width: 100%; height: auto; }
.p7-wrap .p7-mountain svg[viewBox="0 0 1080 470"] { margin-top: -20px; }
:where(.xhs-artboard:has(.ap-layout)) .p7-head { flex-direction: row; position: relative; z-index: 2; display: flex; align-items: center; justify-content: space-between; padding-top: 52px; flex: none; }
:where(.xhs-artboard:has(.ap-layout)) .p7-badge { display: inline-flex; align-items: center; gap: 12px; font-size: 21px; font-weight: 900; letter-spacing: .08em; color: var(--cable-red); }
:where(.xhs-artboard:has(.ap-layout)) .p7-badge::before { content: ""; width: 18px; height: 18px; border: 5px solid var(--cable-red); border-radius: 50%; background: var(--alpine-sky); }
:where(.xhs-artboard:has(.ap-layout)) .p7-page { font-size: 20px; letter-spacing: .18em; color: var(--xhs-ink3); }
:where(.xhs-artboard:has(.ap-layout)) .p7-main { position: relative; z-index: 2; flex: 1; display: flex; flex-direction: column; justify-content: flex-start; min-height: 0; overflow: hidden; }
:where(.xhs-artboard:has(.ap-layout)) .p7-kicker { font-size: 21px; letter-spacing: .22em; color: var(--xhs-ink3); margin: 28px 0 18px; }
:where(.xhs-artboard:has(.ap-layout)) .p7-title { margin: 0; max-width: 900px; font-size: 66px; line-height: 1.14; font-weight: 900; letter-spacing: .01em; color: var(--xhs-ink); }
:where(.xhs-artboard:has(.ap-layout)) .p7-title em { font-style: normal; color: var(--cable-red); position: relative; white-space: nowrap; }
:where(.xhs-artboard:has(.ap-layout)) .p7-title em::after { content: ""; position: absolute; left: 0; right: 0; bottom: 3px; height: 12px; background: var(--xhs-tint); z-index: -1; transform: skew(-8deg); }
:where(.xhs-artboard:has(.ap-layout)) .p7-sub { margin: 12px 0 14px; max-width: 880px; font-size: 30px; line-height: 1.5; color: var(--xhs-ink2); }
:where(.xhs-artboard:has(.ap-layout)) .p7-main .p7-list { display: flex; flex-direction: column; flex: 1 0 auto; border-top: 1px solid var(--xhs-line); }
:where(.xhs-artboard:has(.ap-layout)) .p7-list .p7-item { flex: 1 0 auto; display: grid; align-content: center; grid-template-columns: 64px minmax(0, 1fr); gap: 20px; align-items: baseline; padding: 14px 0; border-bottom: 1px solid var(--xhs-line); }
.p7-list .p7-item:last-child { border-bottom: none; }
:where(.xhs-artboard:has(.ap-layout)) .p7-item .p7-no { font-family: var(--xhs-mono); font-size: 29px; font-weight: 800; color: var(--cable-red); }
:where(.xhs-artboard:has(.ap-layout)) .p7-item .p7-txt { font-size: calc(38px * var(--xhs-scale, 1)); overflow-wrap: anywhere; line-height: 1.38; font-weight: 700; color: var(--xhs-ink); }
.p7-list:has(.p7-item:nth-child(5)) .p7-txt { font-size: calc(34px * var(--xhs-scale, 1)); }
.p7-main .p7-list:not(:has(.p7-item:nth-child(3))) { flex: none; margin-block: auto; }
.p7-list:not(:has(.p7-item:nth-child(3))) .p7-item { padding-block: 32px; }
:where(.xhs-artboard:has(.ap-layout)) .p7-foot { flex: none; position: relative; z-index: 2; display: flex; align-items: center; justify-content: space-between; gap: 24px; margin-top: 12px; margin-bottom: 24px; padding-top: 22px; border-top: 2px solid var(--xhs-ink); }
:where(.xhs-artboard:has(.ap-layout)) .p7-call { font-size: 24px; font-weight: 900; color: var(--xhs-ink); }
:where(.xhs-artboard:has(.ap-layout)) .p7-call b { color: var(--cable-red); }
:where(.xhs-artboard:has(.ap-layout)) .p7-end { display: flex; align-items: center; gap: 10px; font-size: 19px; color: var(--xhs-ink3); }
:where(.xhs-artboard:has(.ap-layout)) .p7-end i { width: 12px; height: 12px; border-radius: 50%; background: var(--cable-red); }
:where(.xhs-artboard:has(.ap-layout)) .p8-cmp { display: flex; flex-direction: column; flex: 1; background: var(--alpine-sky); padding: 52px 64px 44px; overflow: hidden; }
:where(.xhs-artboard:has(.ap-layout)) .p8-head { flex-direction: row; display: flex; align-items: center; justify-content: space-between; flex: none; }
:where(.xhs-artboard:has(.ap-layout)) .p8-main { flex: 1; min-height: 0; display: flex; flex-direction: column; padding-top: 18px; gap: 20px; }
:where(.xhs-artboard:has(.ap-layout)) .p8-title { margin: 0; font-size: 56px; line-height: 1.16; }
:where(.xhs-artboard:has(.ap-layout)) .p8-sub { margin: -6px 0 0; font-size: 22px; line-height: 1.48; color: var(--xhs-ink2); }
:where(.xhs-artboard:has(.ap-layout)) .p8-shot { flex: none; max-height: 400px; }
:where(.xhs-artboard:has(.ap-layout)) .p8-shot img { width: 100%; height: auto; max-height: 394px; object-fit: contain; background: var(--xhs-card); }
:where(.xhs-artboard:has(.ap-layout)) .p8-foot { flex: none; padding-top: 16px; }
:where(.xhs-artboard:has(.ap-layout)) .ap-cmp-col { border-top: 3px solid var(--alpine-blue); padding: 18px 0 0; min-width: 0; }
:where(.xhs-artboard:has(.ap-layout)) .ap-cmp-col.is-after { border-top-color: var(--cable-red); }
:where(.xhs-artboard:has(.ap-layout)) .ap-cmp-tag { display: inline-block; font-family: var(--xhs-mono); font-size: 16px; font-weight: 800; letter-spacing: .16em; color: var(--alpine-blue); margin-bottom: 8px; }
:where(.xhs-artboard:has(.ap-layout)) .ap-cmp-col.is-after .ap-cmp-tag { color: var(--cable-red); }
:where(.xhs-artboard:has(.ap-layout)) .ap-cmp-col h3 { margin: 0 0 10px; font-size: 28px; font-weight: 900; line-height: 1.28; color: var(--xhs-ink); }
:where(.xhs-artboard:has(.ap-layout)) .ap-cmp-col p { margin: 0; font-size: 21px; line-height: 1.5; color: var(--xhs-ink2); }
:where(.xhs-artboard:has(.ap-layout)) .ap-text-page { padding: 72px 64px; display: flex; flex-direction: column; justify-content: center; gap: 34px; flex: 1; }
.ap-text-page::before {
  content: ""; width: 192px; height: 16px; flex: none;
  background: radial-gradient(circle at 8px 8px, var(--alpine-blue) 5px, transparent 6px),
    radial-gradient(circle at 96px 8px, var(--alpine-blue) 5px, transparent 6px),
    radial-gradient(circle at 184px 8px, var(--alpine-blue) 5px, transparent 6px),
    linear-gradient(var(--alpine-rail), var(--alpine-rail)) center / 176px 3px no-repeat;
}
.ap-text-page h2 { margin: 0; font-size: 58px; line-height: 1.16; }
.ap-text-page ol { margin: 0; padding-left: 1.4em; font-size: 32px; display: flex; flex-direction: column; gap: 8px; }
.ap-text-page li, .ap-pair section { border-top: 2px solid var(--alpine-blue); padding: 22px 0; }
.ap-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 32px; font-size: 28px; }
`

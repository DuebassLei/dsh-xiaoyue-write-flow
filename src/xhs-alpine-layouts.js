import { alpineCoverSvg } from './xhs-alpine-cover.js'

// Reference geometry from the approved alpine railway deck. Text and image sources are slots.
export const alpineLayouts = {
  cover: {
    html: `<div class="ap-layout p1-scene">
${alpineCoverSvg}
<div class="p1-head">
<span class="p1-badge">{{文案}}</span>
<span class="p1-no">{{文案}}</span>
</div>
<div class="p1-hero">
<span class="p1-kicker">{{文案}}</span>
<h1 class="p1-title"><span class="t1">{{文案}}</span><span class="t2">{{文案}}</span></h1>
<div class="p1-accent"><u>{{文案}}</u></div>
</div>
<div class="p1-station-label">{{文案}}</div>
<div class="p1-foot">
<div class="p1-lines">
<div class="p1-line"><i></i>{{文案}}</div>
<div class="p1-line"><i></i>{{文案}}</div>
</div>
<div class="p1-bottom">
<span class="p1-callout">{{文案}}</span>
<span class="p1-tags"><span>{{文案}}</span><span>{{文案}}</span></span>
</div>
</div>
</div>`,
  },
  list: {
    html: `<div class="ap-layout cd-header p2-head">
  <div class="ap-tag p2-badge"><span class="ap-station">{{文案}}</span></div>
  <h1 class="ap-heavy p2-title">{{文案}}</h1>
  <p class="p2-sub">{{文案}}</p>
</div>
<svg class="p2-pano" viewBox="0 0 1080 500">
  <rect width="1080" height="500" fill="var(--alpine-sky)" />
  <path d="M0 500 L0 330 L260 150 L470 300 L730 60 L1080 250 L1080 500 Z" fill="var(--alpine-blue)" />
  <path d="M470 300 L730 60 L860 160 L1080 250 L1080 500 L640 500 Z" fill="var(--xhs-dark)" opacity="0.28" />
  <path d="M690 108 L730 60 L800 128 L768 152 L742 118 L716 152 Z" fill="var(--alpine-sky)" />
  <path d="M226 180 L260 150 L298 182 L276 196 L258 172 L238 198 Z" fill="var(--alpine-sky)" />
  <path d="M96 452 Q200 402 318 442" stroke="var(--alpine-sky)" stroke-opacity="0.35" stroke-width="2" fill="none" />
  <path d="M150 480 Q260 430 384 472" stroke="var(--alpine-sky)" stroke-opacity="0.25" stroke-width="2" fill="none" />
  <path d="M560 420 Q660 372 772 412" stroke="var(--alpine-sky)" stroke-opacity="0.3" stroke-width="2" fill="none" />
  <path d="M40 440 L1040 90" stroke="var(--alpine-rail)" stroke-width="5" fill="none" />
  <circle cx="40" cy="440" r="11" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="5" />
  <circle cx="180" cy="391" r="9" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="4" />
  <circle cx="520" cy="272" r="9" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="4" />
  <circle cx="860" cy="153" r="9" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="4" />
</svg>
<div class="cd-main p2-main">
  <div class="p2-route">
    <div class="p2-rows">
      <div class="p2-row"><span class="p2-num">{{文案}}</span><span class="p2-name">{{文案}}</span><span class="p2-desc">{{文案}}</span></div>
      <div class="p2-row"><span class="p2-num">{{文案}}</span><span class="p2-name">{{文案}}</span><span class="p2-desc">{{文案}}</span></div>
      <div class="p2-row"><span class="p2-num">{{文案}}</span><span class="p2-name">{{文案}}</span><span class="p2-desc">{{文案}}</span></div>
    </div>
    <div class="p2-shot">
      <div class="cd-shot-window" data-xhs-slot="image"><img class="cd-shot-img" src="{{图片地址}}" alt="{{图注}}" /></div>
      <p class="p2-cap">{{文案}}</p>
    </div>
  </div>
</div>
<div class="cd-footer p2-foot">
  <hr class="ap-hairline" />
  <div class="p2-call"><span class="ap-station">{{文案}}</span><span>{{文案}}</span></div>
</div>`,
  },
  steps: {
    html: `<div class="ap-layout cd-header p3-head">
  <span class="p3-badge">{{文案}}</span>
  <span class="p3-pageno">{{文案}}</span>
</div>
<div class="cd-main p3-main">
  <h1 class="ap-heavy p3-title">{{文案}}<br />{{文案}}</h1>
  <div class="p3-shot cd-shot-window" data-xhs-slot="image">
    <img class="cd-shot-img" src="{{图片地址}}" alt="{{图注}}" />
  </div>
  <p class="p3-cap">{{文案}}</p>
  <div class="p3-route">
    <div class="p3-rail">
      <svg viewBox="0 0 1000 56">
        <line x1="8" y1="50" x2="992" y2="8" stroke="var(--alpine-rail)" stroke-width="3" />
        <polygon points="992,6 966,2 973,17" fill="var(--alpine-rail)" />
      </svg>
      <i class="p3-dot p3-d1"></i><i class="p3-dot p3-d2"></i><i class="p3-dot p3-d3"></i>
    </div>
    <div class="p3-stations">
      <div class="p3-st">
        <span class="p3-no">{{文案}}</span>
        <h3>{{文案}}</h3>
        <p>{{文案}}</p>
      </div>
      <div class="p3-st">
        <span class="p3-no">{{文案}}</span>
        <h3>{{文案}}</h3>
        <p>{{文案}}</p>
      </div>
      <div class="p3-st">
        <span class="p3-no">{{文案}}</span>
        <h3>{{文案}}</h3>
        <p>{{文案}}</p>
      </div>
    </div>
  </div>
</div>
<div class="cd-footer p3-foot">
  <hr class="ap-hairline" />
  <div class="p3-footrow">
    <b>{{文案}}</b>
    <span>{{文案}}</span>
  </div>
</div>`,
  },
  metrics: {
    html: `<div class="ap-layout p4-wrap">
  <div class="p4-top">
    <div class="p4-route">
      <span class="ap-station" style="font-size:26px">{{文案}}</span>
      <span class="p4-km">{{文案}}</span>
    </div>
    <hr class="ap-hairline p4-hair" />
  </div>

  <div class="p4-main">
    <div class="p4-left">
      <p class="p4-lead">{{文案}}<strong style="color:var(--cable-red)">{{文案}}</strong>{{文案}}</p>
      <div class="p4-big">
        <span class="n from">{{文案}}</span>
        <span class="p4-arrow">{{文案}}</span>
        <span class="n">{{文案}}</span>
        <span class="unit">{{文案}}</span>
      </div>
      <svg class="p4-under" viewBox="0 0 300 14"><path d="M2 9 Q 75 2 150 8 T 298 6" fill="none" stroke="var(--alpine-rail)" stroke-width="5" stroke-linecap="round" /></svg>

      <div class="p4-rows">
        <div class="p4-row">
          <span class="k">{{文案}}<em>{{文案}}</em></span>
          <span class="v">{{文案}}</span>
        </div>
        <div class="p4-row">
          <span class="k">{{文案}}<em>{{文案}}</em></span>
          <span class="v">{{文案}}</span>
        </div>
        <div class="p4-row" style="border-bottom:1px solid var(--xhs-line)">
          <span class="k">{{文案}}<em>{{文案}}</em></span>
          <span class="v">{{文案}}</span>
        </div>
      </div>
    </div>

    <div class="p4-right">
      <svg viewBox="0 0 380 560" width="100%" style="display:block">

        <polygon points="0,560 380,120 380,560" fill="var(--alpine-blue)" />

        <polygon points="380,120 380,238 296,258 258,198 322,196" fill="var(--alpine-sky)" />

        <path d="M60 560 Q 150 430 250 380" fill="none" stroke="var(--alpine-sky)" stroke-opacity="0.3" stroke-width="2" />
        <path d="M140 560 Q 220 470 300 440" fill="none" stroke="var(--alpine-sky)" stroke-opacity="0.3" stroke-width="2" />

        <line x1="10" y1="500" x2="372" y2="150" stroke="var(--alpine-rail)" stroke-width="5" />

        <circle cx="210" cy="310" r="13" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="5" />

        </svg>
    </div>
  </div>

  <div class="p4-footer">
    <span class="ap-station" style="font-size:22px">{{文案}}</span>
    <span class="p4-foot-txt">{{文案}}</span>
  </div>
</div>`,
  },
  quote: {
    html: `<div class="ap-layout p5-wrap">
  <div class="cd-header p5-head">
    <span class="ap-station" style="font-size:24px">{{文案}}</span>
    <span class="p5-no">{{文案}}</span>
  </div>

  <div class="cd-main p5-main">
    <div class="p5-qmark">{{文案}}</div>
    <div class="p5-quote">{{文案}}</div>
    <div class="p5-flip">{{文案}}</div>
    <div class="p5-sub">{{文案}}</div>
  </div>

  <div class="p5-facts">
    <div class="p5-fact"><div class="p5-num">{{文案}}<small>{{文案}}</small></div><div class="p5-lab">{{文案}}</div></div>
    <div class="p5-fact"><div class="p5-num">{{文案}}<small>{{文案}}</small></div><div class="p5-lab">{{文案}}</div></div>
    <div class="p5-fact"><div class="p5-num">{{文案}}<small>{{文案}}</small></div><div class="p5-lab">{{文案}}</div></div>
  </div>

  <div class="p5-foot">
    <i></i><span>{{文案}}</span>
  </div>

  <div class="p5-slope">
    <svg width="1080" height="390" viewBox="0 0 1080 390" style="display:block">
      <polygon points="200,390 920,0 1080,0 1080,390" fill="var(--alpine-blue)" />
      <polygon points="920,0 1080,0 1080,58 866,120" fill="var(--alpine-sky)" />
      <path d="M660,390 Q716,264 856,162" fill="none" stroke="var(--alpine-sky)" stroke-opacity="0.3" stroke-width="2" />
      <path d="M780,390 Q830,292 940,208" fill="none" stroke="var(--alpine-sky)" stroke-opacity="0.22" stroke-width="2" />
      <line x1="0" y1="300" x2="1080" y2="66" stroke="var(--alpine-rail)" stroke-width="5" />

      <circle cx="606" cy="177" r="7" fill="var(--alpine-rail)" />
      <circle cx="200" cy="318" r="10" fill="none" stroke="var(--alpine-rail)" stroke-width="4" />
    </svg>
  </div>
</div>`,
  },
  grid: {
    html: `<div class="ap-layout p6-wrap">
<div class="p6-mtn"></div>
<div class="p6-snow"></div>
<div class="ap-contour p6-c1"></div>
<div class="ap-contour p6-c2"></div>

<div class="cd-header p6-head">
  <span class="ap-station">{{文案}}</span>
  <h1 class="p6-h">{{文案}}</h1>
</div>

<div class="cd-main p6-main">
  <svg class="p6-cable" viewBox="0 0 936 148" fill="none">
    <line x1="0" y1="118" x2="936" y2="26" stroke="var(--alpine-rail)" stroke-width="6" />

  </svg>

  <div class="p6-grid">
    <div class="p6-item">
      <div class="p6-num">{{文案}}</div>
      <div class="p6-t">{{文案}}</div>
      <p class="p6-d">{{文案}}<b>{{文案}}</b>{{文案}}</p>
    </div>
    <div class="p6-item">
      <div class="p6-num">{{文案}}</div>
      <div class="p6-t">{{文案}}</div>
      <p class="p6-d">{{文案}}<b>{{文案}}</b>{{文案}}</p>
    </div>
    <div class="p6-item">
      <div class="p6-num">{{文案}}</div>
      <div class="p6-t">{{文案}}</div>
      <p class="p6-d">{{文案}}<b>{{文案}}</b>{{文案}}</p>
    </div>
    <div class="p6-item">
      <div class="p6-num">{{文案}}</div>
      <div class="p6-t">{{文案}}</div>
      <p class="p6-d">{{文案}}<b>{{文案}}</b>{{文案}}</p>
    </div>
  </div>
</div>

<div class="cd-footer p6-foot">
  <span>{{文案}}</span>
  <span class="p6-next">{{文案}}</span>
</div>
</div>`,
  },
  end: {
    html: `<div class="ap-layout p7-wrap">
  <div class="p7-mountain">
    <svg viewBox="0 0 1080 470">
      <path d="M0 470 L0 318 L150 220 L330 292 L540 92 L760 258 L930 158 L1080 268 L1080 470 Z" fill="var(--alpine-blue)" opacity="0.95" />
      <path d="M540 92 L608 158 L566 142 L760 258 L690 232 Z" fill="var(--alpine-sky)" opacity="0.97" />
      <path d="M930 158 L988 214 L948 198 L1080 268 L1038 252 Z" fill="var(--alpine-sky)" opacity="0.97" />
      <path d="M-20 118 C 230 38, 430 28, 560 66" fill="none" stroke="var(--alpine-rail)" stroke-width="7" stroke-linecap="round" />
      <circle cx="560" cy="66" r="12" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="7" />
      <rect x="598" y="48" width="54" height="38" rx="8" fill="var(--alpine-rail)" />
      <rect x="610" y="57" width="30" height="17" rx="4" fill="var(--alpine-sky)" opacity="0.94" />
      <circle cx="176" cy="360" r="128" fill="none" stroke="var(--alpine-sky)" stroke-opacity="0.24" stroke-width="2" />
      <circle cx="176" cy="360" r="196" fill="none" stroke="var(--alpine-sky)" stroke-opacity="0.16" stroke-width="2" />
      <circle cx="902" cy="330" r="116" fill="none" stroke="var(--alpine-sky)" stroke-opacity="0.22" stroke-width="2" />
    </svg>
  </div>
  <div class="cd-header p7-head">
    <div class="p7-badge">{{文案}}</div>
    <div class="p7-page">{{文案}}</div>
  </div>
  <div class="cd-main p7-main">
    <div class="p7-kicker">{{文案}}</div>
    <h1 class="p7-title">{{文案}}<em>{{文案}}</em></h1>
    <p class="p7-sub">{{文案}}</p>
    <div class="p7-list">
      <div class="p7-item"><div class="p7-no">{{文案}}</div><div class="p7-txt">{{文案}}</div></div>
      <div class="p7-item"><div class="p7-no">{{文案}}</div><div class="p7-txt">{{文案}}</div></div>
      <div class="p7-item"><div class="p7-no">{{文案}}</div><div class="p7-txt">{{文案}}</div></div>
      <div class="p7-item"><div class="p7-no">{{文案}}</div><div class="p7-txt">{{文案}}</div></div>
    </div>
  </div>
  <div class="cd-footer p7-foot">
    <div class="p7-call">{{文案}}<b>{{文案}}</b>{{文案}}</div>
    <div class="p7-end"><i></i>{{文案}}</div>
  </div>
</div>`,
  },
  compare: {
    html: `<div class="ap-layout p8-cmp">
  <div class="cd-header p8-head">
    <span class="ap-station">{{文案}}</span>
    <span class="p3-pageno">{{文案}}</span>
  </div>
  <div class="cd-main p8-main">
    <h1 class="ap-heavy p8-title">{{对比标题}}</h1>
    <p class="p8-sub">{{文案}}</p>
    <div class="p8-shot cd-shot-window" data-xhs-slot="image">
      <img class="cd-shot-img" src="{{图片地址}}" alt="{{图注}}" />
    </div>
    <div class="ap-pair">
      <section class="ap-cmp-col">
        <span class="ap-cmp-tag">BEFORE</span>
        <h3>{{前}}</h3>
        <p>{{原状}}</p>
      </section>
      <section class="ap-cmp-col is-after">
        <span class="ap-cmp-tag">AFTER</span>
        <h3>{{后}}</h3>
        <p>{{变化}}</p>
      </section>
    </div>
  </div>
  <div class="cd-footer p8-foot">
    <hr class="ap-hairline" />
    <div class="p3-footrow"><b>{{结论}}</b><span>{{文案}}</span></div>
  </div>
</div>`,
  },
}

const textLayouts = {
  list: { html: `<div class="ap-layout cd-header p2-head"><div class="ap-tag p2-badge"><span class="ap-station">{{文案}}</span></div><h1 class="ap-heavy p2-title">{{路线总览}}</h1></div><svg class="p2-pano" viewBox="0 0 1080 500"><rect width="1080" height="500" fill="var(--alpine-sky)" /><path d="M0 500 L0 330 L260 150 L470 300 L730 60 L1080 250 L1080 500 Z" fill="var(--alpine-blue)" /><path d="M690 108 L730 60 L800 128 L768 152 L742 118 L716 152 Z" fill="var(--alpine-sky)" /><path d="M40 440 L1040 90" stroke="var(--alpine-rail)" stroke-width="5" fill="none" /><circle cx="40" cy="440" r="11" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="5" /><circle cx="520" cy="272" r="9" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="4" /><circle cx="860" cy="153" r="9" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="4" /></svg><div class="cd-main p2-main"><div class="p2-route"><div class="p2-rows"><div class="p2-row"><span class="p2-num">01</span><span class="p2-name">{{站名}}</span><span class="p2-desc">{{要点}}</span></div><div class="p2-row"><span class="p2-num">02</span><span class="p2-name">{{站名}}</span><span class="p2-desc">{{要点}}</span></div><div class="p2-row"><span class="p2-num">03</span><span class="p2-name">{{站名}}</span><span class="p2-desc">{{要点}}</span></div></div></div></div><div class="cd-footer p2-foot"><hr class="ap-hairline" /><div class="p2-call"><span class="ap-station">{{文案}}</span><span>{{文案}}</span></div></div>` },
  steps: { html: `<div class="ap-layout cd-header p3-head"><span class="p3-badge">{{文案}}</span><span class="p3-pageno">{{文案}}</span></div><div class="cd-main p3-main"><h1 class="ap-heavy p3-title">{{步骤标题}}</h1><svg class="p2-pano" viewBox="0 0 1080 500"><rect width="1080" height="500" fill="var(--alpine-sky)" /><path d="M0 500 L0 330 L260 150 L470 300 L730 60 L1080 250 L1080 500 Z" fill="var(--alpine-blue)" /><path d="M690 108 L730 60 L800 128 L768 152 L742 118 L716 152 Z" fill="var(--alpine-sky)" /><path d="M40 440 L1040 90" stroke="var(--alpine-rail)" stroke-width="5" fill="none" /><circle cx="180" cy="391" r="9" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="4" /><circle cx="520" cy="272" r="9" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="4" /><circle cx="860" cy="153" r="9" fill="var(--alpine-sky)" stroke="var(--alpine-rail)" stroke-width="4" /></svg><div class="p3-route"><div class="p3-rail"><svg viewBox="0 0 1000 56"><line x1="8" y1="50" x2="992" y2="8" stroke="var(--alpine-rail)" stroke-width="3" /><polygon points="992,6 966,2 973,17" fill="var(--alpine-rail)" /></svg><i class="p3-dot p3-d1"></i><i class="p3-dot p3-d2"></i><i class="p3-dot p3-d3"></i></div><div class="p3-stations"><div class="p3-st"><span class="p3-no">ST.01</span><h3>{{动作}}</h3><p>{{说明}}</p></div><div class="p3-st"><span class="p3-no">ST.02</span><h3>{{动作}}</h3><p>{{说明}}</p></div><div class="p3-st"><span class="p3-no">ST.03</span><h3>{{动作}}</h3><p>{{说明}}</p></div></div></div></div><div class="cd-footer p3-foot"><hr class="ap-hairline" /><div class="p3-footrow"><b>{{文案}}</b><span>{{文案}}</span></div></div>` },
  compare: { html: `<div class="ap-layout p8-cmp"><div class="cd-header p8-head"><span class="ap-station">{{文案}}</span><span class="p3-pageno">{{文案}}</span></div><svg class="p2-pano" viewBox="0 0 1080 500"><rect width="1080" height="500" fill="var(--alpine-sky)" /><path d="M0 500 L0 330 L260 150 L470 300 L730 60 L1080 250 L1080 500 Z" fill="var(--alpine-blue)" /><path d="M690 108 L730 60 L800 128 L768 152 L742 118 L716 152 Z" fill="var(--alpine-sky)" /><path d="M40 440 L1040 90" stroke="var(--alpine-rail)" stroke-width="5" fill="none" /></svg><div class="cd-main p8-main"><h1 class="ap-heavy p8-title">{{对比标题}}</h1><div class="ap-pair"><section class="ap-cmp-col"><span class="ap-cmp-tag">BEFORE</span><h3>{{前}}</h3><p>{{原状}}</p></section><section class="ap-cmp-col is-after"><span class="ap-cmp-tag">AFTER</span><h3>{{后}}</h3><p>{{变化}}</p></section></div></div><div class="cd-footer p8-foot"><hr class="ap-hairline" /><div class="p3-footrow"><b>{{结论}}</b><span>{{文案}}</span></div></div></div>` },
}

export function alpineReferenceFor(kinds = Object.keys(alpineLayouts), hasImages = true) {
  const layouts = Object.fromEntries(kinds.map(kind => [kind, alpineLayouts[kind]]))
  const noImage = Object.fromEntries(kinds.filter(kind => textLayouts[kind]).map(kind => [kind, textLayouts[kind]]))
  return { layouts: hasImages ? layouts : { ...layouts, ...noImage }, noImage }
}

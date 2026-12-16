import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build, checkSpec } from '../vendor/layout/banner.js'
import { renderPage, renderFragment } from '../vendor/layout/layout.js'
import { BANNER_CHOICES, BANNER_STYLES, bannerGuide, bannerRules, normalizeSpec } from '../src/banner.js'

const SKILL = readFileSync(new URL('../skills/banner.md', import.meta.url), 'utf8')

const SAMPLES = {
  gallery_arch: {
    slug: 'gallery-arch',
    title: '开头横幅 · 策展画框 · 拱门',
    style: 'gallery',
    gallery: {
      eyebrow: '专题策展 · AI WORKFLOW',
      title1: '把提示词写成',
      title2: '可复用的工作流',
      sub: '从临时对话到稳定产出的工程方法',
      issue: 'NO.42 · 2026',
      motif: 'arch',
      focal: '工程化',
      note: '可复用 · 可校验',
      plate_left: 'FIG.01 · ARCH',
      plate_right: 'WORKFLOW',
    },
  },
  gallery_orbit: {
    slug: 'gallery-orbit',
    title: '开头横幅 · 策展画框 · 星轨',
    style: 'gallery',
    gallery: {
      eyebrow: '系统架构 · AGENT',
      title1: '多智能体协作',
      title2: '如何真正落地',
      sub: '拆解调度层、记忆层与工具层',
      issue: 'NO.43 · 2026',
      motif: 'orbit',
      core: 'AGENT',
      nodes: ['记忆', '工具', '路由'],
      plate_left: 'FIG.02 · ORBIT',
      plate_right: 'SYSTEM',
    },
  },
  gallery_steps: {
    slug: 'gallery-steps',
    title: '开头横幅 · 策展画框 · 阶梯',
    style: 'gallery',
    gallery: {
      eyebrow: '方法论 · 3 STEPS',
      title1: '三步搭好你的',
      title2: '个人写作系统',
      sub: '选题库、素材卡与终稿检查表',
      issue: 'NO.44 · 2026',
      motif: 'steps',
      steps: ['01 固化上下文', '02 拆分校验门', '03 沉淀成技能'],
      plate_left: 'FIG.03 · STEPS',
      plate_right: 'METHOD',
    },
  },
  gallery_prism: {
    slug: 'gallery-prism',
    title: '开头横幅 · 策展画框 · 棱镜',
    style: 'gallery',
    gallery: {
      eyebrow: '效率对比 · BENCHMARK',
      title1: '排版耗时从两小时',
      title2: '压缩到三分钟',
      sub: '自动化工作流前后真实耗时对比',
      issue: 'NO.45 · 2026',
      motif: 'prism',
      before_label: 'BEFORE',
      before_val: '120m',
      before_text: '手动排版',
      after_label: 'AFTER',
      after_val: '3m',
      after_text: '一键出稿',
      plate_left: 'FIG.04 · PRISM',
      plate_right: 'DELTA',
    },
  },
  gallery_quote: {
    slug: 'gallery-quote',
    title: '开头横幅 · 策展画框 · 金句',
    style: 'gallery',
    gallery: {
      eyebrow: '深度观点 · ESSAY',
      title1: '好工具的价值',
      title2: '是把时间还给人',
      sub: '关于自动化与创作尊严的一点思考',
      issue: 'NO.46 · 2026',
      motif: 'quote',
      quote1: '工具替你跑完重复',
      quote2: '你只负责判断与审美',
      quote_by: '— 编者按 · 2026',
      plate_left: 'FIG.05 · QUOTE',
      plate_right: 'NOTE',
    },
  },
  gallery_dial: {
    slug: 'gallery-dial',
    title: '开头横幅 · 策展画框 · 仪表',
    style: 'gallery',
    gallery: {
      eyebrow: '年度评测 · REPORT',
      title1: '今年我们帮读者',
      title2: '省下多少重复工时',
      sub: '基于 200 篇实战文章的统计样本',
      issue: 'NO.47 · 2026',
      motif: 'dial',
      value: '76%',
      label: '工时缩减',
      note: '平均每篇节省 85 分钟',
      pct: 76,
      plate_left: 'FIG.06 · DIAL',
      plate_right: 'METRIC',
    },
  },
  swiss: {
    slug: 'swiss-demo',
    title: '开头横幅 · 瑞士网格 · 知识库',
    style: 'swiss',
    swiss: {
      issue: 'ISSUE 042 · GUIDE',
      title1: '重构个人知识库',
      title2: '只需这三张表',
      kicker: 'AI 工程化效率指南',
      big: '03',
      big_label: 'CORE TEMPLATES',
      tags: ['知识管理', 'AI 提效', '实操模板'],
    },
  },
  scroll: {
    slug: 'scroll-demo',
    title: '开头横幅 · 宋版书笺 · 慢思考',
    style: 'scroll',
    scroll: {
      plaque: '深度长文 · 卷四',
      title1: '在算力时代',
      title2: '重拾慢思考',
      sub: '写给每天被信息流裹挟的创作者',
      vert: '算力越快越要慢思考',
      colophon: '丙午年仲夏记',
      seal: '手记',
    },
  },
  noir: {
    slug: 'noir-demo',
    title: '开头横幅 · 黑金画报 · 深水区',
    style: 'noir',
    noir: {
      eyebrow: 'SPECIAL REPORT · 2026',
      title1: '大模型应用进入',
      title2: '工程深水区',
      sub: '复盘过去一年跑通的 12 个真实案例',
      value: '12',
      label: '核心案例',
    },
  },
  editorial_flip: {
    slug: 'editorial-flip',
    title: '开头横幅 · 刊物图解 · 翻牌',
    style: 'editorial',
    editorial: {
      title1: '别再手动排版',
      title2: '交给自动化流水线',
      sub: '从复制粘贴到一键推送草稿箱',
      mode: 'flip',
      old_label: 'BEFORE · 手动',
      old_text: '逐段调字号耗时两小时',
      new_label: 'AFTER · 自动',
      new_text: '三分钟直出成稿',
      new_sub: '15 套风格与主题色实时切换',
    },
  },
  editorial_steps: {
    slug: 'editorial-steps',
    title: '开头横幅 · 刊物图解 · 步骤',
    style: 'editorial',
    editorial: {
      title1: '三步搭建你的',
      title2: 'AI 写作流水线',
      sub: '从选题到终稿的稳定闭环',
      mode: 'steps',
      steps: [
        { title: '固化风格与提示词', sub: '把经验沉淀成可复用模板' },
        { title: '接入自动校验门', sub: '拦截超长文案与格式错误' },
        { title: '一键直推公众号', sub: '零手工搬运直接进草稿箱' },
      ],
    },
  },
  editorial_compare: {
    slug: 'editorial-compare',
    title: '开头横幅 · 刊物图解 · 对比',
    style: 'editorial',
    editorial: {
      title1: '同样一篇长文',
      title2: '耗时差了四十倍',
      sub: '实测 50 篇公众号文章的平均数据',
      mode: 'compare',
      chart_title: '单篇排版平均耗时对比',
      old_name: '传统手动排版',
      old_val: '120m',
      old_pct: 95,
      new_name: '工作台自动化',
      new_val: '3m',
      new_pct: 18,
      result: '单篇净省 117 分钟重复劳动',
    },
  },
  studio_terminal: {
    slug: 'studio-terminal',
    title: '开头横幅 · 终端台 · 实时终端',
    style: 'studio',
    studio: {
      title1: '一行命令跑通',
      title2: '全自动发布流',
      sub: '从 Markdown 到公众号草稿箱零手工',
      mode: 'terminal',
      label: 'zsh — publish.sh',
      cmd: 'studio publish draft.md',
      status: '渲染 15 套样式并校验 SVG…',
      ok1: '横幅与正文自查全部通过',
      ok2: '已同步至公众号草稿箱',
    },
  },
  studio_chat: {
    slug: 'studio-chat',
    title: '开头横幅 · 终端台 · 对话流',
    style: 'studio',
    studio: {
      title1: '把重复需求',
      title2: '交给专属智能体',
      sub: '一句自然语言触发完整交付',
      mode: 'chat',
      ask: '按宋韵风排版并配开头横幅',
      reply: '已生成横幅并同步主题色',
      result: '公众号成稿已就绪',
      result_sub: '可直接预览或推送草稿箱',
    },
  },
  studio_pipeline: {
    slug: 'studio-pipeline',
    title: '开头横幅 · 终端台 · 光点管线',
    style: 'studio',
    studio: {
      title1: '多节点串联',
      title2: '打造稳定生产线',
      sub: '拆解输入、编排与校验三个环节',
      mode: 'pipeline',
      nodes: [
        { title: '素材清洗', sub: '去冗余格式' },
        { title: '智能排版', sub: '匹配风格色' },
        { title: '直推草稿', sub: '免手工复制' },
      ],
      result: '全链路自动化 · 零人工搬运',
    },
  },
  cinema_reel: {
    slug: 'cinema-reel',
    title: '开头横幅 · 胶片分镜 · 扫描',
    style: 'cinema',
    cinema: {
      title1: '像导演一样',
      title2: '编排每篇文章',
      sub: '用分镜思维重构长文阅读节奏',
      mode: 'reel',
      frames: [
        { title: '开篇定调', sub: '3 秒吸睛' },
        { title: '中段拆解', sub: '图文双线' },
        { title: '尾声收束', sub: '金句留存' },
      ],
      timeline_label: 'SCENE 01–03 · AUTO CUT',
    },
  },
  cinema_pick: {
    slug: 'cinema-pick',
    title: '开头横幅 · 胶片分镜 · 挑卡',
    style: 'cinema',
    cinema: {
      title1: '告别平庸模板',
      title2: '挑出最对味那张',
      sub: '十余套风格一键对照实时预览',
      mode: 'pick',
      pick: '选',
      hero_title: '最佳版式',
      hero_sub: '手机端高可读',
    },
  },
  cinema_checklist: {
    slug: 'cinema-checklist',
    title: '开头横幅 · 胶片分镜 · 打勾',
    style: 'cinema',
    cinema: {
      title1: '发文前四项',
      title2: '自动帮你核对完',
      sub: '再也不怕外链丢图和格式错位',
      mode: 'checklist',
      list_title: '发布前自动场记表',
      done: '4/4 通过',
      items: ['检查图片外链与本地路径', '校验横幅字数与安全标签', '同步正文配色与头像徽章', '生成公众号可粘贴 HTML'],
    },
  },
  bento_metrics: {
    slug: 'bento-metrics',
    title: '开头横幅 · 灵动方格 · 数据',
    style: 'bento',
    bento: {
      title1: '用真实数据说话',
      title2: '效率提升看得见',
      sub: '三个月深度实测的核心指标复盘',
      mode: 'metrics',
      metric_label: '平均提效',
      metric_val: '8.5×',
      chart_label: '月产出趋势',
      bars: [38, 66, 94],
      pct: 92,
      ring_val: '92%',
      ring_label: '一次过稿率',
      result_label: '核心结论',
      result1: '省下重复工时',
      result2: '专注深度思考',
    },
  },
  bento_hub: {
    slug: 'bento-hub',
    title: '开头横幅 · 灵动方格 · 分叉',
    style: 'bento',
    bento: {
      title1: '一份 Markdown',
      title2: '同时交付三件套',
      sub: '一次写作自动派生多端资产',
      mode: 'hub',
      head: '输入一篇 Markdown 原稿',
      items: [
        { title: '动态横幅', sub: '11 套可选' },
        { title: '精致正文', sub: '15 套风格' },
        { title: '草稿推送', sub: '一键同步' },
      ],
      result: '一次写作 · 全自动同步交付',
    },
  },
  bento_toggle: {
    slug: 'bento-toggle',
    title: '开头横幅 · 灵动方格 · 开关',
    style: 'bento',
    bento: {
      title1: '切换工作范式',
      title2: '从人肉到自动',
      sub: '打开开关后写作体验的三个变化',
      mode: 'toggle',
      old_label: '手动搬运',
      new_label: '自动流',
      perks: ['换配色横幅正文实时联动', '发布前自动拦截丢图与超长字', '写完即刻直推公众号草稿箱'],
    },
  },
}

const FORBIDDEN = [/\s(id|class)="/, /<style\b/i, /<script\b/i, /Gradient/i, /<use\b/i, /clipPath/i, /<mask\b/i, /<filter\b/i, /data:image\//i]

test('BANNER_CHOICES contains all 11 styles + none (12 total) and guides slice cleanly', () => {
  assert.equal(BANNER_CHOICES.length, 12)
  for (const style of ['poster', 'card', 'scene', 'gallery', 'swiss', 'scroll', 'noir', 'editorial', 'studio', 'cinema', 'bento']) {
    assert.ok(BANNER_STYLES[style]?.name)
    const guide = bannerGuide(SKILL, style)
    assert.ok(guide.length > 100, `guide for ${style} should not be empty`)
    const rules = bannerRules(style, new Date(2026, 11, 8))
    assert.ok(rules.includes(`"style":"${style}"`) || style === 'scene')
    assert.ok(rules.includes('2026年12月'))
    assert.ok(rules.includes('DEC · 2026'))
    assert.ok(rules.includes('丙午年冬'))
  }
})

test('all 4 art styles and 6 gallery motifs build WeChat-safe SVG and pass checkSpec', () => {
  for (const [name, spec] of Object.entries(SAMPLES)) {
    const normalized = normalizeSpec(spec, spec.style)
    assert.ok(normalized, `${name} should normalize`)
    const svg = build(normalized)
    assert.match(svg, /^<svg[^>]+viewBox="0 0 1246 \d+"/, `${name} viewBox`)
    assert.ok(svg.includes('href="GIF_URL_HERE"'), `${name} should include avatar placeholder`)
    for (const bad of FORBIDDEN) {
      assert.doesNotMatch(svg, bad, `${name} must not contain ${bad}`)
    }
    const issues = checkSpec(normalized, [svg])
    assert.deepEqual(issues, [], `${name} checkSpec issues: ${issues.join('; ')}`)
  }
})

test('renderPage and renderFragment inject theme palette into all 8 art & dynamic styles', () => {
  const md = '# 测试\n\n正文内容'
  const styleSample = {
    gallery: 'gallery_arch', swiss: 'swiss', scroll: 'scroll', noir: 'noir',
    editorial: 'editorial_flip', studio: 'studio_terminal', cinema: 'cinema_reel', bento: 'bento_metrics',
  }
  for (const [style, key] of Object.entries(styleSample)) {
    const spec = SAMPLES[key]
    const pageBlue = renderPage(md, { theme: 'blue', banner: spec })
    const pageTeal = renderPage(md, { theme: 'teal', banner: spec })
    assert.notEqual(pageBlue.html, pageTeal.html, `${style} should adapt color to theme`)
    const fragBlue = renderFragment(md, { theme: 'blue', banner: spec })
    const fragTeal = renderFragment(md, { theme: 'teal', banner: spec })
    assert.notEqual(fragBlue.html, fragTeal.html, `${style} fragment should adapt color to theme`)
    assert.ok(fragBlue.html.includes('<svg'), `${style} fragment should include svg`)
    assert.ok(!fragBlue.html.includes('GIF_URL_HERE'), `${style} fillAvatar should replace placeholder`)
  }
})

test('negative checks: prism labels, dial pct range, scroll exact 2-char seal, and _fit on long labels', () => {
  const longPrism = structuredClone(SAMPLES.gallery_prism)
  longPrism.gallery.before_label = '超长对比标签超过上限'
  longPrism.gallery.after_label = '另一个超长标签'
  const prismSvg = build(longPrism)
  const prismIssues = checkSpec(longPrism, [prismSvg])
  assert.ok(prismIssues.some(msg => msg.includes('before_label')), 'should flag overly long before_label')
  assert.ok(prismIssues.some(msg => msg.includes('after_label')), 'should flag overly long after_label')
  // Even with overly long label, _fit should shrink font-size below default 26
  const m = prismSvg.match(/font-size="(\d+)"[^>]*>超长对比标签超过上限</)
  assert.ok(m && Number(m[1]) < 26, 'before_label should auto-fit font size')

  const badDialHigh = structuredClone(SAMPLES.gallery_dial)
  badDialHigh.gallery.pct = 120
  assert.ok(checkSpec(badDialHigh, [build(badDialHigh)]).some(msg => msg.includes('pct')), 'should flag pct > 100')

  const badDialLow = structuredClone(SAMPLES.gallery_dial)
  badDialLow.gallery.pct = -5
  assert.ok(checkSpec(badDialLow, [build(badDialLow)]).some(msg => msg.includes('pct')), 'should flag pct < 0')

  const badSealShort = structuredClone(SAMPLES.scroll)
  badSealShort.scroll.seal = '印'
  assert.ok(checkSpec(badSealShort, [build(badSealShort)]).some(msg => msg.includes('seal')), 'should flag 1-char seal')

  const badSealLong = structuredClone(SAMPLES.scroll)
  badSealLong.scroll.seal = '三字印'
  assert.ok(checkSpec(badSealLong, [build(badSealLong)]).some(msg => msg.includes('seal')), 'should flag 3-char seal')
})

test('negative checks for 4 new dynamic styles (editorial/studio/cinema/bento)', () => {
  const badEdMode = structuredClone(SAMPLES.editorial_flip)
  badEdMode.editorial.mode = 'invalid'
  assert.ok(checkSpec(badEdMode, [build(badEdMode)]).some(msg => msg.includes('invalid')), 'should flag invalid editorial mode')

  const badEdPct = structuredClone(SAMPLES.editorial_compare)
  badEdPct.editorial.new_pct = 150
  assert.ok(checkSpec(badEdPct, [build(badEdPct)]).some(msg => msg.includes('new_pct')), 'should flag editorial new_pct > 100')

  const badStudioNodes = structuredClone(SAMPLES.studio_pipeline)
  badStudioNodes.studio.nodes = [{ title: '只写两个', sub: '不够' }, { title: '节点二', sub: '不够' }]
  assert.ok(checkSpec(badStudioNodes, [build(badStudioNodes)]).some(msg => msg.includes('nodes')), 'should flag studio pipeline nodes != 3')

  const badCinemaMode = structuredClone(SAMPLES.cinema_reel)
  badCinemaMode.cinema.mode = 'unknown'
  assert.ok(checkSpec(badCinemaMode, [build(badCinemaMode)]).some(msg => msg.includes('unknown')), 'should flag invalid cinema mode')

  const badBentoBars = structuredClone(SAMPLES.bento_metrics)
  badBentoBars.bento.bars = [0, 50, 120]
  const bentoIssues = checkSpec(badBentoBars, [build(badBentoBars)])
  assert.ok(bentoIssues.some(msg => msg.includes('1–100')), 'should flag bento bars out of 1-100')

  const badBentoPct = structuredClone(SAMPLES.bento_metrics)
  badBentoPct.bento.pct = -10
  assert.ok(checkSpec(badBentoPct, [build(badBentoPct)]).some(msg => msg.includes('pct')), 'should flag bento pct < 0')
})

test('all 12 dynamic modes keep mobile-readable font sizes (>= 24px)', () => {
  const dynamicKeys = Object.keys(SAMPLES).filter(k => /^(editorial|studio|cinema|bento)_/.test(k))
  assert.equal(dynamicKeys.length, 12)
  for (const key of dynamicKeys) {
    const svg = build(SAMPLES[key])
    const sizes = [...svg.matchAll(/font-size="(\d+)"/g)].map(m => Number(m[1]))
    assert.ok(sizes.length > 0, `${key} should render text elements`)
    const minSize = Math.min(...sizes)
    assert.ok(minSize >= 24, `${key} min font-size is ${minSize}px, expected >= 24px`)
  }
  const fullPct = structuredClone(SAMPLES.bento_metrics)
  fullPct.bento.ring_val = '100.0%'
  const fullPctSvg = build(fullPct)
  assert.deepEqual(checkSpec(fullPct, [fullPctSvg]), [])
  const m = fullPctSvg.match(/font-size="(\d+)"[^>]*>100\.0%</)
  assert.ok(m && Number(m[1]) >= 26, `ring_val "100.0%" font-size is ${m?.[1]}px, expected >= 26px`)

  const longRingVal = structuredClone(SAMPLES.bento_metrics)
  longRingVal.bento.ring_val = '100.00%'
  assert.ok(checkSpec(longRingVal, [build(longRingVal)]).some(msg => msg.includes('ring_val')), 'should flag ring_val > 3 width')
})

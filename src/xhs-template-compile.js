import {
  DERIVE_LIMITS,
  charCount,
  normalizeXhsTweaks,
  sanitizeXhsCss,
} from './derive-shared.js'
import {
  XHS_PERSONAL_TEMPLATE_LIMITS,
  bytes,
  normalizePersonalTemplateSnapshot,
  normalizePersonalTemplateSpec,
} from './xhs-template-shared.js'

const CORE_ROLES = ['cover', 'interior', 'end']
const NON_ESSENTIAL_SLOTS = new Set(['meta', 'footer', 'badge'])

function chooseRedundantExemplarIndex(exemplars = []) {
  if (!exemplars.length) return -1
  const roleCounts = new Map()
  for (const ex of exemplars) roleCounts.set(ex.role, (roleCounts.get(ex.role) || 0) + 1)
  // 1. Drop duplicate-role exemplars from the tail
  for (let i = exemplars.length - 1; i >= 0; i--) {
    if ((roleCounts.get(exemplars[i].role) || 0) > 1) return i
  }
  // 2. Drop quote exemplar before core roles
  const quoteIdx = exemplars.findLastIndex(ex => ex.role === 'quote')
  if (quoteIdx >= 0) return quoteIdx
  // 3. Drop non-interior exemplars (end then cover) before interior
  const endIdx = exemplars.findLastIndex(ex => ex.role === 'end')
  if (endIdx >= 0 && exemplars.length > 1) return endIdx
  const coverIdx = exemplars.findLastIndex(ex => ex.role === 'cover')
  if (coverIdx >= 0 && exemplars.length > 1) return coverIdx
  // 4. Last resort: drop the largest exemplar whole (never slice HTML!)
  let maxIdx = 0
  let maxBytes = -1
  for (let i = 0; i < exemplars.length; i++) {
    const b = bytes(exemplars[i])
    if (b > maxBytes) {
      maxBytes = b
      maxIdx = i
    }
  }
  return maxIdx
}

function chooseRedundantLayoutIndex(layouts = []) {
  if (layouts.length <= 1) return -1
  const roleCounts = new Map()
  const roleImgCounts = new Map()
  for (const l of layouts) {
    roleCounts.set(l.role, (roleCounts.get(l.role) || 0) + 1)
    const imgKey = `${l.role}:${Boolean(l.requiresImage)}`
    roleImgCounts.set(imgKey, (roleImgCounts.get(imgKey) || 0) + 1)
  }
  // 1. Drop layouts that duplicate BOTH role AND requiresImage (keeps no-image + image interior variants!)
  for (let i = layouts.length - 1; i >= 0; i--) {
    const imgKey = `${layouts[i].role}:${Boolean(layouts[i].requiresImage)}`
    if ((roleImgCounts.get(imgKey) || 0) > 1) return i
  }
  // 2. Drop duplicate-role layouts from tail
  for (let i = layouts.length - 1; i >= 0; i--) {
    if ((roleCounts.get(layouts[i].role) || 0) > 1) return i
  }
  // 3. Drop quote layout before core roles
  const quoteIdx = layouts.findLastIndex(l => l.role === 'quote')
  if (quoteIdx >= 0) return quoteIdx
  // 4. Drop non-core if any
  for (let i = layouts.length - 1; i >= 0; i--) {
    if (!CORE_ROLES.includes(layouts[i].role)) return i
  }
  return -1
}

function stripOneNonEssentialRegion(layouts = []) {
  for (let i = layouts.length - 1; i >= 0; i--) {
    const regions = layouts[i]?.regions
    if (!Array.isArray(regions) || regions.length <= 1) continue
    const idx = regions.findLastIndex(r => NON_ESSENTIAL_SLOTS.has(r.slot) || r.optional === true)
    if (idx >= 0) {
      regions.splice(idx, 1)
      return true
    }
  }
  return false
}

function dropLowestPriorityMotif(motifs = []) {
  if (!motifs.length) return false
  const order = { low: 0, medium: 1, high: 2 }
  let dropIdx = motifs.length - 1
  let worstScore = order[motifs[dropIdx]?.confidence] ?? 1
  for (let i = motifs.length - 2; i >= 0; i--) {
    const s = order[motifs[i]?.confidence] ?? 1
    if (s < worstScore) {
      worstScore = s
      dropIdx = i
    }
  }
  motifs.splice(dropIdx, 1)
  return true
}

export function freezeSnapshot(template, compiled, { maxBytes = XHS_PERSONAL_TEMPLATE_LIMITS.maxSnapshotBytes } = {}) {
  const snap = normalizePersonalTemplateSnapshot({
    id: template.id,
    name: template.name,
    revision: template.revision,
    spec: structuredClone(compiled),
  }, { maxBytes })
  if (bytes(snap) > maxBytes) {
    throw Object.assign(new Error('模板快照超出预算'), { status: 400, code: 'template_snapshot_too_large' })
  }
  return snap
}

/**
 * 在生成启动时（尚未获得新稿蓝图页序前）从完整个人模板构建紧凑的 ≤16 KiB 不可变候选快照。
 * 按角色覆盖、图片需求差异与代表性优先保留，不预判未生成页内容，也绝不截断坏 HTML。
 */
export function compilePersonalTemplateSnapshot(templateRecord, {
  maxBytes = XHS_PERSONAL_TEMPLATE_LIMITS.maxSnapshotBytes,
} = {}) {
  if (!templateRecord || typeof templateRecord !== 'object') {
    throw Object.assign(new Error('缺少有效的个人模板记录。'), { status: 400 })
  }
  const baseSpec = normalizePersonalTemplateSpec(templateRecord.spec)
  const working = structuredClone(baseSpec)
  const wrap = () => ({
    id: templateRecord.id,
    name: templateRecord.name,
    revision: templateRecord.revision,
    spec: working,
  })

  // Step 1: Compact duplicate-role/same-requiresImage layouts first if already over budget
  while (bytes(wrap()) > maxBytes) {
    let changed = false

    // 1. Trim low-priority pageCss on exemplars before dropping exemplars whole
    if (Array.isArray(working.exemplars) && working.exemplars.length) {
      const dropExIdx = chooseRedundantExemplarIndex(working.exemplars)
      if (dropExIdx >= 0 && working.exemplars.length > 1) {
        working.exemplars.splice(dropExIdx, 1)
        changed = true
        continue
      }
    }

    // 2. Drop redundant layouts (preserving distinct role + requiresImage coverage)
    if (Array.isArray(working.layouts) && working.layouts.length > 1) {
      const dropLayoutIdx = chooseRedundantLayoutIndex(working.layouts)
      if (dropLayoutIdx >= 0) {
        working.layouts.splice(dropLayoutIdx, 1)
        changed = true
        continue
      }
    }

    // 3. Drop remaining exemplars whole (never slice HTML)
    if (Array.isArray(working.exemplars) && working.exemplars.length > 0) {
      working.exemplars.pop()
      if (!working.exemplars.length) delete working.exemplars
      changed = true
      continue
    }

    // 4. Trim optional / non-essential regions
    if (Array.isArray(working.layouts) && stripOneNonEssentialRegion(working.layouts)) {
      changed = true
      continue
    }

    // 5. Trim lower-confidence motifs, avoid, tags
    if (Array.isArray(working.motifs) && working.motifs.length > 2) {
      dropLowestPriorityMotif(working.motifs)
      changed = true
      continue
    }
    if (Array.isArray(working.avoid) && working.avoid.length > 0) {
      working.avoid.pop()
      if (!working.avoid.length) delete working.avoid
      changed = true
      continue
    }
    if (Array.isArray(working.tags) && working.tags.length > 0) {
      working.tags.pop()
      if (!working.tags.length) delete working.tags
      changed = true
      continue
    }
    if (Array.isArray(working.motifs) && working.motifs.length > 0) {
      dropLowestPriorityMotif(working.motifs)
      if (!working.motifs.length) delete working.motifs
      changed = true
      continue
    }

    if (!changed) break
  }

  return freezeSnapshot(templateRecord, working, { maxBytes })
}

const ALLOWED_OVERRIDE_TWEAK_KEYS = [
  'preset', 'surface', 'cardBg', 'ink', 'accent', 'accent2',
  'radius', 'font', 'decor', 'decorScope', 'endMood',
]

export function buildStage1TemplateChannel(templateSnapshot, { maxBudgetChars = 14000 } = {}) {
  if (!templateSnapshot?.spec) return null
  const spec = templateSnapshot.spec
  const channel = {
    id: templateSnapshot.id,
    name: templateSnapshot.name,
    deckStyle: spec.deckStyle || 'tech',
    ...(spec.tweaks ? { tweaks: structuredClone(spec.tweaks) } : {}),
    ...(spec.palette ? { palette: structuredClone(spec.palette) } : {}),
    ...(spec.type ? { type: structuredClone(spec.type) } : {}),
    ...(spec.grid ? { grid: structuredClone(spec.grid) } : {}),
    ...(spec.sharedCss ? { sharedCss: spec.sharedCss } : {}),
    layouts: Array.isArray(spec.layouts) ? structuredClone(spec.layouts) : [],
    ...(Array.isArray(spec.motifs) && spec.motifs.length ? { motifs: structuredClone(spec.motifs) } : {}),
    ...(spec.rhythm ? { rhythm: spec.rhythm } : {}),
    ...(spec.designLanguage ? { designLanguage: spec.designLanguage } : {}),
    ...(Array.isArray(spec.tags) && spec.tags.length ? { tags: [...spec.tags] } : {}),
    ...(Array.isArray(spec.avoid) && spec.avoid.length ? { avoid: [...spec.avoid] } : {}),
  }

  while (JSON.stringify(channel).length > maxBudgetChars) {
    if (Array.isArray(channel.layouts) && channel.layouts.length > 1) {
      const idx = chooseRedundantLayoutIndex(channel.layouts)
      if (idx >= 0) {
        channel.layouts.splice(idx, 1)
        continue
      }
    }
    if (Array.isArray(channel.motifs) && channel.motifs.length > 1) {
      dropLowestPriorityMotif(channel.motifs)
      continue
    }
    if (channel.sharedCss) {
      delete channel.sharedCss
      continue
    }
    break
  }

  if (JSON.stringify(channel).length > maxBudgetChars) {
    throw Object.assign(new Error('模板规范超出当前模型上下文预算，请精简模板后重试。'), {
      status: 400,
      code: 'template_context_too_large',
    })
  }
  return channel
}

export function compileEffectivePersonalTweaks(templateSnapshot, rawModelTweaks = null, { designPrompt = '' } = {}) {
  if (!templateSnapshot?.spec) {
    return {
      effectiveTweaks: normalizeXhsTweaks(rawModelTweaks) || null,
      overriddenFields: [],
    }
  }
  const spec = templateSnapshot.spec
  const palette = spec.palette || {}
  const base = {
    ...(spec.tweaks || {}),
    ...(palette.paper && !spec.tweaks?.surface ? { surface: palette.paper } : {}),
    ...(palette.ink && !spec.tweaks?.ink ? { ink: palette.ink } : {}),
    ...(palette.primary && !spec.tweaks?.accent ? { accent: palette.primary } : {}),
    ...(palette.accent && !spec.tweaks?.accent2 ? { accent2: palette.accent } : {}),
  }
  const baseNormalized = normalizeXhsTweaks(base) || {}

  const allowOverrides = typeof designPrompt === 'string' && designPrompt.trim().length > 0
  const candidateOverrides = allowOverrides ? (normalizeXhsTweaks(rawModelTweaks) || {}) : {}
  const allowedOverrides = {}
  const overriddenFields = []

  if (allowOverrides) {
    for (const key of ALLOWED_OVERRIDE_TWEAK_KEYS) {
      if (candidateOverrides[key] !== undefined && candidateOverrides[key] !== '' && candidateOverrides[key] !== baseNormalized[key]) {
        allowedOverrides[key] = candidateOverrides[key]
        overriddenFields.push(key)
      }
    }
  }

  const effectiveTweaks = normalizeXhsTweaks({
    ...baseNormalized,
    ...allowedOverrides,
  })
  return { effectiveTweaks, overriddenFields }
}

export function mergeTemplateSharedCss(templateSnapshot, stage1CustomCss = '') {
  const shared = templateSnapshot?.spec?.sharedCss
    ? sanitizeXhsCss(templateSnapshot.spec.sharedCss, { maxChars: XHS_PERSONAL_TEMPLATE_LIMITS.maxSharedCssChars })
    : ''
  const custom = stage1CustomCss
    ? sanitizeXhsCss(stage1CustomCss, { maxChars: DERIVE_LIMITS.xhs.customCss })
    : ''
  if (!shared) return custom
  if (!custom) return shared
  if (custom.includes(shared)) return custom
  return sanitizeXhsCss(`${shared}\n${custom}`, { maxChars: DERIVE_LIMITS.xhs.customCss })
}

export function cardRoleForTemplate(kind) {
  if (kind === 'cover' || kind === 'quote' || kind === 'end') return kind
  return 'interior'
}

export function estimateCardBodyChars(card = {}) {
  const parts = [
    ...(Array.isArray(card.lines) ? card.lines : []),
    card.accent || '',
    card.callout || '',
  ].filter(Boolean)
  return charCount(parts.join(' '))
}

export function selectPage(spec, role, hasImage, needed = 0) {
  const safeNeeded = Number.isFinite(needed) && needed >= 0 ? needed : 0
  const fits = x => (
    x
    && x.role === role
    && (!x.requiresImage || Boolean(hasImage))
    && (x.capacity == null || x.capacity >= safeNeeded)
  )
  const layouts = (Array.isArray(spec?.layouts) ? spec.layouts : [])
    .filter(fits)
    .sort((a, b) => Number(a.capacity == null) - Number(b.capacity == null))
    .slice(0, 2)

  function score(l, e) {
    if (l.pattern && e.pattern) return l.pattern === e.pattern ? 3 : 0
    if (l.topology && e.topology) return l.topology === e.topology ? 2 : 0
    return 1
  }

  const exemplars = (Array.isArray(spec?.exemplars) ? spec.exemplars : [])
    .filter(fits)
    .map(e => ({ e, rank: layouts.length ? Math.max(0, ...layouts.map(l => score(l, e))) : 0 }))
    .filter(x => x.rank > 0)
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 2)
    .map(x => x.e)

  return { layouts, exemplars }
}

export function buildTemplatePageGuide(templateSnapshot, card, { hasImage = false } = {}) {
  if (!templateSnapshot?.spec || !card) return null
  const spec = templateSnapshot.spec
  const role = cardRoleForTemplate(card.kind)
  const cardHasImage = Boolean(hasImage || card.imageUrl)
  const needed = estimateCardBodyChars(card)
  const { layouts, exemplars } = selectPage(spec, role, cardHasImage, needed)
  return {
    templateId: templateSnapshot.id,
    templateName: templateSnapshot.name,
    role,
    hasImage: cardHasImage,
    neededChars: needed,
    layouts,
    exemplars,
    ...(spec.type ? { type: spec.type } : {}),
    ...(spec.grid ? { grid: spec.grid } : {}),
    ...(spec.palette ? { palette: spec.palette } : {}),
    ...(Array.isArray(spec.motifs) && spec.motifs.length ? { motifs: spec.motifs } : {}),
    ...(spec.rhythm ? { rhythm: spec.rhythm } : {}),
  }
}

export function formatPersonalTemplateTypographySummary(templateSnapshot) {
  const type = templateSnapshot?.spec?.type || {}
  const titleSize = Number.isFinite(type.title?.size) ? type.title.size : 60
  const titleWeight = Number.isFinite(type.title?.weight) ? type.title.weight : 700
  const titleFamily = type.title?.family ? `（${type.title.family}）` : ''
  const bodySize = Number.isFinite(type.body?.size) ? type.body.size : 28
  const bodyWeight = Number.isFinite(type.body?.weight) ? type.body.weight : 400
  const bodyRange = Array.isArray(type.body?.range) && type.body.range.length === 2
    ? `，实测区间 ${type.body.range[0]}–${type.body.range[1]}px`
    : ''
  return {
    titleSize,
    titleWeight,
    titleFamily,
    bodySize,
    bodyWeight,
    line: `主标题基准 ${titleSize}px/${titleWeight}${titleFamily}（安全范围 32–96px，line-height: 1.18），正文基准 ${bodySize}px/${bodyWeight}${bodyRange}（安全范围 22–38px，line-height: 1.48），角标/注脚 18px–22px`,
  }
}

export function stripConflictingTypographyFromSkill(skillText, templateSnapshot) {
  const text = String(skillText ?? '').trim()
  if (!text || !templateSnapshot?.spec) return text
  const { line } = formatPersonalTemplateTypographySummary(templateSnapshot)
  return text
    .replace(/主标题\s*`?52px[–-]72px`?[^\n]*/g, `${line}（激活个人模板时以此实测基准为准，禁止压小模板字号）。`)
    .replace(/标题\s*60px\/700，正文\s*26px\/400/g, `${line}`)
}

// src/studio-prompt.js
// 画室提示词组装：完全确定性的本地函数（不依赖文本模型生成提示词正文）。
import { findBlocked, loadCoverBlocklist } from './cover-prompt.js'
import { findStyleEntry, resolveStudioLayout, resolveStudioStyle } from './studio-catalog.js'

export const graphicSuffix = '【图片必须有文字。 如果主题直白包含画面元素那就按主题出图，文案由你来升华，但是不要直接描述画面。 如果主题比较概念化，那么文案和主题尽量保持一致，如果文案较长由你提炼，由你先设计画面隐喻（人类和非人类都行）再出图   。    文字参与构图，图文一体】'
export const graphicSuffixEn = 'Integrate readable typography organically into the composition. Text and image form a unified graphic design; refine the copy only within the user’s theme.'
export const pureSuffix = '纯图模式：画面内不生成额外标题、标识或可读文字。'
export const pureSuffixEn = 'Pure image: do not add titles, labels, or extra readable text.'
export const redrawZh = '【请只提取人物的五官特征和姿态，场景轮廓，在画风上严格按 选择的风格重新画，不要在原照片上加质感。】'
export const redrawEn = '[Extract only the character\'s facial features and posture, and the scene contours. Strictly redraw from scratch according to the selected style; do not add texture or filters onto the original photo.]'
export const photoTypesZh = ['跨界续绘', '撕纸第二世界', '越界破框', '微缩浮岛', '记忆图谱', '悬浮落地', '正负形咬合']
export const photoTypesEn = ['Visual Anchor Continuation', 'Torn-Paper Second World', 'Boundary Break', 'Miniature Diorama', 'Memory Knolling', 'Suspended Hero', 'Positive-Negative Interlock']
export const whitespaceModes = {
  moderate: ['【大量留白】', '[Generous negative space]'],
  high: ['【大量留白，场景只显示必要部分，不要显示全】', '[Generous negative space. Show only essential scene elements.]'],
}
export const FUSION_PRINCIPLE_ZH = '【双画风融合原则】角色／主体画风与场景／环境画风分场景、分角色分别执行：前者只控制人物及主体造型，后者只控制背景环境、空间与氛围；仅在二者交界处自然协调，严禁混成单一新画风。'
export const FUSION_PRINCIPLE_EN = 'Keep the character/subject style and scene/environment style separate. The former governs subjects and linework, the latter backgrounds and spatial rendering; integrate at their boundary only.'
export const SERIES_ANCHOR_PREFIX = '【同套系列图文一致性锚点（请保持整套版式留白、字重层级与配色肌理统一，仅聚焦绘制当前页自身主题与文字）】'
export const SERIES_ANCHOR_PREFIX_EN = '[Series consistency anchor: keep layout whitespace, type hierarchy, palette and texture unified across the set; focus only on this item’s own theme and copy.]'
export const SERIES_SINGLE_FRAME_RULE_ZH = '【单张独立要求】本图只表现当前这一张卡片的主题与文案；严禁把同套其他卡片的主题、标题或画面画进本图。如版式为多格，各格也只能表现当前卡片自己的主题，不得拼成整套内容的合集。'
export const SERIES_SINGLE_FRAME_RULE_EN = '[Single-item rule] Render only this card’s own theme and copy. Never include other cards’ themes, titles or scenes from the same set. If the layout has multiple panels, every panel must still depict only this card’s theme — do not turn the image into a collage of the whole set.'
export const STYLE_ISOLATION_ZH = '【风格参考隔离指令】标记为画风参考或首图锚点的图片只取笔触、配色、肌理与版式比例，禁止照抄其中的文字与主体。'
export const STYLE_ISOLATION_EN = '[Style reference isolation] Images marked as style references or the first-image anchor may only contribute brushwork, palette, texture and layout proportions. Never copy their text or subjects.'
export const STUDIO_THEME_MAX = 800
export const STUDIO_SERIES_OUTLINE_MAX = 420
const STUDIO_PROMPT_MAX_CHARS = 16000

const CJK_RE = /[\u3400-\u9fff]/

/** 输出语言：显式 zh/en/both 优先，否则按主题是否含中文自动判定。 */
export function outputLanguage(recipe = {}, item = {}) {
  const lang = recipe.language
  if (lang === 'zh' || lang === 'en' || lang === 'both') return lang
  return CJK_RE.test(String(item.theme ?? '')) ? 'zh' : 'en'
}

export function seriesOutlineContext(outline) {
  return typeof outline === 'string' ? outline.replace(/\s+/g, ' ').trim().slice(0, STUDIO_SERIES_OUTLINE_MAX) : ''
}

export function anchorDirective(refNumber = 1, english = false) {
  const n = Number.isInteger(refNumber) && refNumber > 0 ? refNumber : 1
  return english
    ? `Reference image ${n} is the first sample (layout and style anchor): inherit only layout whitespace, type hierarchy, palette and texture. Never copy its headline text or subject composition.`
    : `参考图 ${n} 为第 1 张样张（首图版式与画风锚点）：仅继承版式留白、字重层级、配色肌理，禁止照抄标题文字与主体构图。`
}

const REF_ROLE_LABELS = {
  style: ['画风参考', 'style reference'],
  subject: ['主体/角色参考', 'subject / character reference'],
  pose: ['姿态参考', 'pose reference'],
  composition: ['构图参考', 'composition reference'],
  outfit: ['服装参考', 'outfit reference'],
  scene: ['场景参考', 'scene reference'],
  anchor: ['首图样张锚点', 'first-image sample anchor'],
}

const REF_ROLE_DIRECTIVES = {
  style: [
    '图 {n} 为画风参考：只取笔触、配色、肌理与版式比例，禁止照抄其中的文字与主体。',
    'Image {n} is a style reference: take only brushwork, palette, texture and layout proportions; never copy its text or subjects.',
  ],
  anchor: [
    '图 {n} 为首图样张锚点：只继承版式留白、字重层级、配色肌理，禁止照抄标题文字与主体构图。',
    'Image {n} is the first-image sample anchor: inherit only layout whitespace, type hierarchy, palette and texture; never copy its headline text or subject composition.',
  ],
  subject: [
    '图 {n} 为主体/角色参考：保持角色外貌、发型与服装特征一致，按当前主题重新绘制。',
    'Image {n} is a subject/character reference: keep appearance, hairstyle and outfit consistent, and redraw for the current theme.',
  ],
  pose: [
    '图 {n} 为姿态参考：参考人物动作与姿态，不照抄背景与文字。',
    'Image {n} is a pose reference: follow the pose and gesture only; do not copy background or text.',
  ],
  composition: [
    '图 {n} 为构图参考：参考画面布局与镜头关系，不照抄主体与文字。',
    'Image {n} is a composition reference: follow framing and layout only; do not copy subjects or text.',
  ],
  outfit: [
    '图 {n} 为服装参考：参考服装款式、材质与配色。',
    'Image {n} is an outfit reference: follow garment style, material and palette.',
  ],
  scene: [
    '图 {n} 为场景参考：参考环境氛围与空间元素。',
    'Image {n} is a scene reference: follow ambience and spatial elements.',
  ],
}

export function refRoleLabel(role, english = false) {
  const labels = REF_ROLE_LABELS[role] ?? REF_ROLE_LABELS.style
  return english ? labels[1] : labels[0]
}

export function refRoleDirective(role, refNumber = 1, english = false) {
  const n = Number.isInteger(refNumber) && refNumber > 0 ? refNumber : 1
  const pair = REF_ROLE_DIRECTIVES[role] ?? REF_ROLE_DIRECTIVES.style
  return (english ? pair[1] : pair[0]).replaceAll('{n}', String(n))
}

/** 漫画旁白/气泡开关的四组合文案。 */
export function comicTags(narration = true, bubble = true) {
  if (narration && bubble) {
    return {
      zh: '【漫画文字规则】允许使用旁白框与对话气泡，文字要短，不写长段解说。',
      en: '[Comic lettering] Narration boxes and speech bubbles are allowed. Keep text short; no long explanatory paragraphs.',
    }
  }
  if (!narration && bubble) {
    return {
      zh: '【漫画文字规则】禁止讲解类旁白框，只允许角色对白气泡，文字要短。',
      en: '[Comic lettering] No explanatory narration boxes. Only character dialogue bubbles are allowed, kept short.',
    }
  }
  if (!narration && !bubble) {
    return {
      zh: '【漫画文字规则】纯视觉无字漫画，不画旁白框与对话气泡，只用画面动作、神态与环境叙事。',
      en: '[Comic lettering] Silent visual comic. No narration boxes or speech bubbles; tell the story purely with action, expression and environment.',
    }
  }
  return {
    zh: '【漫画文字规则】允许叙述性旁白框，不画对话气泡。',
    en: '[Comic lettering] Narrative caption boxes are allowed. Do not draw speech bubbles.',
  }
}

/** SC-021 照片拼手绘：按 layoutVariant 只保留一种构图类型，并按横竖比例切换等分方向。 */
export function photoLayout(prompt, variant = 1, english = false, ratio = '') {
  const v = Number.isInteger(Number(variant)) && Number(variant) >= 1 && Number(variant) <= 7 ? Number(variant) : 1
  const source = String(prompt ?? '')
  const lines = source.split(/\r?\n/)
  const selectedRe = english ? new RegExp(`^\\s*[-–]\\s*\\[Type\\s*0?${v}\\b`) : new RegExp(`^\\s*[-–]\\s*【类型\\s*0?${v}\\b`)
  const anyRe = english ? /^\s*[-–]\s*(?:【类型\s*0?[1-7]\b|\[Type\s*0?[1-7]\b)/ : /^\s*[-–]\s*(?:【类型\s*0?[1-7]\b|\[Type\s*0?[1-7]\b)/
  const kept = lines.filter(line => !anyRe.test(line) || selectedRe.test(line))
  const original = lines.find(line => selectedRe.test(line)) ?? ''
  let horizontal = false
  const parsed = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(ratio ?? '').trim())
  if (parsed) horizontal = Number(parsed[1]) >= Number(parsed[2])
  else horizontal = true
  const base = kept.join('\n').trim()
  const typeName = english ? photoTypesEn[v - 1] : photoTypesZh[v - 1]
  const directive = english
    ? `For this image, use ONLY the selected Type 0${v} (${typeName}). ${horizontal ? 'Side-by-side split: photograph left, artwork right.' : 'Stacked split: photograph above, artwork below.'}`
    : `本张只采用【类型 0${v} · ${typeName}】；${horizontal ? '左右等分，左侧摄影、右侧手绘。' : '上下等分，上方摄影、下方手绘。'}`
  const selectedLine = original.trim().replace(/^[-–]\s*/, '')
  return [base, directive, selectedLine].filter(Boolean).join('\n')
}

/** 判断是否附带画风参考图（model_capabilities.json 强激活策略可省略参考图）。 */
export function shouldAttachStyleReference(styleId, model, catalog, preference = 'auto') {
  if (!styleId) return false
  if (preference === 'never') return false
  if (preference === 'always') return true
  if (!String(styleId).startsWith('local:')) {
    if (!findStyleEntry(catalog, styleId)) {
      throw Object.assign(new Error(`未知的画风编号：${styleId}`), { status: 400 })
    }
  }
  const caps = catalog?.modelCapabilities
  if (!caps || typeof caps !== 'object') return true
  const policy = caps.models?.[model]
  if (!policy || typeof policy !== 'object') return true
  const style = findStyleEntry(catalog, styleId)
  const strongName = policy.styles?.[styleId]?.name_activation === 'strong'
  const strongTraits = policy.traits_activation === 'strong' && Boolean(style?.prompt)
  return !strongName && !strongTraits
}

const escapeRegex = text => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

async function resolveOptionalStyle(root, catalog, id) {
  if (!id) return null
  if (String(id).startsWith('local:')) return resolveStudioStyle(root, catalog, id)
  if (!catalog?.ready) throw Object.assign(new Error('画室资源包尚未就绪，请先同步资源包或配置本地资源目录。'), { status: 503 })
  return resolveStudioStyle(root, catalog, id)
}

function styleBlock(entry, english, labelZh = '画风：', labelEn = 'Visual style: ') {
  const lines = [`${english ? labelEn : labelZh}${entry.name}（${entry.id}）`]
  if (entry.author) lines.push(`${english ? 'Reference style: ' : '参考风格名称：'}${entry.author}`)
  const traits = english ? (entry.promptEn || entry.prompt || '') : (entry.prompt || '')
  if (traits) lines.push(`${english ? 'Pure visual traits (never copy the sample subject): ' : '纯视觉画风特征（禁止照抄示例主体）：'}${traits}`)
  return lines.join('\n')
}

function characterId(c) {
  return typeof c === 'string' ? c : c?.characterId || c?.id || c?.key || c?.libraryId || c?.name
}

export function comicPageCharacters(characters, characterIds) {
  const all = Array.isArray(characters) ? characters.slice(0, 3) : []
  return Array.isArray(characterIds) ? all.filter(c => characterIds.includes(characterId(c))) : all
}

export function comicCharacterNotes(characters, characterIds) {
  const page = comicPageCharacters(characters, characterIds)
  const roles = { protagonist: '主角', supporting: '配角', background: '背景角色' }
  return page.map(c => {
    if (typeof c === 'string') return c.trim()
    if (!c) return ''
    const locks = c.locks ?? {}
    const details = [
      locks.appearance !== false && c.description && (c.locks ? `固定外貌：${c.description}` : c.description),
      c.identity && `身份：${c.identity}`, roles[c.role],
      locks.outfit !== false && c.outfit && `固定服装：${c.outfit}`,
      locks.palette !== false && c.palette && `固定配色：${c.palette}`,
      locks.personality === true && c.personality && `固定性格：${c.personality}`,
      c.notes && `备注：${c.notes}`,
    ]
    for (const relation of Array.isArray(c.relations) ? c.relations : []) {
      if (!relation?.targetId || !relation.label) continue
      const target = page.find(other => other !== c && characterId(other) === relation.targetId)
      if (target?.name) details.push(`与${target.name}的关系：${relation.label}`)
    }
    return [c.name, details.filter(Boolean).join('；')].filter(Boolean).join('：')
  }).filter(Boolean)
}

function characterLines(chars, english) {
  const list = comicCharacterNotes(chars)
  if (!list.length) return ''
  const head = chars.some(c => c?.locks)
    ? (english ? '[Characters] (keep only locked traits consistent across pages)' : '【角色设定】（跨页仅保持标为固定的特征一致）')
    : (english ? '[Characters] (keep appearance and outfit consistent across pages)' : '【角色设定】（跨页保持外貌与服装一致）')
  return `${head}\n- ${list.join('\n- ')}`
}

function promptAttachments(recipe, item, ctx) {
  if (Array.isArray(ctx.attachments)) {
    return ctx.attachments.filter(a => a && typeof a === 'object').map(a => ({ ...a, role: a.role || 'style' }))
  }
  const refs = Array.isArray(item.refs) ? item.refs : (Array.isArray(recipe.refs) ? recipe.refs : [])
  return refs.filter(r => r && typeof r === 'object').map(r => ({ ...r, role: r.role || 'style' }))
}

const cleanText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

/**
 * 按设计文档 3.3 的固定顺序组装提示词。
 * @returns {Promise<{prompt:string,promptZh:string,promptEn:string,language:string,mode:string,refs:object,blocked:string[]}>}
 */
export async function composeStudioPrompt(recipe = {}, item = {}, ctx = {}) {
  const root = ctx.root ?? ''
  const catalog = ctx.catalog ?? null
  const r = recipe && typeof recipe === 'object' ? recipe : {}
  const it = item && typeof item === 'object' ? item : {}
  const libraryText = typeof it.promptLibraryText === 'string' && it.promptLibraryText.trim()
    ? it.promptLibraryText.trim()
    : (typeof r.promptLibraryText === 'string' ? r.promptLibraryText.trim() : '')
  const libraryMode = libraryText && (it.promptLibraryText?.trim() ? it.promptLibraryMode : r.promptLibraryMode)
  if (libraryText.length > STUDIO_PROMPT_MAX_CHARS) throw Object.assign(new Error('提示词超过 16000 字，无法提交，请删减后重试。'), { status: 400 })
  const isComic = ctx.mode === 'comic'
  const book = isComic && r.comic?.book === true
  const scene = isComic && it.scene ? [cleanText(it.scene.name, 80), cleanText(it.scene.description, 600)].filter(Boolean).join('：') : ''
  if (libraryMode === 'raw' && !book && !scene) {
    let terms = Array.isArray(ctx.blocklist) ? ctx.blocklist : null
    if (!terms) { try { terms = await loadCoverBlocklist() } catch { terms = [] } }
    const blocked = terms.filter(term => term && libraryText.toLowerCase().includes(String(term).toLowerCase()))
    if (blocked.length) throw Object.assign(new Error(`原始提示词命中禁词：${blocked.join('、')}，请修改后重试。`), { status: 400, blocked })
    return { prompt: libraryText, promptZh: libraryText, promptEn: libraryText, language: 'zh', mode: 'raw', refs: {}, blocked: [] }
  }

  const styleId = typeof r.style === 'string' ? r.style.trim() : ''
  const style2Id = typeof r.style2 === 'string' ? r.style2.trim() : ''
  const fusion = r.fusion === true && Boolean(styleId && style2Id)
  const styleEntry = await resolveOptionalStyle(root, catalog, styleId)
  const style2Entry = fusion ? await resolveOptionalStyle(root, catalog, style2Id) : null

  let layoutId = it.layout !== undefined && it.layout !== null ? String(it.layout).trim() : String(r.layout ?? 'none').trim()
  if (book || !layoutId) layoutId = 'none'
  if (layoutId !== 'none' && layoutId !== 'auto') layoutId = layoutId.toUpperCase()
  let layoutEntry = null
  if (layoutId !== 'none' && layoutId !== 'auto') {
    if (!catalog?.ready) throw Object.assign(new Error('画室资源包尚未就绪，请先同步资源包或配置本地资源目录。'), { status: 503 })
    layoutEntry = resolveStudioLayout(catalog, layoutId)
    layoutId = layoutEntry.id
  } else {
    layoutId = 'none'
  }

  const colorId = typeof r.color === 'string' ? r.color.trim() : ''
  let colorEntry = null
  if (colorId) {
    if (!catalog?.ready) throw Object.assign(new Error('画室资源包尚未就绪，请先同步资源包或配置本地资源目录。'), { status: 503 })
    colorEntry = catalog.colors?.find(c => c.id === colorId.toUpperCase()) ?? null
    if (!colorEntry) throw Object.assign(new Error(`未知的主题色编号：${colorId}`), { status: 400 })
  }
  const toneId = typeof r.tone === 'string' ? r.tone.trim() : ''
  let toneEntry = null
  if (toneId) {
    if (!catalog?.ready) throw Object.assign(new Error('画室资源包尚未就绪，请先同步资源包或配置本地资源目录。'), { status: 503 })
    toneEntry = catalog.tones?.find(t => t.id === toneId.toUpperCase()) ?? null
    if (!toneEntry) throw Object.assign(new Error(`未知的影调编号：${toneId}`), { status: 400 })
  }

  const ratio = (typeof it.ratio === 'string' && it.ratio.trim()) ? it.ratio.trim() : (r.ratio || '1:1')
  const theme = cleanText(it.theme, STUDIO_THEME_MAX)
  const language = outputLanguage(r, { theme })
  let mode = it.mode === 'pure-image' || it.mode === 'graphic-text' ? it.mode : (r.mode === 'pure-image' ? 'pure-image' : 'graphic-text')
  const ecommerce = Boolean(layoutId.startsWith('EC-'))
  if (ecommerce) mode = 'graphic-text'
  if (book) mode = 'pure-image'

  const comicCfg = r.comic && typeof r.comic === 'object' ? r.comic : {}
  const narration = it.narration !== undefined ? it.narration !== false : comicCfg.narration !== false
  const bubble = it.bubble !== undefined ? it.bubble !== false : comicCfg.bubble !== false

  const attachments = promptAttachments(r, it, ctx)
  const outline = seriesOutlineContext(ctx.outline ?? ctx.seriesOutline ?? '')
  const anchorNumber = Number.isInteger(ctx.anchorNumber) && ctx.anchorNumber > 0
    ? ctx.anchorNumber
    : (attachments.findIndex(a => a.role === 'anchor') + 1 || 1)
  const showAnchor = Boolean(ctx.anchor)

  const extraRaw = it.extra !== undefined && it.extra !== null && it.extra !== '' ? it.extra : (r.extra ?? '')
  const extra = cleanText(extraRaw, 1200)
  const mood = cleanText(it.mood !== undefined ? it.mood : r.mood, 200)
  const copyText = mode !== 'pure-image' ? cleanText(it.text, 1600) : ''
  const scenario = cleanText(it.scenario, 200)
  const audience = cleanText(it.audience, 200)
  const prevTheme = cleanText(ctx.prevTheme, 120)
  const rawCharacters = Array.isArray(ctx.characters) ? ctx.characters : comicCfg.characterRefs
  const characters = comicPageCharacters(rawCharacters, it.characterIds)
  const charsBlock = (isComic || characters.length) ? characterLines(characters, false) : ''
  const charsBlockEn = (isComic || characters.length) ? characterLines(characters, true) : ''
  const redraw = ctx.redraw === true || it.redraw === true || it.mode === 'edit'

  const build = english => {
    const blocks = []
    const push = (zh, en) => {
      const value = english ? en : zh
      if (typeof value === 'string' && value.trim()) blocks.push(value)
    }

    if (attachments.length) {
      const head = english
        ? '[Reference images] The attached images are numbered in order. Use each strictly for its marked role and never copy their text or unrelated subjects:'
        : '【参考图使用说明】所附图片按顺序编号，请严格按各自用途使用，不得照抄参考图中的文字与无关主体：'
      const list = attachments.map((a, i) => {
        const owner = a.characterName ? `（${a.characterName} · ${a.type || (english ? 'primary' : '主图')}）` : ''
        return `${english ? 'Image' : '图'} ${i + 1}${english ? ': ' : '：'}${refRoleLabel(a.role, english)}${owner}`
      })
      blocks.push(`${head}\n${list.join('\n')}`)
      const hasStyleRef = attachments.some(a => a.role === 'style' || a.role === 'anchor')
      if (hasStyleRef) blocks.push(english ? STYLE_ISOLATION_EN : STYLE_ISOLATION_ZH)
      attachments.forEach((a, i) => {
        if (a.characterName) {
          blocks.push(english ? `Image ${i + 1} applies only to ${a.characterName}; follow the character's locked traits.` : `图 ${i + 1} 仅供${a.characterName}参考，按角色设定中的锁定项使用。`)
        } else if (['style', 'anchor', 'subject', 'pose', 'composition', 'outfit', 'scene'].includes(a.role)) {
          blocks.push(refRoleDirective(a.role, i + 1, english))
        }
      })
    }

    if (styleEntry) {
      if (fusion && style2Entry) {
        blocks.push(styleBlock(styleEntry, english, '角色／主体画风：', 'Character / subject style: '))
        blocks.push(styleBlock(style2Entry, english, '场景／环境画风：', 'Scene / environment style: '))
        blocks.push(english ? FUSION_PRINCIPLE_EN : FUSION_PRINCIPLE_ZH)
      } else {
        blocks.push(styleBlock(styleEntry, english))
      }
    }

    if (colorEntry) {
      const colorText = english ? (colorEntry.promptEn || colorEntry.prompt) : colorEntry.prompt
      push(colorText, colorText)
    }

    if (theme) push(`主题：${theme}`, `Theme: ${theme}`)
    if (scene) push(`【固定场景】${scene}。保持空间布局、地标、光线与色调一致，可随剧情改变视角。`,
      `[Fixed scene] ${scene}. Keep spatial layout, landmarks, lighting and palette consistent across viewpoints.`)
    if (scenario) push(`业务场景：${scenario}`, `Scenario: ${scenario}`)
    if (audience) push(`目标受众：${audience}`, `Audience: ${audience}`)
    if (charsBlock) push(charsBlock, charsBlockEn)
    if (isComic && Array.isArray(it.characterIds)) {
      if (!it.characterIds.length) push('【空镜】只画环境与物件，不出现故事角色，忽略上下文中提到的人物。', '[Empty shot] Show only the setting and objects. No characters, even if mentioned in the story context.')
      else if (characters.length) push('本页仅绘制上述出场角色，不从总纲、上一页或参考图引入其他人物。', 'Only show the listed cast. Do not add characters from the outline, previous page or reference images.')
    }
    if (prevTheme) push(`【上一页剧情摘要】${prevTheme}`, `[Previous page summary] ${prevTheme}`)

    push(`画幅比例：${ratio}`, `Aspect ratio: ${ratio}`)

    if (toneEntry) {
      const toneName = english ? (toneEntry.nameEn || toneEntry.name) : toneEntry.name
      const toneDesc = english ? (toneEntry.promptEn || toneEntry.prompt) : toneEntry.prompt
      push(`影调：${toneName}。${toneDesc}`, `Tone: ${toneName}. ${toneDesc}`)
    }

    if (r.whitespace === 'moderate' || r.whitespace === 'high') {
      const ws = whitespaceModes[r.whitespace]
      push(ws[0], ws[1])
    }

    const briefLines = []
    if (extra) briefLines.push(extra)
    if (mood) briefLines.push(english ? `Mood: ${mood}` : `情绪补充：${mood}`)
    if (briefLines.length) {
      const brief = briefLines.join('\n')
      push(`画面要求：${brief}`, `Art direction: ${brief}`)
    }

    if (copyText) push(`画面文案：${copyText}`, `Copy to render: ${copyText}`)

    if (layoutEntry) {
      let template = english ? (layoutEntry.promptEn || layoutEntry.prompt) : layoutEntry.prompt
      if (layoutEntry.id === 'SC-021') {
        const itemVariant = Number(it.layoutVariant)
        const recipeVariant = Number(r.layoutVariant)
        const variant = Number.isInteger(itemVariant) && itemVariant >= 1 && itemVariant <= 7
          ? itemVariant
          : (Number.isInteger(recipeVariant) && recipeVariant >= 1 && recipeVariant <= 7 ? recipeVariant : 1)
        template = photoLayout(template, variant, english, ratio)
      }
      push(`排版图型（${layoutEntry.id}）：\n${template}`, `Layout (${layoutEntry.id}):\n${template}`)
    }

    if (redraw) push(redrawZh, redrawEn)

    if (mode === 'pure-image') {
      push(pureSuffix, pureSuffixEn)
    } else if (!(isComic && narration === false)) {
      push(graphicSuffix, graphicSuffixEn)
    }

    if (book) {
      if (outline) push(`故事背景（仅供理解）：${outline}`, `Story context only: ${outline}`)
      push('【绘本插画】只画本页的一幅完整插画，禁止漫画分格、气泡、旁白框及任何文字。',
        '[Picture book] One continuous illustration of this page only. No panels, speech bubbles, captions or lettering.')
      if (it.spread === true) push('【跨页】左右画面自然贯通，中心装订线仅保留连续背景，人物、面部与关键物件避开中缝，不画折痕。',
        '[Double-page spread] Continuous background across the center gutter. Keep characters, faces and key objects away from the center. No visible seam.')
    } else if (isComic) {
      const tags = comicTags(narration, bubble)
      push(tags.zh, tags.en)
    }

    if (outline && !book) {
      push(`${SERIES_ANCHOR_PREFIX}${outline}`, `${SERIES_ANCHOR_PREFIX_EN} ${outline}`)
    }
    if (ctx.mode === 'series') push(SERIES_SINGLE_FRAME_RULE_ZH, SERIES_SINGLE_FRAME_RULE_EN)

    if (showAnchor) push(anchorDirective(anchorNumber, false), anchorDirective(anchorNumber, true))
    return blocks.join('\n\n')
  }

  const promptZhRaw = [build(false), libraryText].filter(Boolean).join('\n\n')
  const promptEnRaw = [build(true), libraryText].filter(Boolean).join('\n\n')
  if (libraryText && (promptZhRaw.length > STUDIO_PROMPT_MAX_CHARS || promptEnRaw.length > STUDIO_PROMPT_MAX_CHARS)) {
    throw Object.assign(new Error('融合后的提示词超过 16000 字，无法提交，请删减后重试。'), { status: 400 })
  }

  let terms = Array.isArray(ctx.blocklist) ? ctx.blocklist : null
  if (!terms) {
    try { terms = await loadCoverBlocklist() } catch { terms = [] }
  }
  const blocked = []
  const sanitize = text => {
    let clean = String(text ?? '')
    for (const term of terms) {
      if (!term) continue
      const re = new RegExp(escapeRegex(term), 'gi')
      if (re.test(clean)) {
        if (!blocked.includes(term)) blocked.push(term)
        clean = clean.replace(re, '')
      }
    }
    return clean.length > STUDIO_PROMPT_MAX_CHARS ? clean.slice(0, STUDIO_PROMPT_MAX_CHARS) : clean
  }
  const promptZh = sanitize(promptZhRaw)
  const promptEn = sanitize(promptEnRaw)
  const prompt = language === 'en'
    ? promptEn
    : language === 'both' ? `${promptZh}\n\n--- English ---\n\n${promptEn}` : promptZh

  return {
    prompt,
    promptZh,
    promptEn,
    language,
    mode,
    refs: {
      style: styleId || null,
      style2: fusion ? style2Id : null,
      layout: layoutEntry ? layoutEntry.id : null,
      color: colorId ? colorId.toUpperCase() : null,
      tone: toneId ? toneId.toUpperCase() : null,
    },
    blocked,
  }
}

export { findBlocked }

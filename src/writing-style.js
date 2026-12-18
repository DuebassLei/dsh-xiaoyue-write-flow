// 服务端个人写作风格模块：中性 skill 渲染、内容哈希漂移检测、安全备份、应用与一键恢复。
import { createHash, randomUUID } from 'node:crypto'
import { access, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { callModel, extractJson } from './ai.js'
import { HOOKS, HOOK_IDS } from './article.js'
import {
  canApply,
  extractPrincipleBlock,
  extractPrinciplesSection,
  listAppliedPrincipleIds,
  removePrincipleBlock,
  renderPrincipleBlock,
  replacePrinciplesSection,
  upsertPrincipleBlock,
  validPrincipleId,
} from './review-growth/principles.js'
import { buildSampleBundle, normalizeStyleProfile } from './writing-style-shared.js'
import { isWritingStylePresetId, listWritingStylePresets, resolveWritingStylePreset } from './writing-style-presets.js'

export const MANAGED_MARKER = 'managed_by: dsh-xiaoyue-write-flow-personal-style'
export const PRINCIPLE_SKILL_TARGETS = ['writer', 'headline']

const BUNDLED_SKILLS = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills')
const PROFILE_FILE = 'style-profile.json'
const LIBRARY_FILE = 'style-library.json'
const SCOPE_NAMES = ['writer', 'headline']
const skillFileLocks = new Map()

/** 按 (skillsDir, skillName) 串行化所有技能文件写操作，防止并发覆盖。 */
export function withSkillFileLock(skillsDir, name, fn) {
  const key = `${skillsDir}::${name}`
  const prev = skillFileLocks.get(key) ?? Promise.resolve()
  const next = prev.then(fn)
  const tail = next.then(() => {}, () => {}).finally(() => {
    if (skillFileLocks.get(key) === tail) skillFileLocks.delete(key)
  })
  skillFileLocks.set(key, tail)
  return next
}

export function fileContentHash(text) {
  return createHash('sha256').update(String(text ?? '').replace(/\r\n?/g, '\n'), 'utf8').digest('hex')
}

export function extractInsightsSection(base) {
  const lines = String(base ?? '').replace(/\r\n?/g, '\n').split('\n')
  const start = lines.findIndex(line => /^## 数据复盘规则\s*$/.test(line))
  if (start === -1) return null
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (/^## /.test(lines[i])) { end = i; break }
  }
  return lines.slice(start, end).join('\n').trimEnd()
}

export function replaceInsightsSection(base, section) {
  const normalized = String(base ?? '').replace(/\r\n?/g, '\n')
  const cleanSection = String(section ?? '').replace(/\r\n?/g, '\n').trimEnd()
  const lines = normalized.split('\n')
  const start = lines.findIndex(line => /^## 数据复盘规则\s*$/.test(line))
  if (start === -1) {
    if (!normalized) return `${cleanSection}\n`
    const sep = normalized.endsWith('\n\n') ? '' : normalized.endsWith('\n') ? '\n' : '\n\n'
    return `${normalized}${sep}${cleanSection}\n`
  }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (/^## /.test(lines[i])) { end = i; break }
  }
  const before = lines.slice(0, start)
  const after = lines.slice(end)
  const sectionLines = cleanSection.split('\n')
  if (after.length === 0) return `${[...before, ...sectionLines].join('\n')}\n`
  return [...before, ...sectionLines, '', ...after].join('\n')
}

async function atomicWrite(filePath, content) {
  await mkdir(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${randomUUID()}.tmp`
  try {
    await writeFile(tmp, content, { mode: 0o600 })
    await rename(tmp, filePath)
  } catch (err) {
    await unlink(tmp).catch(() => {})
    throw err
  }
}

async function atomicWriteVerified(filePath, content, { writeImpl = writeFile, renameImpl = rename } = {}) {
  await mkdir(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${randomUUID()}.tmp`
  try {
    await writeImpl(tmp, content, { mode: 0o600 })
    await renameImpl(tmp, filePath)
  } catch (err) {
    await unlink(tmp).catch(() => {})
    throw err
  }
  const readBack = await readFile(filePath, 'utf8')
  if (fileContentHash(readBack) !== fileContentHash(content)) {
    throw Object.assign(new Error('技能文件写入后读回校验失败，请重试。'), { status: 500, code: 'SKILL_READBACK_MISMATCH' })
  }
  return readBack
}

async function readOptional(filePath) {
  try {
    return await readFile(filePath, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
}

async function fileExists(filePath) {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

function stripSectionByHeading(text, headingRe) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const start = lines.findIndex(line => headingRe.test(line))
  if (start === -1) return lines.join('\n').trim()
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (/^## /.test(lines[i])) { end = i; break }
  }
  lines.splice(start, end - start)
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

function stripManagedSectionsForHash(text) {
  const withoutInsights = stripSectionByHeading(text, /^## 数据复盘规则\s*$/)
  return stripSectionByHeading(withoutInsights, /^## 个人写作准则\s*$/)
}

function contentHash(_name, text) {
  return createHash('sha256').update(stripManagedSectionsForHash(text), 'utf8').digest('hex')
}

function preserveManagedSections(rendered, existingMd = '') {
  let out = rendered
  const insightsSection = extractInsightsSection(existingMd)
  if (insightsSection) out = replaceInsightsSection(out, insightsSection)
  const principlesSection = extractPrinciplesSection(existingMd)
  if (principlesSection) out = replacePrinciplesSection(out, principlesSection)
  return out
}

function formatTimestamp(date = new Date()) {
  const pad = n => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

async function backupExistingFile(skillsDir, name, existingText) {
  const baseName = `${name}.md.bak`
  const basePath = join(skillsDir, baseName)
  if (!(await fileExists(basePath))) {
    await atomicWrite(basePath, existingText)
    return baseName
  }
  const stamp = formatTimestamp()
  let candidate = `${baseName}.${stamp}`
  let idx = 1
  while (await fileExists(join(skillsDir, candidate))) {
    idx += 1
    candidate = `${baseName}.${stamp}-${idx}`
  }
  await atomicWrite(join(skillsDir, candidate), existingText)
  return candidate
}

function bulletList(items, fallback) {
  if (!items?.length) return `- ${fallback}`
  return items.map(item => `- ${item}`).join('\n')
}

/**
 * 渲染中性的个人 writer.md：注入结构化风格特征与原文代表句，强制保留管道契约、防 AI 味底线及既有托管段（## 数据复盘规则 / ## 个人写作准则）。
 */
export function renderWriterSkill(rawProfile, existingWriterMd = '') {
  const profile = normalizeStyleProfile(rawProfile)
  const sections = [
    '---',
    'name: writer',
    `description: 个人写作风格（${profile.name}）`,
    MANAGED_MARKER,
    '---',
    '',
    `# 个人写作风格：${profile.name}`,
    '',
    '## 一句话定位',
    '',
    profile.summary,
    '',
    '## 语气与读者视角',
    '',
    bulletList(profile.voice, '像跟熟人面对面聊天一样自然表达，不端着、不说教'),
    '',
    '## 开头与行文节奏',
    '',
    bulletList(profile.rhythm, '开头直接切入具体场景或问题，段落短促清晰，长短句交替'),
    '',
  ]

  if (profile.phrases.length) {
    sections.push('## 常用表达与口头禅（自然穿插，不要每段硬塞）', '', bulletList(profile.phrases, ''), '')
  }

  sections.push(
    '## 个人雷区与去 AI 味底线',
    '',
    bulletList(
      [
        ...(profile.taboos.length ? [`尽量避免使用以下词句：${profile.taboos.join('、')}`] : []),
        '避免空洞排比、宏大叙事、三段论式总结和机械过渡词（如「值得注意的是」「综上所述」「不可否认」）',
        '有具体事实、数字或亲历细节就落到实处，不靠形容词堆砌情绪',
        '正文尽量用逗号和口语顺接把因果动作连贯说清，单段以 30–75 字意群为主长短交错，避免连续切碎短句，也不要高频使用冒号解释、顿号长清单或滥用「」框普通词',
        '不要用「老老实实/清清楚楚/好巧不巧/小彩蛋」这类演戏腔叠词或「问题在于/这里有个小前提/丑话说在前面」这类元框架路标，直接说事',
        '段落讲完事实或真实反应即可自然收住，不要每段结尾都补抽象总结或对仗金句',
      ],
      '',
    ),
    '',
  )

  if (profile.excerpts.length) {
    sections.push(
      '## 原文代表句（学习节奏与语感，不要照抄原文事实）',
      '',
      ...profile.excerpts.map(excerpt => `> ${excerpt}`),
      '',
    )
  }

  if (profile.userNote) {
    sections.push('## 作者补充偏好', '', `- ${profile.userNote}`, '')
  }

  sections.push(
    '## 结构与输出契约（不可破坏）',
    '',
    '- 整篇成稿第一行用 `# 标题`，正文分节使用 `## 小标题 | 英文关键词`（竖线后按该节内容提炼 1–2 个简短全大写英文词组，用 ` · ` 连接，如 `LAUNCH · DISTRIBUTION`，不要写 `PART 01` 这类固定编号或空泛套话）。',
    '- 不编造真实细节、数据或经历；仅在本次任务要求标记待补内容时使用 `[可补：具体要补什么]`。',
    '- 仅在本次任务要求标记截图时，才用 `[截图：画面内容说明]`。',
    '- 保持 Markdown 干净，不输出额外解释性开场白。',
    '',
  )

  return preserveManagedSections(sections.join('\n'), existingWriterMd)
}

/**
 * 渲染中性的个人 headline.md：注入标题与摘要习惯，强制保留 HOOK_IDS 与 JSON 输出契约，并原样保留已有 ## 数据复盘规则。
 */
export function renderHeadlineSkill(rawProfile, existingHeadlineMd = '') {
  const profile = normalizeStyleProfile(rawProfile)
  const hookList = HOOK_IDS.map(id => `- \`${id}\`：${HOOKS[id]}`).join('\n')

  const base = [
    '---',
    'name: headline',
    `description: 个人标题与摘要风格（${profile.name}）`,
    MANAGED_MARKER,
    '---',
    '',
    `# 个人标题与摘要风格：${profile.name}`,
    '',
    '## 风格基调',
    '',
    `- 整体定位：${profile.summary}`,
    `- 标题长度偏好：${profile.headline.lengthRange}`,
    `- 标点与语气：${profile.headline.punctuation}`,
    `- 摘要风格：${profile.headline.summaryStyle}`,
    '',
    '## 偏好的开头钩子与切入角度',
    '',
    bulletList(profile.headline.hooks, '贴合正文真实看点，先给读者一个明确理由点进来'),
    '',
    '## 禁区',
    '',
    bulletList(
      [
        ...(profile.taboos.length ? [`标题和摘要中避免：${profile.taboos.join('、')}`] : []),
        '不写标题党空话，不透支正文兑现不了的承诺',
      ],
      '',
    ),
    '',
    '## 输出契约（严格遵守）',
    '',
    '必须只输出一个 JSON 对象，包含 `titles`、`summary`、`recommendationReason` 字段：',
    '- `summary`：严格控制在 50 字以内（建议 25～45 字），用 1 句话直击核心看点或反差，短小精悍，不要写成整段提要；',
    '- 每个标题对象的 `hook` 字段只能从以下值中选择：',
    '',
    hookList,
    '',
  ].join('\n')

  return preserveManagedSections(base, existingHeadlineMd)
}

async function readSavedRecord(root) {
  const raw = await readOptional(join(root, PROFILE_FILE))
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

async function readLibrary(root) {
  const raw = await readOptional(join(root, LIBRARY_FILE))
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    const entries = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    const out = {}
    for (const [id, entry] of Object.entries(entries)) {
      if (!entry || typeof entry !== 'object') continue
      out[id] = {
        name: String(entry.name ?? ''),
        profile: normalizeStyleProfile(entry.profile ?? {}),
        addedAt: entry.addedAt ?? null,
        updatedAt: entry.updatedAt ?? null,
      }
    }
    return out
  } catch {
    return null
  }
}

async function writeLibrary(root, library) {
  await atomicWrite(join(root, LIBRARY_FILE), JSON.stringify(library, null, 2))
}

/**
 * 读取工作区可用的全部写作风格档案：内置预设 + 本机档案库 + 当前启用档案。
 * 兼容旧单档案 style-profile.json：其中的 profile 会作为 id='mine' 的本机档案呈现（不写库文件）。
 */
export async function readStyleLibrary(root) {
  const [saved, library] = await Promise.all([readSavedRecord(root), readLibrary(root)])
  const entries = { ...(library ?? {}) }

  // 兼容旧单档案：只有没带 presetId（或 presetId 为 mine）的 profile 才当作本机个人档案
  const savedPresetId = typeof saved?.presetId === 'string' ? saved.presetId : null
  const legacy = saved?.profile && (!savedPresetId || savedPresetId === 'mine') ? normalizeStyleProfile(saved.profile) : null
  if (legacy && !entries.mine) entries.mine = { name: legacy.name, profile: legacy, addedAt: null, updatedAt: saved.updatedAt ?? null }

  const state = (await readStyleState(root)) ?? { active: false }
  const currentId = state.active ? (saved?.presetId ?? 'mine') : (saved?.presetId ?? null)

  const presetList = listWritingStylePresets()
  const presetIds = new Set(presetList.map(preset => preset.id))
  const presets = presetList.map(preset => ({
    ...preset,
    source: 'preset',
    profile: null,
    saved: false,
    active: Boolean(state.active) && preset.id === currentId,
    updatedAt: null,
  }))
  // 预设禁用时落库的快照（id 相同）不再列进本机档案，避免和预设列表重复
  const savedEntries = Object.entries(entries)
    .filter(([id]) => !presetIds.has(id))
    .map(([id, entry]) => ({
      id,
      name: entry.name || entry.profile.name,
      tagline: entry.profile.summary,
      source: id === 'mine' ? 'personal' : 'local',
      profile: entry.profile,
      saved: true,
      active: Boolean(state.active) && id === currentId,
      updatedAt: entry.updatedAt ?? null,
    }))

  return {
    presets,
    saved: savedEntries,
    activeId: state.active ? currentId : null,
    activeName: state.active ? (entries[currentId]?.profile.name ?? currentId) : null,
  }
}

/**
 * 读取工作区当前个人写作风格状态。active 与 scopes 一律以磁盘实际托管文件为准。
 */
export async function readStyleState(root) {
  const skillsDir = join(root, 'skills')
  const [saved, writerDisk, headlineDisk, writerBak, headlineBak] = await Promise.all([
    readSavedRecord(root),
    readOptional(join(skillsDir, 'writer.md')),
    readOptional(join(skillsDir, 'headline.md')),
    fileExists(join(skillsDir, 'writer.md.bak')),
    fileExists(join(skillsDir, 'headline.md.bak')),
  ])

  const scopes = {
    writer: Boolean(writerDisk && writerDisk.includes(MANAGED_MARKER)),
    headline: Boolean(headlineDisk && headlineDisk.includes(MANAGED_MARKER)),
  }

  return {
    active: scopes.writer || scopes.headline,
    scopes,
    profile: saved?.profile ? normalizeStyleProfile(saved.profile) : null,
    presetId: typeof saved?.presetId === 'string' ? saved.presetId : null,
    sampleCount: Number(saved?.sampleCount ?? 0),
    sampleTitles: Array.isArray(saved?.sampleTitles) ? saved.sampleTitles : [],
    updatedAt: saved?.updatedAt ?? null,
    hasBackup: { writer: writerBak, headline: headlineBak },
  }
}

async function deactivateManagedSkill(skillsDir, name, existingText) {
  const filePath = join(skillsDir, `${name}.md`)
  const latestInsights = extractInsightsSection(existingText)
  const latestPrinciples = extractPrinciplesSection(existingText)
  if (!latestInsights && !latestPrinciples) {
    await unlink(filePath)
    return { preservedInsights: false, preservedPrinciples: false }
  }
  const bundled = await readFile(join(BUNDLED_SKILLS, `${name}.md`), 'utf8')
  const rebuilt = preserveManagedSections(bundled, existingText)
  await atomicWriteVerified(filePath, rebuilt)
  return { preservedInsights: Boolean(latestInsights), preservedPrinciples: Boolean(latestPrinciples) }
}

/**
 * 启用或更新个人写作风格。
 * - 自动对客户端提交的 profile 重新规范化。
 * - profileId 可为内置预设 ID（presetId 字段）或本机档案库 ID；启用时该档案会同步进档案库以便日后切回。
 * - 若目标文件为非托管文件或相对上次生成哈希有手改漂移，先做不覆盖旧备份的 .bak / 带时间戳备份。
 * - 若取消某个之前启用的 scope，自动清理对应的托管文件（若存在手改漂移则先备份再停用，并保留 headline.md 中的 ## 数据复盘规则）。
 */
export async function applyWritingStyle(
  root,
  rawProfile,
  { scopes = { writer: true, headline: true }, sampleTitles, profileId } = {},
) {
  const targetScopes = {
    writer: scopes?.writer !== false,
    headline: scopes?.headline !== false,
  }
  if (!targetScopes.writer && !targetScopes.headline) {
    throw Object.assign(new Error('请至少勾选一个生效范围（写正文或出标题）。'), { status: 400 })
  }

  const profile = normalizeStyleProfile(rawProfile)
  const cleanProfileId = typeof profileId === 'string' ? profileId.trim() : ''
  const isPreset = cleanProfileId ? isWritingStylePresetId(cleanProfileId) : false
  if (cleanProfileId && !isPreset && !/^[\w-]{1,64}$/.test(cleanProfileId)) {
    throw Object.assign(new Error('无效的风格档案 ID。'), { status: 400 })
  }
  const activeProfileId = cleanProfileId || 'mine'

  const skillsDir = join(root, 'skills')
  await mkdir(skillsDir, { recursive: true })
  const saved = (await readSavedRecord(root)) ?? {}
  const prevHashes = saved.managedHashes ?? {}
  const nextHashes = { ...prevHashes }

  const written = []
  const removed = []
  const backedUp = []

  for (const name of SCOPE_NAMES) {
    await withSkillFileLock(skillsDir, name, async () => {
      const filePath = join(skillsDir, `${name}.md`)
      const existing = await readOptional(filePath)

      if (targetScopes[name]) {
        if (existing != null) {
          const isManaged = existing.includes(MANAGED_MARKER)
          const matchesLastHash = Boolean(prevHashes[name]) && contentHash(name, existing) === prevHashes[name]
          if (!isManaged || !matchesLastHash) {
            backedUp.push(await backupExistingFile(skillsDir, name, existing))
          }
        }
        const rendered = name === 'writer'
          ? renderWriterSkill(profile, existing ?? '')
          : renderHeadlineSkill(profile, existing ?? '')
        await atomicWriteVerified(filePath, rendered)
        nextHashes[name] = contentHash(name, rendered)
        written.push(name)
      } else if (existing != null) {
        const isManaged = existing.includes(MANAGED_MARKER)
        const matchesLastHash = Boolean(prevHashes[name]) && contentHash(name, existing) === prevHashes[name]
        if (isManaged) {
          if (!matchesLastHash) {
            backedUp.push(await backupExistingFile(skillsDir, name, existing))
          }
          await deactivateManagedSkill(skillsDir, name, existing)
          nextHashes[name] = null
          removed.push(name)
        }
      }
    })
  }

  const titles = Array.isArray(sampleTitles)
    ? sampleTitles.map(t => String(t ?? '').trim().slice(0, 60)).filter(Boolean)
    : (Array.isArray(saved.sampleTitles) ? saved.sampleTitles : [])

  const record = {
    version: profile.version,
    active: true,
    scopes: targetScopes,
    profile,
    presetId: activeProfileId,
    sampleCount: titles.length || Number(saved.sampleCount ?? 0),
    sampleTitles: titles,
    managedHashes: nextHashes,
    updatedAt: new Date().toISOString(),
  }
  // 先把当前激活的个人档案归档进库，再写新的 style-profile.json 与档案库，避免旧档案丢失。
  await archiveLegacyMine(root)
  await atomicWrite(join(root, PROFILE_FILE), JSON.stringify(record, null, 2))

  // 同步档案库：启用的档案（含内置预设的当前版本）落库，日后切回无需重新分析。
  const library = (await readLibrary(root)) ?? {}
  const prevEntry = library[activeProfileId]
  library[activeProfileId] = {
    name: profile.name,
    profile,
    addedAt: prevEntry?.addedAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  await writeLibrary(root, library)

  return {
    state: await readStyleState(root),
    written,
    removed,
    backedUp,
  }
}

/**
 * 若存在尚未进档案库的个人档案（旧单文件时代没有 presetId，或当前激活的是个人档案），先归档进库，避免切换后丢失。
 */
async function archiveLegacyMine(root) {
  const [saved, library] = await Promise.all([readSavedRecord(root), readLibrary(root)])
  if (!saved?.profile || library?.mine) return
  const presetId = typeof saved.presetId === 'string' ? saved.presetId : null
  if (presetId && presetId !== 'mine') return
  const lib = library ?? {}
  lib.mine = {
    name: String(saved.profile.name ?? ''),
    profile: normalizeStyleProfile(saved.profile),
    addedAt: saved.updatedAt ?? new Date().toISOString(),
    updatedAt: saved.updatedAt ?? null,
  }
  await writeLibrary(root, lib)
}

/**
 * 在已保存的档案之间切换当前生效风格：复用 applyWritingStyle 的托管写入、漂移备份与哈希机制。
 */
export async function switchWritingStyle(root, profileId, { scopes, sampleTitles } = {}) {
  const cleanId = typeof profileId === 'string' ? profileId.trim() : ''
  if (!cleanId) {
    throw Object.assign(new Error('请提供要切换的风格档案 ID。'), { status: 400 })
  }

  await archiveLegacyMine(root)

  const preset = resolveWritingStylePreset(cleanId)
  const [saved, library] = await Promise.all([readSavedRecord(root), readLibrary(root)])
  const mineProfile = library?.mine?.profile ?? null
  const entry = preset ? null : (cleanId === 'mine' ? mineProfile : library?.[cleanId])
  if (!preset && !entry) {
    throw Object.assign(
      cleanId === 'mine'
        ? new Error('个人风格档案不存在，请先导入文章或应用一次个人风格。')
        : new Error(`风格档案不存在：${cleanId}`),
      { status: 404 },
    )
  }

  const profile = preset ? preset.profile : entry
  const savedTitles = Array.isArray(saved?.sampleTitles) ? saved.sampleTitles : undefined
  const targetScopes = scopes
    ? { writer: scopes?.writer !== false, headline: scopes?.headline !== false }
    : (saved?.scopes ?? { writer: true, headline: true })

  const result = await applyWritingStyle(root, profile, {
    scopes: targetScopes,
    sampleTitles: Array.isArray(sampleTitles) ? sampleTitles : savedTitles,
    profileId: cleanId,
  })
  return { ...result, switchedTo: { id: cleanId, name: profile.name } }
}

// ---------- 手动建档：不用范文，界面直接填名称与口吻描述 ----------

const CUSTOM_STYLE_ID = /^custom-[\w-]{1,64}$/

function cleanCustomStyleId(raw) {
  const id = String(raw ?? '').trim()
  if (!CUSTOM_STYLE_ID.test(id)) {
    throw Object.assign(new Error('自定义口吻 ID 必须以 custom- 开头，且只含字母、数字、下划线或连字符（最长 64 位）。'), { status: 400 })
  }
  return id
}

/**
 * 手动新建或更新一条写作口吻档案：纯文字描述即可落库，不跑 AI 分析。
 * activate=true 时顺带启用（复用 applyWritingStyle 的托管写入与档案落库）。
 */
export async function saveManualStyle(root, { id, name, profile: rawProfile, activate = false, scopes } = {}) {
  const cleanId = id ? cleanCustomStyleId(id) : `custom-${randomBytes(6).toString('hex')}`
  if (RESERVED_STYLE_IDS.includes(cleanId)) {
    throw Object.assign(new Error(`该 ID 已被内置预设占用：${cleanId}`), { status: 400 })
  }

  const library = (await readLibrary(root)) ?? {}
  const prevEntry = library[cleanId]
  if (!prevEntry && RESERVED_STYLE_IDS.includes(cleanId)) {
    throw Object.assign(new Error(`该 ID 已被内置预设占用：${cleanId}`), { status: 400 })
  }

  const profile = normalizeStyleProfile({
    ...(rawProfile ?? {}),
    name: String(name ?? '').trim() || prevEntry?.name || '我的写作风格',
  })

  if (activate) {
    // applyWritingStyle 会同步把档案写进库，这里不再重复落库。
    const result = await applyWritingStyle(root, profile, { scopes, profileId: cleanId })
    return { ...result, savedId: cleanId, profile }
  }

  library[cleanId] = {
    name: profile.name,
    profile,
    addedAt: prevEntry?.addedAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  await writeLibrary(root, library)
  return {
    state: await readStyleState(root),
    savedId: cleanId,
    profile,
  }
}

/**
 * 删除一条手动建的口吻档案；若删的是当前生效档案，先恢复内置默认风格。
 */
export async function deleteManualStyle(root, profileId) {
  const cleanId = typeof profileId === 'string' ? profileId.trim() : ''
  if (!CUSTOM_STYLE_ID.test(cleanId)) {
    throw Object.assign(new Error('只能删除 custom- 开头的手动档案，内置预设与历史档案不可删。'), { status: 400 })
  }
  const library = await readLibrary(root)
  if (!library?.[cleanId]) {
    throw Object.assign(new Error(`风格档案不存在：${cleanId}`), { status: 404 })
  }

  const saved = await readSavedRecord(root)
  const wasActive = Boolean(saved?.active) && saved?.presetId === cleanId
  if (wasActive) {
    await restoreDefaultStyle(root)
  }

  const next = { ...library }
  delete next[cleanId]
  await writeLibrary(root, next)
  return {
    state: await readStyleState(root),
    deletedId: cleanId,
    deactivated: wasActive,
  }
}

/**
 * 恢复默认风格（或恢复启用前的 .bak 备份），绝不触碰内置 skills/，且保留启用期间更新的 ## 数据复盘规则。
 */
export async function restoreDefaultStyle(root, { restoreBackup = false } = {}) {
  const skillsDir = join(root, 'skills')
  const saved = (await readSavedRecord(root)) ?? {}
  const prevHashes = saved.managedHashes ?? {}
  const removed = []
  const restored = []
  const backedUp = []
  let preservedInsights = false
  let preservedPrinciples = false

  for (const name of SCOPE_NAMES) {
    await withSkillFileLock(skillsDir, name, async () => {
      const filePath = join(skillsDir, `${name}.md`)
      const bakPath = join(skillsDir, `${name}.md.bak`)
      const existing = await readOptional(filePath)
      const bakContent = restoreBackup ? await readOptional(bakPath) : null
      const isManaged = Boolean(existing && existing.includes(MANAGED_MARKER))
      const matchesLastHash = Boolean(existing && prevHashes[name]) && contentHash(name, existing) === prevHashes[name]
      const latestInsights = existing ? extractInsightsSection(existing) : null
      const latestPrinciples = existing ? extractPrinciplesSection(existing) : null

      if (restoreBackup && bakContent != null) {
        if (existing != null && (!isManaged || !matchesLastHash)) {
          backedUp.push(await backupExistingFile(skillsDir, name, existing))
        }
        const finalBak = existing ? preserveManagedSections(bakContent, existing) : bakContent
        await atomicWriteVerified(filePath, finalBak)
        await unlink(bakPath).catch(() => {})
        restored.push(name)
        if (latestInsights) preservedInsights = true
        if (latestPrinciples) preservedPrinciples = true
        return
      }

      if (!isManaged) return
      if (!matchesLastHash) {
        backedUp.push(await backupExistingFile(skillsDir, name, existing))
      }
      const res = await deactivateManagedSkill(skillsDir, name, existing)
      removed.push(name)
      if (res.preservedInsights) preservedInsights = true
      if (res.preservedPrinciples) preservedPrinciples = true
    })
  }

  if (saved.profile) {
    const nextRecord = {
      ...saved,
      active: false,
      scopes: { writer: false, headline: false },
      managedHashes: { writer: null, headline: null },
      updatedAt: new Date().toISOString(),
    }
    await atomicWrite(join(root, PROFILE_FILE), JSON.stringify(nextRecord, null, 2))
  }

  return {
    state: await readStyleState(root),
    removed,
    restored,
    backedUp,
    preservedInsights,
    preservedPrinciples,
  }
}

// ---------- 统一技能文件托管写入通道（数据复盘规则 + 个人写作准则共用） ----------

function summarizeSkillFile(text, fromUser) {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n')
  const lines = normalized ? normalized.split('\n').length : 0
  return {
    source: fromUser ? '用户覆盖目录' : '内置模板副本',
    lines,
    hasPersonalStyle: normalized.includes(MANAGED_MARKER),
    hasInsightsRule: Boolean(extractInsightsSection(normalized)),
    appliedPrincipleIds: listAppliedPrincipleIds(normalized),
  }
}

async function readSkillForManagedEdit(skillsDir, name) {
  const userPath = join(skillsDir, `${name}.md`)
  const userText = await readOptional(userPath)
  if (userText != null) {
    return {
      text: userText,
      fromUser: true,
      path: userPath,
      baseHash: fileContentHash(userText),
      summary: summarizeSkillFile(userText, true),
    }
  }
  const bundledPath = join(BUNDLED_SKILLS, `${name}.md`)
  const bundledText = await readOptional(bundledPath)
  if (bundledText == null) {
    throw Object.assign(new Error(`找不到 skill：${name}.md`), { status: 404 })
  }
  return {
    text: bundledText,
    fromUser: false,
    path: userPath,
    baseHash: fileContentHash(bundledText),
    summary: summarizeSkillFile(bundledText, false),
  }
}

/** 只读预览：读取目标技能并执行服务端纯变换，不写磁盘。 */
export async function previewManagedSkillEdit(skillsDir, name, transform) {
  const meta = await readSkillForManagedEdit(skillsDir, name)
  const detail = transform(meta.text, meta)
  return {
    skill: name,
    target: name,
    path: meta.path,
    isCopy: !meta.fromUser,
    baseHash: meta.baseHash,
    summary: meta.summary,
    ...detail,
  }
}

/**
 * 统一托管写入：在同一互斥区内重新读取 → 校验哈希 → 备份 → 原子写入 → 读回校验。
 * 绝不接受客户端传入的目标全文；外部修改一律返回 409 并附带最新预览，不调用恢复默认文风。
 */
export async function applyManagedSkillEdit(
  skillsDir,
  name,
  { expectedHash, confirmed = false, requireConfirm = true, transform, writeImpl = writeFile, renameImpl = rename } = {},
) {
  return withSkillFileLock(skillsDir, name, async () => {
    const meta = await readSkillForManagedEdit(skillsDir, name)
    if (requireConfirm) {
      if (confirmed !== true) {
        throw Object.assign(new Error('请先预览差异并明确确认后再写入技能文件。'), { status: 400 })
      }
      if (!canApply(expectedHash, meta.baseHash, true)) {
        const freshDetail = transform(meta.text, meta, { forConflictPreview: true })
        const err = Object.assign(
          new Error('目标技能文件已被外部修改，已中止写入，请核对最新差异后再确认。'),
          {
            status: 409,
            code: 'SKILL_HASH_CONFLICT',
            preview: {
              skill: name,
              target: name,
              path: meta.path,
              isCopy: !meta.fromUser,
              baseHash: meta.baseHash,
              summary: meta.summary,
              ...freshDetail,
            },
          },
        )
        throw err
      }
    } else if (expectedHash !== undefined) {
      if (!canApply(expectedHash, meta.baseHash, confirmed !== false)) {
        const freshDetail = transform(meta.text, meta, { forConflictPreview: true })
        throw Object.assign(
          new Error('目标技能文件已被外部修改，已中止写入，请核对最新差异后再确认。'),
          {
            status: 409,
            code: 'SKILL_HASH_CONFLICT',
            preview: {
              skill: name,
              target: name,
              path: meta.path,
              isCopy: !meta.fromUser,
              baseHash: meta.baseHash,
              summary: meta.summary,
              ...freshDetail,
            },
          },
        )
      }
    }

    const detail = transform(meta.text, meta, { forConflictPreview: false })
    if (typeof detail?.newContent !== 'string') {
      throw Object.assign(new Error('无法生成目标技能内容。'), { status: 500 })
    }
    await mkdir(skillsDir, { recursive: true })
    let backedUp = null
    if (meta.fromUser) {
      backedUp = await backupExistingFile(skillsDir, name, meta.text)
    }
    const verified = await atomicWriteVerified(meta.path, detail.newContent, { writeImpl, renameImpl })
    return {
      skill: name,
      target: name,
      path: meta.path,
      hash: fileContentHash(verified),
      backedUp,
      ...(detail.extra ?? {}),
    }
  })
}

function assertPrincipleTarget(target) {
  const clean = typeof target === 'string' ? target.trim() : 'writer'
  if (!PRINCIPLE_SKILL_TARGETS.includes(clean)) {
    throw Object.assign(new Error('个人准则仅支持写入 writer 或 headline 技能文件。'), { status: 400 })
  }
  return clean
}

function buildPrincipleTransform(principle, mode) {
  const id = validPrincipleId(typeof principle === 'string' ? principle : principle?.id)
  if (!id) throw Object.assign(new Error('无效的准则标识'), { status: 400 })
  return (text, _meta, opts = {}) => {
    const existingBlock = extractPrincipleBlock(text, id)
    if (mode === 'withdraw') {
      if (!existingBlock && !opts.forConflictPreview) {
        throw Object.assign(new Error('该准则尚未写入此技能文件，无需撤回。'), { status: 404 })
      }
      const newContent = existingBlock ? removePrincipleBlock(text, id) : text
      return {
        mode: 'withdraw',
        principleId: id,
        principleName: typeof principle === 'object' ? (principle?.name ?? '') : '',
        principleVersion: typeof principle === 'object' ? (principle?.revision ?? 0) : 0,
        scope: typeof principle === 'object' ? (principle?.scope ?? '') : '',
        exception: typeof principle === 'object' ? (principle?.exception ?? '') : '',
        alreadyApplied: Boolean(existingBlock),
        replaces: false,
        addition: '',
        removal: existingBlock ?? '',
        newContent,
        extra: { principleId: id, mode: 'withdraw' },
      }
    }
    const block = renderPrincipleBlock(principle)
    const newContent = upsertPrincipleBlock(text, principle)
    return {
      mode: 'apply',
      principleId: id,
      principleName: principle.name,
      principleVersion: principle.revision ?? 0,
      scope: principle.scope ?? '',
      exception: principle.exception ?? '',
      alreadyApplied: Boolean(existingBlock),
      replaces: Boolean(existingBlock),
      addition: block,
      removal: existingBlock ?? '',
      newContent,
      extra: { principleId: id, principleVersion: principle.revision ?? 0, mode: 'apply' },
    }
  }
}

/** 只读预览将单条个人写作准则写入或撤回目标技能文件的精确差异。 */
export async function previewPrincipleSkill(skillsDir, principle, { target = 'writer', mode = 'apply' } = {}) {
  const cleanTarget = assertPrincipleTarget(target)
  const cleanMode = mode === 'withdraw' ? 'withdraw' : 'apply'
  return previewManagedSkillEdit(skillsDir, cleanTarget, buildPrincipleTransform(principle, cleanMode))
}

/** 经作者确认后按准则 ID 写入/更新目标技能的唯一托管段（文件外部改动或准则版本变化均返回 409）。 */
export async function applyPrincipleSkill(
  skillsDir,
  principle,
  { target = 'writer', expectedHash, expectedRevision, confirmed = false, writeImpl = writeFile, renameImpl = rename } = {},
) {
  const cleanTarget = assertPrincipleTarget(target)
  if (principle?.needsReview) {
    throw Object.assign(new Error('该准则来源证据已变更，请先复核确认后再写入长期技能。'), { status: 409 })
  }
  const currentRevision = Number.isInteger(principle?.revision) ? principle.revision : 0
  if (expectedRevision !== undefined && expectedRevision !== currentRevision) {
    const freshPreview = await previewPrincipleSkill(skillsDir, principle, { target: cleanTarget, mode: 'apply' })
    throw Object.assign(
      new Error('该条个人准则已更新，请重新核对最新差异后再确认写入。'),
      {
        status: 409,
        code: 'PRINCIPLE_VERSION_CONFLICT',
        preview: freshPreview,
      },
    )
  }
  return applyManagedSkillEdit(skillsDir, cleanTarget, {
    expectedHash,
    confirmed,
    requireConfirm: true,
    writeImpl,
    renameImpl,
    transform: buildPrincipleTransform(principle, 'apply'),
  })
}

/** 经作者确认后仅撤回该准则对应的托管段，保留其余准则、数据复盘规则和手写段落。 */
export async function withdrawPrincipleSkill(
  skillsDir,
  principleOrId,
  { target = 'writer', expectedHash, confirmed = false, writeImpl = writeFile, renameImpl = rename } = {},
) {
  const cleanTarget = assertPrincipleTarget(target)
  return applyManagedSkillEdit(skillsDir, cleanTarget, {
    expectedHash,
    confirmed,
    requireConfirm: true,
    writeImpl,
    renameImpl,
    transform: buildPrincipleTransform(principleOrId, 'withdraw'),
  })
}

/** 读取本机覆盖目录中各技能文件当前已写入的个人准则 ID 列表（不触碰内置技能，不触发写入）。 */
export async function readAppliedPrinciplesMap(skillsDir) {
  const [writerMd, headlineMd] = await Promise.all([
    readOptional(join(skillsDir, 'writer.md')),
    readOptional(join(skillsDir, 'headline.md')),
  ])
  return {
    writer: writerMd ? listAppliedPrincipleIds(writerMd) : [],
    headline: headlineMd ? listAppliedPrincipleIds(headlineMd) : [],
  }
}

const DEFAULT_PREVIEW_TOPIC = 'AI 工具真能帮普通人省时间吗？'

const ANALYZE_SYSTEM = `你是一位资深的中文公众号编辑，擅长从作者过往文章里提炼真实、可复用的个人写作风格。
只根据提供的参考文章归纳，不要臆造作者没表现出的习惯，也不要套用模板化的空泛夸赞。
必须只返回一个 JSON 对象，字段如下：
{
  "name": "给这套风格起一个简短好懂的中文名（<= 16 字）",
  "summary": "一句话定位（<= 60 字，大白话说明读起来像什么感觉）",
  "voice": ["语气与读者视角特点，2-4 条，每条用大白话"],
  "rhythm": ["开头方式、段落长短和行文节奏，2-4 条"],
  "phrases": ["作者高频自然使用的口头禅、过渡词或句式，0-8 个"],
  "taboos": ["作者明显不爱用或与他气场冲突的词句/套路，0-8 个"],
  "headline": {
    "lengthRange": "常见标题字数范围，如 14–22 字",
    "hooks": ["偏好的标题切入方式，2-3 条"],
    "punctuation": "标题标点习惯",
    "summaryStyle": "文章摘要写法习惯"
  },
  "excerpts": ["从参考文章里原字不改摘出 3-5 句最能代表作者语气的原话，每句 35-180 字"]
}`

/**
 * 构建个人风格分析提示词（供服务端与 CLI --prompt-only 复用）。
 */
export function buildAnalyzePrompt(samples, { userNote = '', fixedLines = [] } = {}) {
  const bundle = buildSampleBundle(samples, { fixedLines })
  const noteLine = String(userNote ?? '').trim()
  const user = [
    `以下是作者提供的 ${bundle.items.length} 篇参考文章（已自动清洗代码块、链接与固定尾注）：`,
    '',
    bundle.combined,
    ...(noteLine ? ['', `作者额外补充的期望：${noteLine}`] : []),
    '',
    '请严格按要求只输出 JSON 对象。',
  ].join('\n')
  return {
    system: ANALYZE_SYSTEM,
    user,
    bundle,
    noteLine,
    meta: {
      sampleCount: bundle.items.length,
      totalChars: bundle.totalChars,
      truncated: bundle.truncated,
      sampleTitles: bundle.items.map(item => item.title),
    },
  }
}

/**
 * 解析并校验风格分析结果。
 */
export function parseWritingStyleAnalyzeResult(rawOutput, { bundleItems = [], userNote = '' } = {}) {
  const parsed = rawOutput && typeof rawOutput === 'object' && !Array.isArray(rawOutput)
    ? rawOutput
    : extractJson(String(rawOutput ?? ''))
  const hasSummary = typeof parsed?.summary === 'string' && parsed.summary.trim().length > 0
  const hasVoice = Array.isArray(parsed?.voice) && parsed.voice.some(item => typeof item === 'string' && item.trim())
  if (!parsed || typeof parsed !== 'object' || (!hasSummary && !hasVoice)) {
    throw Object.assign(new Error('模型没有返回可用的风格分析结果，请重试。'), { status: 502 })
  }
  const noteLine = String(userNote ?? '').trim()
  const merged = noteLine ? { ...parsed, userNote: noteLine } : parsed
  return normalizeStyleProfile(merged, bundleItems)
}

/**
 * 分析用户提供的参考文章，提炼结构化的个人写作风格档案。
 */
export async function analyzeWritingStyle(ctx, samples, { userNote = '', fixedLines = [], signal } = {}) {
  const { system, user, bundle, noteLine, meta } = buildAnalyzePrompt(samples, { userNote, fixedLines })

  const rawText = await callModel(ctx, { system, user, task: 'style-analyze', maxTokens: 3000, signal })
  const profile = parseWritingStyleAnalyzeResult(rawText, { bundleItems: bundle.items, userNote: noteLine })
  return { profile, meta }
}

/**
 * 构建个人风格试写提示词（供服务端与 CLI --prompt-only 复用）。
 */
export function buildPreviewPrompt(rawProfile, rawTopic = '') {
  const profile = normalizeStyleProfile(rawProfile)
  const topic = String(rawTopic ?? '').trim().slice(0, 120) || DEFAULT_PREVIEW_TOPIC
  const system = [
    '你正在为作者做「写作风格现场试写」。严格按照下方个人正文风格与标题风格来写，让作者一眼听出像不像自己。',
    '必须只返回一个 JSON 对象：{"opening": "120-180字的开头试写（1-2段，纯文本）", "titles": ["标题1", "标题2", "标题3"]}',
    'titles 必须恰好包含 3 个互不重复的非空中文标题。',
    '',
    '=== 个人正文风格 ===',
    renderWriterSkill(profile),
    '',
    '=== 个人标题风格 ===',
    renderHeadlineSkill(profile),
  ].join('\n')
  const user = `请围绕选题「${topic}」，按这套风格试写一段开头和 3 个标题。只输出 JSON。`
  return { profile, topic, system, user }
}

/**
 * 解析并校验现场试写结果。
 */
export function parseWritingStylePreviewResult(rawOutput, topic = DEFAULT_PREVIEW_TOPIC) {
  const parsed = rawOutput && typeof rawOutput === 'object' && !Array.isArray(rawOutput)
    ? rawOutput
    : extractJson(String(rawOutput ?? ''))
  const opening = typeof parsed?.opening === 'string' ? parsed.opening.replace(/\r\n?/g, '\n').trim().slice(0, 600) : ''
  const titles = []
  const seen = new Set()
  for (const item of Array.isArray(parsed?.titles) ? parsed.titles : []) {
    const text = typeof item === 'string' ? item.trim().slice(0, 80) : ''
    if (!text || seen.has(text)) continue
    seen.add(text)
    titles.push(text)
    if (titles.length === 3) break
  }
  if (!opening || titles.length < 3) {
    throw Object.assign(new Error('模型没有给出 3 个可用标题，请重试。'), { status: 502 })
  }
  const cleanTopic = String(topic ?? '').trim().slice(0, 120) || DEFAULT_PREVIEW_TOPIC
  return { topic: cleanTopic, opening, titles }
}

/**
 * 现场试写：按当前风格档案针对指定选题试写一段 120-180 字的开头和 3 个标题。
 */
export async function previewWritingStyle(ctx, rawProfile, rawTopic = '', { signal } = {}) {
  const { topic, system, user } = buildPreviewPrompt(rawProfile, rawTopic)
  const rawText = await callModel(ctx, { system, user, task: 'style-preview', maxTokens: 1500, signal })
  return parseWritingStylePreviewResult(rawText, topic)
}

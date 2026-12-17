import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { INLINE_DIAGRAM_SKILL_DIR } from './ai.js'
import { isCustomInlineStyleId, listCustomInlineStyles, readCustomInlineStyle } from './custom-inline-styles.js'

const DIRECTORY = 'xiaoyue-inline-diagram'
const STYLE_ID = /^[a-z0-9-]+$/
const directories = overrideDir => [overrideDir ? join(overrideDir, DIRECTORY) : null, INLINE_DIAGRAM_SKILL_DIR].filter(Boolean)

async function readFirst(dirs, relative, required = true) {
  for (const dir of dirs) {
    try {
      return await readFile(join(dir, relative), 'utf8')
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
    }
  }
  if (required) throw new Error(`找不到插图 skill 文件：${relative}`)
  return null
}

function styleName(id, content) {
  const heading = content.split(/\r?\n/).find(line => /^#\s+/.test(line))
  return heading?.replace(/^#\s+风格\s*[:：]\s*/, '').replace(/\s*\([^)]*\)\s*$/, '').trim() || id
}

function styleDescription(content) {
  const line = content.split(/\r?\n/).find(item => /^\*\*适用场景\*\*/.test(item.trim()))
  const text = line?.replace(/^\*\*适用场景\*\*\s*[:：]\s*/, '').trim() ?? ''
  return text.length > 80 ? `${text.slice(0, 79)}…` : text
}

const NON_PROMPT_SECTION = /^(?:风格基因|补充说明|写内容\s*prompt\s*的规则|与相近风格的区别|三条自检|禁忌)/i

export function extractStylePrefix(raw) {
  const text = String(raw ?? '')
  const match = text.match(/```[^\n]*\r?\n([\s\S]*?)```/)
  if (match) return match[1].trim()
  return text.replace(/^#\s+[^\r\n]+\r?\n?/, '').trim()
}

export function extractStyleParts(raw) {
  const text = String(raw ?? '')
  const match = text.match(/```[^\n]*\r?\n([\s\S]*?)```/)
  if (!match) {
    return { content: text.replace(/^#\s+[^\r\n]+\r?\n?/, '').trim(), guidance: '' }
  }
  const content = match[1].trim()
  const rest = text.slice(match.index + match[0].length)
  const sections = rest.split(/\r?\n(?=##\s+)/)
  const guidanceParts = []
  for (const section of sections) {
    const trimmed = section.trim()
    const headingMatch = /^##\s+([^\r\n]+)/.exec(trimmed)
    if (!headingMatch) continue
    if (NON_PROMPT_SECTION.test(headingMatch[1].trim())) continue
    const unwrapped = trimmed
      .replace(/```[^\n]*\r?\n?([\s\S]*?)```/g, '$1')
      .split(/\r?\n/)
      .filter(line => !/prompt_template\.md/i.test(line))
      .join('\n')
      .trim()
    if (unwrapped) guidanceParts.push(unwrapped)
  }
  return { content, guidance: guidanceParts.join('\n\n').trim() }
}

export async function inlineAnalysisSkill(overrideDir) {
  const content = await readFirst(directories(overrideDir), join('references', 'analysis-contract.md'))
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim()
}

const catalogCache = new Map()

async function scanStyleDirectory(dir) {
  const directory = join(dir, 'references', 'styles')
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch (err) {
    return {
      files: [],
      signature: { dir, error: err.code },
      warnings: err.code === 'ENOENT' ? [] : [`插图风格目录读取失败，已跳过（${err.code ?? '未知错误'}）。`],
    }
  }
  const names = entries.filter(entry => entry.isFile() && entry.name.endsWith('.md') && STYLE_ID.test(entry.name.slice(0, -3)))
    .map(entry => entry.name).sort()
  const files = await Promise.all(names.map(async name => {
    const path = join(directory, name)
    try {
      const info = await stat(path)
      return { id: name.slice(0, -3), path, stamp: [info.mtimeMs, info.ctimeMs, info.size, info.mode] }
    } catch (err) {
      return { id: name.slice(0, -3), path, error: err.code }
    }
  }))
  return { files, signature: { dir, files }, warnings: [] }
}

export async function readInlineStyleCatalog(overrideDir, { storeRoot } = {}) {
  const key = `${directories(overrideDir).join('\0')}\0${storeRoot ?? ''}`
  const [scanned, custom] = await Promise.all([
    Promise.all(directories(overrideDir).reverse().map(scanStyleDirectory)),
    storeRoot ? listCustomInlineStyles(storeRoot) : Promise.resolve({ styles: [], warnings: [] }),
  ])
  const signature = JSON.stringify([scanned.map(item => item.signature), custom.styles, custom.warnings])
  const cached = catalogCache.get(key)
  if (!custom.warnings.length && cached?.signature === signature) return cached.catalog

  const styles = new Map()
  const warnings = [...scanned.flatMap(item => item.warnings), ...custom.warnings]
  for (const { files } of scanned) {
    for (const file of files) {
      if (file.error) {
        warnings.push(`插图风格 ${file.id} 读取失败，已跳过（${file.error ?? '未知错误'}）。`)
        continue
      }
      try {
        const content = await readFile(file.path, 'utf8')
        styles.set(file.id, {
          id: file.id,
          source: 'builtin',
          name: styleName(file.id, content),
          description: styleDescription(content),
        })
      } catch (err) {
        warnings.push(`插图风格 ${file.id} 读取失败，已跳过（${err.code ?? '未知错误'}）。`)
      }
    }
  }
  const customIds = new Set(custom.styles.map(style => style.id))
  const existing = [...styles.values()]
    .filter(style => !customIds.has(style.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  for (const style of custom.styles) styles.set(style.id, style)
  const catalog = { styles: [...existing, ...custom.styles], warnings }
  if (!warnings.length) catalogCache.set(key, { signature, catalog })
  else catalogCache.delete(key)
  return catalog
}

export async function listInlineStyles(overrideDir, options = {}) {
  return (await readInlineStyleCatalog(overrideDir, options)).styles
}

export async function loadInlineStyle(id, overrideDir, { storeRoot } = {}) {
  if (!STYLE_ID.test(id ?? '')) throw Object.assign(new Error('请选择有效的插图风格。'), { status: 400 })
  if (storeRoot && isCustomInlineStyleId(id)) {
    const custom = await readCustomInlineStyle(storeRoot, id)
    if (!custom) throw Object.assign(new Error('请选择有效的插图风格。'), { status: 400 })
    return {
      id: custom.id,
      name: custom.name,
      content: custom.template,
      guidance: custom.guidance,
      source: 'custom',
      useStyleReference: custom.useStyleReference,
    }
  }
  const raw = await readFirst(directories(overrideDir), join('references', 'styles', `${id}.md`), false)
  if (!raw) throw Object.assign(new Error('请选择有效的插图风格。'), { status: 400 })
  const { content, guidance } = extractStyleParts(raw)
  return { id, name: styleName(id, raw), content, ...(guidance ? { guidance } : {}) }
}

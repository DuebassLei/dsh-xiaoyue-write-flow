// 独立贴图输入通道隔离（事实资料 / 风格参考 / 受控原图 / 固定元素）与离线导出内联。
import { newspicAssetUrl, readNewspicAsset } from './newspic-assets.js'

export const NEWSPIC_INPUT_LIMITS = Object.freeze({
  maxRefs: 24,
  maxPromptChars: 16000,
  maxTotalFactChars: 30000,
})

const NEWSPIC_ASSET_SRC_RE = /\/wechat-studio\/newspic\/assets\?hash=([a-f0-9]{64})/g

function bad(message, status = 400) {
  return Object.assign(new Error(message), { status })
}

export const factIds = refs => (
  (Array.isArray(refs) ? refs : [])
    .filter(r => Array.isArray(r?.roles) && r.roles.includes('content'))
    .map(r => r.id)
)

export function pageAssets(ids, allowed) {
  const list = Array.isArray(ids) ? ids : []
  const set = allowed instanceof Set ? allowed : new Set(allowed ?? [])
  if (list.some(id => !set.has(id))) {
    throw bad('缺少已绑定素材', 400)
  }
  return [...new Set(list)]
}

export function buildNewspicPromptChannels({
  prompt = '',
  refs = [],
  sourceText = '',
  maxChars = NEWSPIC_INPUT_LIMITS.maxPromptChars,
  maxRefs = NEWSPIC_INPUT_LIMITS.maxRefs,
} = {}) {
  const cleanPrompt = String(prompt ?? '').trim()
  const list = Array.isArray(refs) ? refs : []
  if (cleanPrompt.length > maxChars) {
    throw bad(`创作要求字数超限（${cleanPrompt.length} / ${maxChars}）`, 400)
  }
  if (list.length > maxRefs) {
    throw bad(`引用素材数量超限（${list.length} / ${maxRefs}）`, 400)
  }

  const facts = []
  const styleRefs = []
  const originals = []
  const fixedElements = []
  const warnings = []
  let factChars = String(sourceText ?? '').length

  for (const ref of list) {
    if (!ref || typeof ref !== 'object') continue
    const roleSet = new Set(Array.isArray(ref.roles) ? ref.roles : [])

    if (roleSet.has('content')) {
      const text = String(ref.extractedText ?? ref.text ?? '').trim()
      if (ref.parseError) {
        warnings.push(`素材 ${ref.originalName || ref.id} 识别失败：${ref.parseError}（请补充说明或重试）`)
      } else if (!text) {
        warnings.push(`素材 ${ref.originalName || ref.id} 暂无可提取文字，未自动补造内容`)
      } else {
        factChars += text.length
        if (factChars > NEWSPIC_INPUT_LIMITS.maxTotalFactChars) {
          throw bad(`事实资料总字数超限（上限 ${NEWSPIC_INPUT_LIMITS.maxTotalFactChars} 字），请精简引用`, 400)
        }
        facts.push({
          id: ref.id,
          name: ref.originalName || ref.id,
          text,
          note: String(ref.note ?? ''),
        })
      }
    }

    if (roleSet.has('style')) {
      // 风格参考图严格不带文字事实，只传视觉特征约束
      styleRefs.push({
        id: ref.id,
        hash: ref.hash ?? null,
        name: ref.originalName || ref.id,
        note: String(ref.note ?? ''),
        visualOnly: true,
      })
    }

    if (roleSet.has('original')) {
      originals.push({
        id: ref.id,
        hash: ref.hash ?? null,
        name: ref.originalName || ref.id,
        pageHint: ref.pageHint ?? null,
        crop: ref.crop ? structuredClone(ref.crop) : { fit: 'contain' },
        note: String(ref.note ?? ''),
      })
    }

    if (roleSet.has('fixed')) {
      fixedElements.push({
        id: ref.id,
        hash: ref.hash ?? null,
        name: ref.originalName || ref.id,
        pageHint: ref.pageHint ?? 'last',
        kind: ref.fixedKind ?? 'badge',
      })
    }
  }

  const isIdeaOnly = facts.length === 0 && !String(sourceText ?? '').trim()
  const factGuardrail = isIdeaOnly
    ? '当前仅有创作想法，允许起草观点与通用示例，但严禁虚构实测数据、价格、用户评价或具体出处；关键事实不足时提醒补充。'
    : '所有数据、结论与引用仅可来自显式提供的事实资料与原文，禁止把风格参考图中的数字、文字或品牌混入正文。'

  return {
    userRequest: cleanPrompt,
    sourceText: String(sourceText ?? ''),
    facts,
    styleRefs,
    originals,
    fixedElements,
    warnings,
    isIdeaOnly,
    factGuardrail,
  }
}

export function resolveTrustedOriginalSlot({ pageId, assetId, boundRefs = [] } = {}) {
  const matched = (Array.isArray(boundRefs) ? boundRefs : []).find(r => r?.id === assetId || r?.hash === assetId)
  if (!matched?.hash) {
    throw bad(`第 ${pageId || '?'} 页缺少已绑定原图素材：${assetId}`, 400)
  }
  return {
    pageId,
    assetId: matched.id || assetId,
    hash: matched.hash,
    src: newspicAssetUrl(matched.hash),
    alt: matched.originalName || '原图素材',
    // 会拼进 style="object-fit:…"，只放行两个合法值
    fit: matched.crop?.fit === 'cover' ? 'cover' : 'contain',
    ratio: matched.crop?.ratio ?? null,
    trustedOriginal: true,
  }
}

/** 离线导出（file:// Headless Chrome）前校验受控原图与固定品牌素材未缺失/损坏，并把 HTML 中引用的 newspic/assets 无损内联为 DataURL。 */
export function assertNoBrokenTrustedMediaInHtml(html, pageId = '') {
  if (typeof html !== 'string' || !html) return
  const imgTagRe = /<img\b[^>]*>/gi
  let match
  while ((match = imgTagRe.exec(html)) !== null) {
    const tag = match[0]
    if (!/\bdata-(?:trusted-original|fixed-brand)\b/i.test(tag)) continue
    const srcMatch = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
    const src = String(srcMatch?.[1] ?? srcMatch?.[2] ?? '').trim()
    if (!src || /^(?:about:blank|javascript:)/i.test(src)) {
      throw Object.assign(
        new Error(`缺少必需的原图或品牌固定素材（页：${pageId || '当前页'}），已阻止缺图导出`),
        { status: 400, code: 'MISSING_BOUND_ASSET', pageId },
      )
    }
  }
}

export async function inlineNewspicAssetsInHtml(html, root, { pageId = '' } = {}) {
  if (typeof html !== 'string') return html
  assertNoBrokenTrustedMediaInHtml(html, pageId)
  if (!html.includes('wechat-studio/newspic/assets')) return html
  if (!root) throw bad('离线导出缺少工作区路径，无法解析本地素材', 400)
  const matches = [...html.matchAll(NEWSPIC_ASSET_SRC_RE)]
  if (!matches.length) return html

  const cache = new Map()
  let out = html
  for (const m of matches) {
    const rawUrl = m[0]
    const hash = m[1]
    if (!cache.has(rawUrl)) {
      const asset = await readNewspicAsset(root, hash)
      const dataUrl = `data:${asset.mimeType};base64,${Buffer.from(asset.buffer).toString('base64')}`
      cache.set(rawUrl, dataUrl)
    }
    out = out.split(rawUrl).join(cache.get(rawUrl))
  }
  assertNoBrokenTrustedMediaInHtml(out, pageId)
  return out
}

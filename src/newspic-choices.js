// 独立贴图生成选择冻结：作品输入里的个人模板 / 内置风格 / 品牌，在策划时解析成快照写进大纲，
// 之后的逐页设计、导出只读快照，模板库或品牌库再变化也不影响这套作品。
import { BrandStore, brandSnapshot } from './newspic-brand.js'
import { resolveTemplateForGeneration, touchPersonalTemplateLastUsed } from './xhs-personal-templates.js'
import { compilePersonalTemplateSnapshot } from './xhs-template-compile.js'
import { XHS_DESIGN_STYLE_OPTIONS } from './xhs-style-kits.js'

/** 由服务端冻结、客户端改大纲时不可覆盖的字段。 */
export const FROZEN_OUTLINE_KEYS = Object.freeze(['templateId', 'templateRevision', 'templateSnapshot', 'kit', 'brandId', 'brandSnapshot'])

/** 只读预览所选个人模板的快照（协作出提示词用），不记最近使用；未选模板返回 null。 */
export async function peekTemplateSnapshot(root, input = {}) {
  const templateId = String(input?.templateId ?? '').trim()
  if (!templateId) return null
  const record = await resolveTemplateForGeneration(root, { templateId, templateRevision: input.templateRevision ?? null })
  return compilePersonalTemplateSnapshot(record)
}

export async function freezeGenerationChoices(root, input = {}) {
  const templateId = String(input?.templateId ?? '').trim()
  let template = null
  if (templateId) {
    const record = await resolveTemplateForGeneration(root, { templateId, templateRevision: input.templateRevision ?? null })
    template = { id: templateId, revision: record.revision, snapshot: compilePersonalTemplateSnapshot(record) }
    await touchPersonalTemplateLastUsed(root, templateId).catch(() => {})
  }
  const kitId = String(input?.kit ?? input?.style ?? '').trim().toLowerCase()
  const kit = !template && kitId !== 'auto' && XHS_DESIGN_STYLE_OPTIONS.some(o => o.id === kitId) ? kitId : null
  let brand = null
  if (input?.useBrand !== false && input?.brandId) {
    const profile = await new BrandStore(root).get(input.brandId)
    if (!profile) {
      throw Object.assign(new Error('所选品牌已被删除，请重新选择品牌或关闭品牌'), { status: 404, code: 'BRAND_NOT_FOUND' })
    }
    brand = brandSnapshot(profile)
  }
  return {
    templateId: template?.id ?? null,
    templateRevision: template?.revision ?? null,
    templateSnapshot: template?.snapshot ?? null,
    kit,
    brandId: brand?.id ?? null,
    brandSnapshot: brand,
  }
}

/**
 * 画布「换个风格」：整套重新生成前，按新选的内置风格或个人模板重新冻结作品大纲里的风格字段，
 * 同步作品输入；品牌快照不动。已有版本各自保留大纲快照，不受影响。
 */
export async function restyleWork(newspicStore, workId, style = {}) {
  const rawKit = style?.kit == null ? '' : String(style.kit).trim().toLowerCase()
  const kit = rawKit && rawKit !== 'auto' ? rawKit : null
  if (kit && !XHS_DESIGN_STYLE_OPTIONS.some(o => o.id === kit)) {
    throw Object.assign(new Error(`不支持的贴图风格：${style.kit}`), { status: 400 })
  }
  const frozen = await freezeGenerationChoices(newspicStore.root, {
    kit,
    templateId: style?.templateId ?? null,
    templateRevision: style?.templateRevision ?? null,
    useBrand: false,
  })
  return newspicStore.save(workId, {
    allowUnchecked: true,
    mutate: draft => {
      if (!draft.outline?.pages?.length) return
      draft.input = { ...draft.input, kit: frozen.kit, style: frozen.kit || 'auto', templateId: frozen.templateId, templateRevision: frozen.templateRevision }
      Object.assign(draft.outline, {
        templateId: frozen.templateId,
        templateRevision: frozen.templateRevision,
        templateSnapshot: frozen.templateSnapshot,
        kit: frozen.kit,
      })
    },
  })
}

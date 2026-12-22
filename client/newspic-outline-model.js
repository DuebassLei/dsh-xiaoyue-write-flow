// 先看大纲编辑纯模型（零 node: / DOM 依赖）。

export const canRender = (state, confirmed) => (
  state === 'render' || (state === 'awaiting-review' && confirmed === true)
)

export function duplicateOutlinePage(pages = [], index, allocateId = () => `p_${Date.now().toString(36)}`) {
  const list = Array.isArray(pages) ? [...pages] : []
  if (index < 0 || index >= list.length) throw new RangeError('页码越界')
  const copy = {
    ...structuredClone(list[index]),
    id: allocateId(),
    locked: false,
  }
  list.splice(index + 1, 0, copy)
  return list
}

export function moveOutlinePage(pages = [], fromIndex, toIndex) {
  const list = Array.isArray(pages) ? [...pages] : []
  if (fromIndex < 0 || fromIndex >= list.length || toIndex < 0 || toIndex >= list.length) {
    throw new RangeError('页码越界')
  }
  if (fromIndex === toIndex) return list
  const low = Math.min(fromIndex, toIndex)
  const high = Math.max(fromIndex, toIndex)
  for (let i = low; i <= high; i++) {
    if (list[i]?.locked) {
      throw Object.assign(new Error(`第 ${i + 1} 页已锁定，请先解锁后再调整顺序`), { status: 409 })
    }
  }
  const [moved] = list.splice(fromIndex, 1)
  list.splice(toIndex, 0, moved)
  return list
}

export function validateOutlineBeforeConfirm(outline, { availableAssetIds = null, maxPages = 20 } = {}) {
  const errors = []
  const pages = Array.isArray(outline?.pages) ? outline.pages : []
  if (!pages.length) errors.push('至少需要保留 1 页内容')
  if (pages.length > maxPages) errors.push(`当前共 ${pages.length} 页，超过上限 ${maxPages} 页`)
  const seen = new Set()
  pages.forEach((page, idx) => {
    if (!page?.id) errors.push(`第 ${idx + 1} 页缺少页面标识`)
    else if (seen.has(page.id)) errors.push(`页面标识重复：${page.id}`)
    else seen.add(page.id)
    if (!String(page?.heading ?? '').trim() && !String(page?.body ?? '').trim()) {
      errors.push(`第 ${idx + 1} 页正文为空`)
    }
    if (availableAssetIds) {
      for (const assetId of page?.assetIds ?? []) {
        if (!availableAssetIds.has(assetId)) {
          errors.push(`第 ${idx + 1} 页引用的素材 ${assetId} 缺失或已删除`)
        }
      }
    }
  })
  return { ok: errors.length === 0, errors }
}

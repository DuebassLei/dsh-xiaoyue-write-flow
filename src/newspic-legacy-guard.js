// 文章的小红书卡片迁移成贴图作品后，作品是唯一数据源：文章侧只读，所有改动都在贴图工作台做。
import { NewspicStore } from './newspic-store.js'

export const legacyKey = articleId => JSON.stringify(['legacy-xhs', String(articleId ?? '')])

/** 这篇文章的卡片迁移到了哪个作品；作品已删除（墓碑仍在）时返回 null，文章恢复可写。 */
export async function migratedXhsWorkId(root, articleId, newspicStore = null) {
  if (!root || !articleId) return null
  const ns = newspicStore ?? new NewspicStore(root)
  // 只读：不走 readLegacyMap（索引缺失时会重建并写文件），每次写文章卡片都会经过这里
  const key = legacyKey(articleId)
  const fromFile = (await ns.legacyMapStore.read().catch(() => null))?.entries?.[key]
  const fromIndex = fromFile ? null : (await ns.indexStore.read().catch(() => null))?.legacyMap?.[key]
  const workId = (fromFile ?? fromIndex)?.workId ?? null
  if (!workId) return null
  return ns.get(workId).then(() => workId, () => null)
}

export async function assertArticleXhsWritable(store, articleId, newspicStore = null) {
  const workId = await migratedXhsWorkId(store?.root, articleId, newspicStore)
  if (!workId) return
  throw Object.assign(new Error('这篇文章的小红书卡片已迁移到贴图作品库，请到「贴图」里编辑。'), {
    status: 409,
    code: 'XHS_MIGRATED_TO_WORK',
    workId,
  })
}

import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  ALLOWED_COVER_FORMATS,
  ALLOWED_DIAGRAM_FORMATS,
  UUID_RE,
  collectCoverEntries,
  collectDiagramEntries,
  copyTitle,
  coverRuns,
  remapDuplicatedArticle,
  stripCopySuffix,
} from './article-duplicate-core.js'

export { coverRuns, stripCopySuffix, copyTitle }

async function copyAssets(root, directory, entries, allowedFormats) {
  const copied = []
  const ids = new Map()
  const formats = new Map()
  try {
    for (const { id: oldId, format } of entries) {
      if (ids.has(oldId)) {
        if (formats.get(oldId) !== format) {
          throw Object.assign(new Error('同一个资源 ID 对应了不同格式，未创建副本。'), { status: 409 })
        }
        continue
      }
      if (!UUID_RE.test(oldId ?? '') || !allowedFormats.test(format ?? '')) {
        throw Object.assign(new Error('原稿包含无效的资源记录，未创建副本。'), { status: 409 })
      }
      await mkdir(join(root, directory), { recursive: true, mode: 0o700 })
      const id = randomUUID()
      const target = join(root, directory, `${id}.${format}`)
      try {
        await copyFile(join(root, directory, `${oldId}.${format}`), target, constants.COPYFILE_EXCL)
      } catch (err) {
        throw Object.assign(new Error(err.code === 'ENOENT' ? '原稿的资源文件缺失，未创建副本。' : `资源复制失败：${err.message}`), { status: err.code === 'ENOENT' ? 409 : 500, cause: err })
      }
      copied.push(target)
      ids.set(oldId, id)
      formats.set(oldId, format)
    }
  } catch (err) {
    await Promise.all(copied.map(file => rm(file, { force: true }).catch(() => {})))
    throw err
  }
  return { ids, cleanup: () => Promise.all(copied.map(file => rm(file, { force: true }).catch(() => {}))) }
}

export async function duplicateArticle(root, source, options = {}) {
  const covers = await copyAssets(
    root,
    'covers',
    collectCoverEntries(source),
    ALLOWED_COVER_FORMATS,
  )
  let diagrams
  try {
    diagrams = await copyAssets(
      root,
      'inline-images',
      collectDiagramEntries(source),
      ALLOWED_DIAGRAM_FORMATS,
    )
  } catch (err) {
    await covers.cleanup()
    throw err
  }

  const article = remapDuplicatedArticle(source, {
    coverIdMap: covers.ids,
    diagramIdMap: diagrams.ids,
    title: copyTitle(source, options?.existingTitles),
    newUuid: randomUUID,
    sponsoredSnapshot: options?.sponsoredSnapshot,
  })
  return {
    article,
    cleanup: () => Promise.all([covers.cleanup(), diagrams.cleanup()]),
  }
}

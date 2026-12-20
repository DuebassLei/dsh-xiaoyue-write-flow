import { randomUUID } from 'node:crypto'
import { lstat, readFile, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { writeFileAtomicReplace } from './fs-json.js'
import { isStudioId, mimeForExt, parseStudioImageDataUrl, studioRoot, writeStudioRefImage } from './studio-store.js'

const sceneError = (message, status = 400) => Object.assign(new Error(message), { status })
const indexFile = root => join(studioRoot(root), 'scenes.json')
const imageDir = root => join(studioRoot(root), 'scenes')
const imageFile = (root, file) => join(imageDir(root), file)

async function rejectLink(path) {
  const stat = await lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (stat?.isSymbolicLink()) throw sceneError('场景库路径不正确。')
}

async function readScenes(root) {
  await rejectLink(studioRoot(root))
  await rejectLink(indexFile(root))
  await rejectLink(imageDir(root))
  let text
  try { text = await readFile(indexFile(root), 'utf8') } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  const { scenes } = JSON.parse(text)
  if (!Array.isArray(scenes) || scenes.some(scene => !isStudioId(scene?.id) || (scene.file && (
    typeof scene.file !== 'string' || !scene.file.startsWith(`${scene.id}-`) || !/^[a-f0-9-]+\.(png|jpg|webp)$/.test(scene.file)
  )))) throw sceneError('场景库数据或图片路径不正确。')
  return scenes
}

function summary({ id, name, description, file, updatedAt }) {
  return { id, name, description, hasImage: !!file, updatedAt }
}

function findScene(scenes, id) {
  if (!isStudioId(id)) throw sceneError('场景编号不正确。')
  const scene = scenes.find(item => item.id === id)
  if (!scene) throw sceneError('找不到这个场景，请重新选择。', 404)
  return scene
}

// 读取图片与更新索引串行，防止详情或任务快照读到刚被替换的旧图。
const queues = new Map()
function withScenes(root, action) {
  const key = resolve(root)
  const run = () => readScenes(root).then(action)
  const current = (queues.get(key) ?? Promise.resolve()).then(run, run)
  queues.set(key, current)
  return current.finally(() => { if (queues.get(key) === current) queues.delete(key) })
}

export async function listScenes(root) {
  return (await readScenes(root)).map(summary)
}

async function readImage(root, { file }) {
  const path = imageFile(root, file)
  await rejectLink(path)
  return { buffer: await readFile(path), mimeType: mimeForExt(file.split('.').pop()) }
}

export function sceneDetail(root, id) {
  return withScenes(root, async scenes => {
    const scene = findScene(scenes, id)
    const image = scene.file && await readImage(root, scene)
    return { ...summary(scene), refDataUrl: image ? `data:${image.mimeType};base64,${image.buffer.toString('base64')}` : '' }
  })
}

async function commit(root, scenes, previous, next) {
  const changed = previous?.file !== next?.file
  try {
    await writeFileAtomicReplace(indexFile(root), JSON.stringify({ version: 1, scenes }))
  } catch (error) {
    if (changed && next?.file) await unlink(imageFile(root, next.file)).catch(() => {})
    throw error
  }
  if (changed && previous?.file) await unlink(imageFile(root, previous.file)).catch(() => {})
}

export function saveScene(root, body) {
  return withScenes(root, async scenes => {
    const previous = body?.id ? findScene(scenes, body.id) : null
    const name = String(body?.name ?? previous?.name ?? '').trim().slice(0, 60)
    const description = String(body?.description ?? previous?.description ?? '').trim().slice(0, 1000)
    if (!name || !description) throw sceneError('请填写场景名称和固定特征。')
    if (!previous && scenes.length >= 100) throw sceneError('场景库最多保存 100 个场景。')
    const id = previous?.id ?? randomUUID()
    let file = previous?.file ?? ''
    if (body.refDataUrl === '') file = ''
    else if (body.refDataUrl !== undefined) {
      const { mimeType, buffer } = parseStudioImageDataUrl(body.refDataUrl)
      const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1]
      file = `${id}-${randomUUID()}.${ext}`
      await writeFileAtomicReplace(imageFile(root, file), buffer)
    }
    const scene = { id, name, description, file, updatedAt: new Date().toISOString() }
    await commit(root, [scene, ...scenes.filter(item => item.id !== id)], previous, scene)
    return summary(scene)
  })
}

export function deleteScene(root, id) {
  return withScenes(root, scenes => {
    const previous = findScene(scenes, id)
    return commit(root, scenes.filter(item => item.id !== id), previous)
  })
}

export function snapshotScene(root, jobId, id) {
  return withScenes(root, async scenes => {
    const scene = findScene(scenes, id)
    const snapshot = { id, name: scene.name, description: scene.description }
    if (scene.file) {
      const { buffer, mimeType } = await readImage(root, scene)
      snapshot.assetId = (await writeStudioRefImage(root, jobId, buffer, mimeType)).assetId
    }
    return snapshot
  })
}

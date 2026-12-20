import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deleteScene, listScenes, saveScene, sceneDetail, snapshotScene } from '../src/studio-scenes.js'
import { readStudioRefImage } from '../src/studio-store.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const image = (bytes = png) => `data:image/png;base64,${bytes.toString('base64')}`
const scene = { name: '书店', description: '落地窗在左侧，窗边挂铜铃，暖棕色。' }

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'studio-scenes-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('并发新建不丢场景，编辑置顶，纯文字快照不带图', async t => {
  const root = await workspace(t)
  assert.deepEqual(await listScenes(root), [])
  const [{ id }, other] = await Promise.all([saveScene(root, scene), saveScene(root, { ...scene, name: '客厅' })])
  const updated = await saveScene(root, { id, name: ' 旧书店 ' })
  assert.deepEqual(await listScenes(root), [updated, other])
  assert.deepEqual(await sceneDetail(root, id), { ...updated, refDataUrl: '' })
  assert.deepEqual(await snapshotScene(root, 'job-001', id), { ...scene, id, name: '旧书店' })
  await deleteScene(root, id)
  await assert.rejects(sceneDetail(root, id), { status: 404 })
  await assert.rejects(saveScene(root, { ...scene, id }), { status: 404 })
  assert.deepEqual(await listScenes(root), [other])
})

test('替换、清空和删除均清理旧图，任务快照不随场景库变化', async t => {
  const root = await workspace(t)
  const files = () => readdir(join(root, 'image-studio', 'scenes'))
  const { id, updatedAt } = await saveScene(root, { ...scene, refDataUrl: image() })
  assert.deepEqual(await listScenes(root), [{ ...scene, id, updatedAt, hasImage: true }])
  const initial = await files()
  const snapshot = await snapshotScene(root, 'job-001', id)
  assert.ok(snapshot.assetId)
  await saveScene(root, { id, name: '改名' })
  await assert.rejects(saveScene(root, { id, refDataUrl: 'data:image/png;base64,YQ==' }), /参考图/)
  assert.equal((await sceneDetail(root, id)).refDataUrl, image())
  assert.deepEqual(await files(), initial)
  const replacement = image(Buffer.concat([png, Buffer.from('2')]))
  await saveScene(root, { id, refDataUrl: replacement })
  assert.equal((await files()).length, 1)
  assert.notDeepEqual(await files(), initial)
  assert.equal((await sceneDetail(root, id)).refDataUrl, replacement)
  await saveScene(root, { id, refDataUrl: '' })
  assert.deepEqual(await files(), [])
  assert.equal((await sceneDetail(root, id)).hasImage, false)
  await saveScene(root, { id, refDataUrl: image() })
  await deleteScene(root, id)
  assert.deepEqual(await files(), [])
  assert.equal(snapshot.name, scene.name)
  assert.deepEqual((await readStudioRefImage(root, 'job-001', snapshot.assetId)).buffer, png)
})

test('拒绝空白字段、越界编号和被篡改的图片路径', async t => {
  const root = await workspace(t)
  await assert.rejects(saveScene(root, { ...scene, name: ' ' }), { status: 400 })
  await assert.rejects(saveScene(root, { ...scene, description: ' ' }), { status: 400 })
  await assert.rejects(saveScene(root, { ...scene, id: '../escape' }), { status: 400 })
  const { id } = await saveScene(root, { ...scene, file: '../outside.png' })
  assert.equal((await sceneDetail(root, id)).refDataUrl, '')
  const index = join(root, 'image-studio', 'scenes.json')
  const data = JSON.parse(await readFile(index, 'utf8'))
  data.scenes[0].file = '../outside.png'
  await writeFile(index, JSON.stringify(data))
  await assert.rejects(sceneDetail(root, id), /路径/)
  await assert.rejects(deleteScene(root, id), /路径/)
})

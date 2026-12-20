import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { characterDetail, characterImageDataUrl, exportStudioCharacters, importStudioCharacters, saveStudioCharacter } from '../src/studio-characters.js'

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const image = () => `data:image/png;base64,${PNG}`

async function rootDir() {
  return mkdtemp(join(tmpdir(), 'studio-characters-'))
}

test('角色保存多图、标准历史和详情只返回 data URL', async () => {
  const root = await rootDir()
  let character = await saveStudioCharacter(root, {
    name: '阿月', description: '稳定外观', personality: '沉静', refDataUrl: image(),
    references: [{ type: 'side', label: '侧面', refDataUrl: image() }],
    relations: [{ targetId: 'other', label: '朋友' }],
  })
  assert.equal(character.references.length, 1)
  assert.equal(character.versions.length, 0)
  character = await saveStudioCharacter(root, { id: character.id, name: '阿月', description: '稳定外观', refDataUrl: image() })
  assert.equal(character.versions.length, 0)
  const changed = `data:image/png;base64,${Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.from('2')]).toString('base64')}`
  character = await saveStudioCharacter(root, { id: character.id, refDataUrl: changed })
  assert.equal(character.versions.length, 1)
  await assert.rejects(saveStudioCharacter(root, { id: character.id, references: [{ refDataUrl: 'invalid' }] }), /参考图/)
  assert.equal((await characterDetail(root, character.id)).references.length, 1)
  assert.equal(character.relations[0].targetId, 'other')
  const detail = await characterDetail(root, character.id)
  assert.match(detail.refDataUrl, /^data:image\/png;base64,/)
  assert.match(detail.references[0].refDataUrl, /^data:image\/png;base64,/)
  assert.match(detail.versions[0].refDataUrl, /^data:image\/png;base64,/)
  assert.equal(JSON.stringify(detail).includes('file'), false)
  assert.equal((await characterImageDataUrl(root, { image: character.references[0] })).startsWith('data:image/png'), true)
})

test('同时保存不同角色不会丢失更改', async () => {
  const root = await rootDir()
  await Promise.all(['小满', '小暑'].map(name => saveStudioCharacter(root, { name, description: '蓝衣' })))
  assert.equal((await exportStudioCharacters(root)).characters.length, 2)
})

test('标准形象仅保留最近五版，恢复和移除都可回退', async () => {
  const root = await rootDir()
  const { id } = await saveStudioCharacter(root, { name: '小满', description: '蓝衣', refDataUrl: image() })
  for (let i = 1; i <= 7; i++) {
    const png = Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.from([i])])
    await saveStudioCharacter(root, { id, refDataUrl: `data:image/png;base64,${png.toString('base64')}` })
  }
  const before = await characterDetail(root, id)
  assert.equal(before.versions.length, 5)
  const restored = before.versions[2].refDataUrl
  await saveStudioCharacter(root, { id, refDataUrl: restored })
  const after = await characterDetail(root, id)
  assert.equal(after.refDataUrl, restored)
  assert.equal(after.versions.at(-1).refDataUrl, before.refDataUrl)
  await saveStudioCharacter(root, { id, refDataUrl: '' })
  const cleared = await characterDetail(root, id)
  assert.equal(cleared.refDataUrl, '')
  assert.equal(cleared.versions.at(-1).refDataUrl, restored)
})

test('保存不接受客户端 versions，导入不覆盖本地图片，导出为纯文本', async () => {
  const root = await rootDir()
  const saved = await saveStudioCharacter(root, { name: '角色', description: '特征', refDataUrl: image(), versions: [{ file: '../../bad' }] })
  const exported = await exportStudioCharacters(root)
  assert.equal(exported.characters[0].versions, undefined)
  await importStudioCharacters(root, { characters: [{ id: saved.id, name: '更新', description: '新特征', refDataUrl: image(), references: [{ type: 'front', refDataUrl: image() }] }] })
  const detail = await characterDetail(root, saved.id)
  assert.match(detail.refDataUrl, /^data:image\/png;base64,/)
  assert.equal(detail.references.length, 0)
  const stored = JSON.parse(await readFile(join(root, 'image-studio', 'characters.json'), 'utf8'))
  assert.equal(stored.characters[0].name, '更新')
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extractStoryCast, generateCharacterAsset } from '../src/studio-character-ai.js'
import { listStudioCharacters, saveStoryCast, saveStudioCharacter } from '../src/studio-characters.js'
import { updateSettings } from '../src/settings.js'
import { makeTempRoot, TINY_PNG } from './studio-fixtures.mjs'

const refDataUrl = `data:image/png;base64,${TINY_PNG.toString('base64')}`

test('提取故事角色：预览不落库，确认后关系指向正式 ID，复用不覆盖原档', async () => {
  const root = await makeTempRoot('story-cast-')
  const existing = await saveStudioCharacter(root, { name: '阿青', description: '原档', refDataUrl })
  const characters = [
    { name: '小橘', role: 'protagonist', description: '橘色', relations: [{ targetName: '阿青', label: '同伴' }, { targetName: '未知', label: '朋友' }] },
    { name: '小橘', description: '重复' },
    { name: '阿青', description: '临时', relations: [{ targetName: '小橘', label: '同伴' }] },
  ]
  const ctx = { get(key) {
    if (key === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'test', model: 'test' }) }
    if (key === 'llm') return { prepareCall: async (_opts, _signal, cb) => cb({ config: {}, async *stream() {
      yield { type: 'text-delta', text: JSON.stringify({ characters }) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } }) }
  } }
  const preview = await extractStoryCast(ctx, '小橘与阿青结伴出发。')
  assert.equal(preview.length, 2)
  assert.deepEqual(preview[0].relations, [{ targetId: preview[1].key, label: '同伴' }])
  assert.equal((await listStudioCharacters(root)).length, 1)
  await assert.rejects(saveStoryCast(root, [preview[0], { ...preview[1], description: '' }]), /补全/)
  assert.equal((await listStudioCharacters(root)).length, 1)
  const cast = await saveStoryCast(root, [preview[0], { ...preview[1], libraryId: existing.id }])
  assert.equal(cast[0].relations[0].targetId, existing.id)
  assert.equal(cast[1].description, '原档')
  assert.equal(cast[1].image.file, existing.image.file)
  assert.equal((await listStudioCharacters(root)).length, 2)
  const subset = await saveStoryCast(root, [{ ...preview[0], name: '另一只猫' }])
  assert.deepEqual(subset[0].relations, [])
})

test('角色资产：三视图与表情图走图室提供方，标准图只作为图片附件传递', async () => {
  const root = await makeTempRoot('character-ai-')
  await updateSettings(root, { coverProvider: 'ark', arkKey: 'fixture-key', arkModel: 'doubao-seedream-5-5-261028' })
  const calls = []
  const fetchImpl = async (_url, init) => {
    calls.push(JSON.parse(init.body))
    return Response.json({ data: [{ b64_json: TINY_PNG.toString('base64') }] })
  }
  for (const kind of ['turnaround', 'expression']) {
    const result = await generateCharacterAsset({ store: { root }, fetchImpl, env: {} }, {
      kind, brief: '戴围巾', character: { name: '阿橘', refDataUrl }, recipe: { provider: 'ark', resolution: '2K', style: '' },
    })
    assert.equal(result.refDataUrl, refDataUrl)
  }
  assert.equal(calls.length, 2)
  assert.match(calls[0].prompt, /角色三视图/)
  assert.match(calls[1].prompt, /表情组图/)
  for (const call of calls) {
    assert.ok(JSON.stringify(call.image).includes(refDataUrl))
    assert.doesNotMatch(call.prompt, /base64/)
    assert.match(call.prompt, /阿橘/)
  }
})

test('角色资产：无输入、无模型和不合法参考图在请求前拒绝', async () => {
  await assert.rejects(generateCharacterAsset({}, { kind: 'card' }), /请填写故事/)
  await assert.rejects(generateCharacterAsset({}, { kind: 'card', brief: '故事' }), /文本模型/)
  await assert.rejects(generateCharacterAsset({}, { kind: 'expression', character: { refDataUrl: 'bad' } }), /参考图/)
})

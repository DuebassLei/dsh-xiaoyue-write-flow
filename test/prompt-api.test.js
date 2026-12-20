import { test } from 'node:test'
import assert from 'node:assert/strict'
import { promptApi, resolvePrompt, variableNames } from '../client/prompt-api.js'
import { setApiTransport } from '../client/runtime.js'

test('模板按首次出现顺序提取变量，按字面量替换，不递归展开用户输入', () => {
  const template = '画 {{ 主题 }}，{{构图}}\n{{主题}} / {{可选}}'
  assert.deepEqual(variableNames(template), ['主题', '构图', '可选'])
  assert.equal(resolvePrompt(template, { 主题: '$&{{构图}}', 构图: '居中' }), '画 $&{{构图}}，居中\n$&{{构图}} / ')
  assert.equal(resolvePrompt('{{constructor}}', {}), '')
  assert.deepEqual(variableNames('普通提示词'), [])
})

test('提示词库沿用宿主传输，详情编码参数、生成使用 POST', async t => {
  setApiTransport((path, options) => ({ path, options }))
  t.after(() => setApiTransport(null))
  assert.equal((await promptApi()).path, 'studio/prompts')
  assert.equal((await promptApi('detail', { id: 'a&b' })).path, 'studio/prompts/detail?id=a%26b')
  assert.equal((await promptApi('state')).path, 'studio/state')
  const generated = await promptApi('generate', { prompt: '咖啡馆' })
  assert.equal(generated.options.method, 'POST')
  assert.equal(JSON.parse(generated.options.body).prompt, '咖啡馆')
})

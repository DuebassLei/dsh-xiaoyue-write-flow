import test from 'node:test'
import assert from 'node:assert/strict'
import { inferPromptFromImage } from '../src/prompt-infer.js'
import { callModel } from '../src/ai.js'

const imageDataUrl = 'data:image/png;base64,iVBORw=='

function mockContext({ inputModalities, fail = false } = {}) {
  const calls = []
  const services = {
    agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'vision' }) },
    attachments: { saveImage: () => assert.fail('不应保存图片') },
    llm: {
      listModels: async () => [{ id: 'vision', inputModalities }],
      async prepareCall(options) {
        return {
          async *stream(request) {
            calls.push({ options, request })
            if (fail) throw new Error('Model does not support image inputs')
            yield { type: 'text-delta', text: ' 暖色' }
            yield { type: 'text-delta', text: '水彩画。\n' }
          },
        }
      },
    },
  }
  return { ctx: { get: key => services[key] }, calls }
}

test('反推四种模式，按视觉任务传入内存图片并拼接流式结果', async () => {
  const { ctx, calls } = mockContext({ inputModalities: ['text', 'image'] })
  for (const [mode, focus] of Object.entries({ full: /完整/, style: /视觉风格/, composition: /构图/, subject: /主体的外形/ })) {
    const result = await inferPromptFromImage({
      ctx, imageDataUrl, mode,
      model(inlineCtx, params) {
        assert.equal(params.strictImages, true)
        assert.equal(params.visionSupport, true)
        assert.deepEqual(params.images, [imageDataUrl])
        return callModel(inlineCtx, params)
      },
    })
    assert.equal(result, '暖色水彩画。')
    const { options, request } = calls.at(-1)
    assert.deepEqual(options, { provider: 'mock', model: 'vision', maxTokens: 2000 })
    assert.match(request.system, /中文提示词.*不要解释.*Markdown/)
    const [message] = request.messages
    assert.equal(message.source.task, 'visual')
    assert.match(message.content[0].text, focus)
    assert.deepEqual(message.content[1], { type: 'image', mediaType: 'image/png', mimeType: 'image/png', data: 'iVBORw==' })
  }
  assert.equal(calls.length, 4)
})

test('非法模式、图片格式和 Base64 在调用模型前被拒绝', async () => {
  const { ctx, calls } = mockContext()
  for (const mode of [undefined, 'other', 'constructor', ['full']]) {
    await assert.rejects(inferPromptFromImage({ ctx, imageDataUrl, mode }), { status: 400, message: /模式/ })
  }
  for (const value of [null, 'remote.png', 'data:image/gif;base64,AAAA', 'data:image/png;base64,', 'data:image/jpeg;base64,A=AA', 'data:image/webp;base64,AAA']) {
    await assert.rejects(inferPromptFromImage({ ctx, imageDataUrl: value, mode: 'full' }), { status: 400, message: /Base64/ })
  }
  assert.equal(calls.length, 0)
})

test('按解码字节允许 12MB，超出一个字节即拒绝', async () => {
  const { ctx, calls } = mockContext()
  const data = 'A'.repeat(16 * 1024 * 1024)
  const infer = imageDataUrl => inferPromptFromImage({ ctx, imageDataUrl, mode: 'style' })
  await infer(`data:image/jpeg;base64,${data}`)
  await infer('data:image/webp;base64,AAAA')
  await assert.rejects(infer(`data:image/jpeg;base64,${data}AA==`), /12MB/)
  assert.equal(calls.length, 2)
})

test('模型明确不支持视觉或运行时拒图均报中文错误，不降级', async () => {
  for (const [settings, count] of [[{ inputModalities: ['text'] }, 0], [{ fail: true }, 1]]) {
    const { ctx, calls } = mockContext(settings)
    await assert.rejects(inferPromptFromImage({ ctx, imageDataUrl, mode: 'subject' }), {
      status: 400, code: 'VISION_UNSUPPORTED', message: /视觉模型/,
    })
    assert.equal(calls.length, count)
  }
})

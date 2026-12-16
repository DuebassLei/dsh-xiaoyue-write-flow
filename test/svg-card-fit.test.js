import assert from 'node:assert/strict'
import test from 'node:test'
import { svgCardFit } from '../src/svg-card-fit.js'
import { svgCardError } from '../client/svg-cards-model.js'
import { SVG_CARD_KINDS } from '../src/svg-card-catalog.js'

const examples = {
  'svg-quote': '我自己开源过不少 Skill，对这件事特别有感触。Skill 最值钱的地方，是把一个人的判断固定下来。',
  'svg-steps': '先选好素材，再剪掉空白，最后添加字幕。',
  'svg-timeline': '周一选题，周三交稿，周五发布。',
  'svg-bars': '初稿用时 40 分钟，现在只要 10 分钟。',
  'svg-table': '| 工具 | 用途 |\n| --- | --- |\n| 稿面 | 写作 |',
  'svg-faq': '怎样选题？从读者的问题里找。',
  'svg-compare': '以前手动复制，现在一键排版。',
  'svg-breakdown': '角色：编辑。任务：改稿。限制：不能虚构。',
  'svg-concept': '什么是工作流？',
  'svg-phone': '09:00 提醒写稿，14:30 再发消息，晚上打卡。',
  'svg-funnel': '首先收集问题，然后筛选，最后聚焦其中一个。',
  'svg-orbit': '好故事有三个要素，人物、冲突和转折。',
}
for (const [kind, source] of Object.entries(examples)) {
  test('根据原段落推荐 ' + kind, () => {
    const fit = svgCardFit(source)
    assert.equal(fit.choices[0].kind, kind)
    assert.ok(fit.choices[0].reason)
    assert.ok(fit.choices.length <= 2)
    for (const item of fit.choices) {
      assert.ok(SVG_CARD_KINDS.includes(item.kind))
      assert.equal(fit.blocked(item.kind), '')
    }
  })
}
test('版本号、列表序号和不同单位不当成数值对比，数字缺失时仍允许其他手动选择', () => {
  for (const text of ['升级 v1.0，接着发布 v2.0', '1. 导入\n2. 裁切\n3. 发送', '耗时 10 分钟，收集 20 篇。']) {
    assert.ok(!svgCardFit(text).choices.some(c => c.kind === 'svg-bars'))
  }
  const fit = svgCardFit(examples['svg-quote'])
  assert.match(fit.blocked('svg-bars'), /数值/)
  assert.equal(fit.blocked('svg-steps'), '')
  assert.equal(svgCardFit('占比 12%').blocked('svg-bars'), '')
  assert.equal(svgCardFit('以前 20%，现在 40%。').choices[1].kind, 'svg-compare')
})
test('纯媒体与占位提示换段，短标题不强行推荐', () => {
  for (const raw of ['![说明](https://example.com/1.jpg)', '[图：待补]', '---', '']) {
    const fit = svgCardFit(raw)
    assert.deepEqual(fit.choices, [])
    assert.match(fit.blocked('svg-quote'), /文字段落/)
  }
  assert.equal(svgCardFit('## 开头').blocked('svg-steps'), '')
  assert.deepEqual(svgCardFit('## 开头').choices, [])
})
test('服务拒绝已知版式时提示版本检查，其他错误保留', () => {
  assert.match(svgCardError('请选择有效的动画卡类型。', '金句海报'), /服务未识别「金句海报」/)
  assert.equal(svgCardError('网络异常', '金句海报'), '网络异常')
})

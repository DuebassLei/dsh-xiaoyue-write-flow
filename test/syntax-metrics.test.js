import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyzeSyntaxMetrics } from '../src/syntax-metrics.js'

test('analyzeSyntaxMetrics flags high colon density, excessive corner quotes, and choppy single-clause staccato', () => {
  const aiText = [
    '第一眼我愣了一下。',
    '是我。',
    '表单只有三项：出镜人物、商品照片、补充说明。',
    '点击「开始生成」和「继续编辑」，再看「素材库」和「时间线」。',
  ].join('\n\n')
  const m = analyzeSyntaxMetrics(aiText)
  assert.ok(m.colonsPer1k > 1.5)
  assert.ok(m.cornerQuotesPer1k > 0.8)
  assert.ok(m.commaToPeriodRatio < 2.0)
  assert.ok(m.warnings.length >= 3)
})

test('analyzeSyntaxMetrics passes natural comma-chained spoken prose with zero warnings', () => {
  const humanText = [
    '前两天我把老项目重新拉起来测了一遍，本来以为装完就能直接跑通，结果刚连上去就卡在端口冲突那儿了，折腾了十几分钟才发现后台还挂着上周忘关的进程。',
    '把那个旧进程杀掉之后再试，这次响应倒是快了不少，十来秒就把整套页面渲染出来了，虽然细节上还有两处对齐看着有点别扭，不过拿来应急已经完全够用了。',
    '其实讲道理，我自己平时用这些工具的时候，最在意的倒不是它宣传页上写得多厉害，而是真遇到报错的时候能不能顺着日志一眼看明白问题出在哪儿，不然光是猜原因就能把人耗干。',
  ].join('\n\n')
  const m = analyzeSyntaxMetrics(humanText)
  assert.ok(m.commaToPeriodRatio >= 2.0)
  assert.ok(m.colonsPer1k <= 1.5)
  assert.ok(m.cornerQuotesPer1k <= 0.8)
  assert.ok(m.singleClauseParaPct <= 15)
  assert.ok(m.multiCommaParaPct >= 32)
  assert.deepEqual(m.warnings, [])
})

test('analyzeSyntaxMetrics handles empty and period-free text without NaN or Infinity', () => {
  const empty = analyzeSyntaxMetrics('')
  assert.equal(empty.paras, 0)
  assert.equal(Number.isFinite(empty.commaToPeriodRatio), true)
  assert.equal(Number.isFinite(empty.colonsPer1k), true)

  const noPeriod = analyzeSyntaxMetrics('这一段只有逗号，没有句号，用来验证不会除以零')
  assert.equal(Number.isFinite(noPeriod.commaToPeriodRatio), true)
  assert.equal(noPeriod.commaToPeriodRatio, 2)
})

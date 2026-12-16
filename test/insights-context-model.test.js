import assert from 'node:assert/strict'
import test from 'node:test'
import { buildDraftContext, CONTEXT_LESSON_LIMIT, CONTEXT_SEED_PREFIX } from '../client/insights-context-model.js'

// 一份有完整发表后 7 天数据的明细，每天阅读 reads。
function detail(key, { draftId = null, topic = '', reads = 100, opening = `${key} 的开头`, publishedAt = '2026-11-01', days = 7 } = {}) {
  const daily = Array.from({ length: days }, (_, index) => {
    const date = new Date(`${publishedAt}T00:00:00Z`)
    date.setUTCDate(date.getUTCDate() + index)
    return { channel: '全部', date: date.toISOString().slice(0, 10), reads, shares: 1 }
  })
  return { key, title: `标题 ${key}`, articleKey: `row-${key}`, draftId, topic, publishedAt, importedAt: `2026-11-20T00:00:0${key.length}Z`, daily, draftContext: opening ? { opening } : null }
}
const attempt = (id, sourceKey, draftId, result = null, action = `改法 ${id}`) => ({ id, sourceKey, action, draftId, result })

test('没有稿件、没有复盘、没有相关条目时返回 null', () => {
  assert.equal(buildDraftContext(), null)
  assert.equal(buildDraftContext({ draftId: 'a1' }), null)
  assert.equal(buildDraftContext({ draftId: 'a1', insights: { details: [], experiments: [] } }), null)
  assert.equal(buildDraftContext({ insights: { experiments: [attempt('e1', 'src', 'a1')] } }), null)
  // 只有「继续观察」的结论、或别的稿件的未结论尝试，都不算。
  assert.equal(buildDraftContext({ draftId: 'a1', insights: { experiments: [attempt('e1', 'src', 'a2', 'observe'), attempt('e2', 'src', 'a2')] } }), null)
})

test('这篇要试：只取关联本稿且未下结论的尝试，保持原顺序', () => {
  const insights = {
    details: [detail('src')],
    experiments: [attempt('e1', 'src', 'a1'), attempt('e2', 'src', 'a2'), attempt('e3', 'gone', 'a1'), attempt('e4', 'src', 'a1', null, '  ')],
  }
  const result = buildDraftContext({ draftId: 'a1', insights })
  assert.deepEqual(result.attempts, [
    { id: 'e1', action: '改法 e1', sourceKey: 'src', sourceTitle: '标题 src' },
    { id: 'e3', action: '改法 e3', sourceKey: 'gone', sourceTitle: '' },
  ])
  assert.deepEqual(result.lessons, [])
  assert.equal(result.opening, null)
})

test('之前的结论：值得再试排在到此为止前，最多 3 条，不含本稿和继续观察', () => {
  const insights = {
    details: [detail('src')],
    experiments: [
      attempt('s1', 'src', 'b1', 'stop'), attempt('r1', 'src', 'b2', 'repeat'), attempt('o1', 'src', 'b3', 'observe'),
      attempt('r2', 'src', 'b4', 'repeat'), attempt('mine', 'src', 'a1', 'repeat'), attempt('s2', 'src', 'b5', 'stop'), attempt('r3', 'gone', null, 'repeat'),
    ],
  }
  const result = buildDraftContext({ draftId: 'a1', insights })
  assert.equal(CONTEXT_LESSON_LIMIT, 3)
  assert.deepEqual(result.lessons.map(item => item.id), ['r1', 'r2', 'r3'])
  assert.deepEqual(result.lessons[0], { id: 'r1', action: '改法 r1', result: 'repeat', sourceKey: 'src', sourceTitle: '标题 src' })
  assert.equal(result.lessons[2].sourceTitle, '')
  assert.deepEqual(result.attempts, [])
  assert.equal(result.opening, null)
})

test('同题材开头：取同题材里 7 天阅读最高、有开头、不是本稿的一篇', () => {
  const insights = {
    details: [
      detail('src', { topic: '实测', reads: 100 }),
      detail('best', { topic: '实测', reads: 300 }),
      detail('self', { topic: '实测', reads: 900, draftId: 'a1' }),
      detail('noopen', { topic: '实测', reads: 800, opening: '' }),
      detail('short', { topic: '实测', reads: 700, days: 3 }),
      detail('other', { topic: '教程', reads: 999 }),
    ],
    experiments: [attempt('e1', 'src', 'a1')],
  }
  assert.deepEqual(buildDraftContext({ draftId: 'a1', insights }).opening, { topic: '实测', title: '标题 best', reads: 2100, text: 'best 的开头' })
  // 同题材只有来源自己时，用来源自己的开头。
  insights.details = [detail('src', { topic: '实测', reads: 100 })]
  assert.deepEqual(buildDraftContext({ draftId: 'a1', insights }).opening, { topic: '实测', title: '标题 src', reads: 700, text: 'src 的开头' })
})

test('同题材开头：第一条尝试的来源没有题材时，用下一条尝试的来源', () => {
  const insights = {
    details: [detail('plain'), detail('tagged', { topic: '实测', reads: 50 })],
    experiments: [attempt('e1', 'plain', 'a1'), attempt('e2', 'tagged', 'a1')],
  }
  assert.equal(buildDraftContext({ draftId: 'a1', insights }).opening.title, '标题 tagged')
})

test('残缺数据：缺字段的明细和空条目不抛错', () => {
  const insights = {
    details: [null, { key: 'src', title: '标题 src', topic: '实测' }, { key: 'nodate', topic: '实测', daily: [] }, detail('ok', { topic: '实测' })],
    experiments: [null, { id: 'e1', sourceKey: 'src', draftId: 'a1' }, attempt('e2', 'src', 'a1'), attempt('e3', 'ok', 'a1')],
  }
  const result = buildDraftContext({ draftId: 'a1', insights })
  assert.deepEqual(result.attempts.map(item => item.id), ['e2', 'e3'])
  assert.equal(result.attempts[0].sourceTitle, '标题 src')
  assert.equal(result.opening.title, '标题 ok')
  assert.equal(buildDraftContext({ draftId: 'a1', insights: { details: 'x', experiments: {} } }), null)
})

test('填入对话框的前缀文案固定', () => {
  assert.equal(CONTEXT_SEED_PREFIX, '按复盘里记下的改法调整本篇：')
})

test('Task 5 只有收藏参考也能出卡，主尝试排第一，隐藏项不进可选收藏', () => {
  const insights = {
    details: [],
    experiments: [attempt('e1', 'src', 'a1', null, '第一条'), attempt('e2', 'src', 'a1', null, '主尝试')],
    primaryAttemptByDraft: { a1: 'e2' },
    savedLessons: {
      l1: { id: 'l1', key: 'k1', title: '旧文一', part: '正文', text: '讲效果紧跟实测数字', quote: '216 条消息' },
      l2: { id: 'l2', key: 'k2', title: '旧文二', part: '', text: '短句收尾', quote: '' },
    },
    draftReferences: {
      '["a1","l1"]': { draftId: 'a1', lessonId: 'l1', state: 'pinned', revision: 1 },
      '["a1","l2"]': { draftId: 'a1', lessonId: 'l2', state: 'hidden', revision: 1 },
    },
  }
  const ctx = buildDraftContext({ draftId: 'a1', insights })
  assert.equal(ctx.attempts[0].id, 'e2')
  assert.equal(ctx.primaryAttemptId, 'e2')
  assert.equal(ctx.pinnedReferences.length, 1)
  assert.equal(ctx.pinnedReferences[0].quote, '216 条消息')
  assert.deepEqual(ctx.pickableLessons.map(x => x.id), ['l1'])

  // 没有任何尝试和结论、只有一条 pinned 收藏参考也能出卡
  const onlyRef = buildDraftContext({
    draftId: 'a1',
    insights: {
      details: [],
      experiments: [],
      savedLessons: { l1: insights.savedLessons.l1 },
      draftReferences: { '["a1","l1"]': { draftId: 'a1', lessonId: 'l1', state: 'pinned', revision: 1 } },
    },
  })
  assert.ok(onlyRef)
  assert.equal(onlyRef.pinnedReferences.length, 1)
})

test('Task 7 可选的相关参考：同环节同题材优先、去重、排除隐藏与 stop 写法，不按阅读量排序', () => {
  const insights = {
    details: [
      detail('d_tool', { topic: '工具', reads: 10 }),
      detail('d_life', { topic: '随笔', reads: 99999 }),
    ],
    drafts: [{ id: 'a1', reviewTopic: '工具' }],
    experiments: [
      { id: 'e_cur', sourceKey: 'd_tool', action: '首段直接给截图', draftId: 'a1', part: '开头', result: null },
      { id: 'e_stop', sourceKey: 'd_tool', action: '已停用写法', draftId: 'old', lessonId: 'l_stop', methodId: 'm_stop', result: 'stop' },
    ],
    savedLessons: {
      l_pinned: { id: 'l_pinned', key: 'row-d_tool', part: '开头', text: '已手选', quote: 'q0', savedAt: '2026-12-05T00:00:00Z' },
      l_hidden: { id: 'l_hidden', key: 'row-d_tool', part: '开头', text: '已隐藏', quote: 'qh', savedAt: '2026-12-06T00:00:00Z' },
      l_stop: { id: 'l_stop', key: 'row-d_tool', part: '开头', text: '已到此为止', quote: 'qs', savedAt: '2026-12-07T00:00:00Z' },
      l_high_reads_other_topic: { id: 'l_high_reads_other_topic', key: 'row-d_life', part: '开头', text: '高阅读异题材', quote: 'q2', savedAt: '2026-12-09T00:00:00Z' },
      l_same_topic: { id: 'l_same_topic', key: 'row-d_tool', part: '开头', text: '同题材同环节', quote: 'q1', savedAt: '2026-12-01T00:00:00Z' },
      l_same_topic_dup: { id: 'l_same_topic_dup', key: 'row-d_tool', part: '开头', text: '同来源重复句', quote: 'q1', savedAt: '2026-12-01T00:00:00Z' },
    },
    draftReferences: {
      '["a1","l_pinned"]': { draftId: 'a1', lessonId: 'l_pinned', state: 'pinned', revision: 1 },
      '["a1","l_hidden"]': { draftId: 'a1', lessonId: 'l_hidden', state: 'hidden', revision: 1 },
    },
  }
  const ctx = buildDraftContext({ draftId: 'a1', insights, draftTopic: '工具' })
  assert.deepEqual(ctx.suggestedReferences.map(r => r.id), ['l_same_topic', 'l_high_reads_other_topic'])

  // 回归：待判断再试（result: null）排在更早的 stop 之前时，仍按最近已判断结论 stop 排除
  const withPendingRetry = {
    ...insights,
    experiments: [
      { id: 'e_cur', sourceKey: 'd_tool', action: '首段直接给截图', draftId: 'a1', part: '开头', result: null },
      { id: 'e_retry_pending', sourceKey: 'd_tool', action: '再试一次（待判断）', draftId: 'a2', lessonId: 'l_stop', methodId: 'm_stop', result: null },
      { id: 'e_stop', sourceKey: 'd_tool', action: '已停用写法', draftId: 'old', lessonId: 'l_stop', methodId: 'm_stop', result: 'stop', activeDecisionId: 'dec_stop' },
    ],
    reviewDecisions: {
      dec_stop: { id: 'dec_stop', experimentId: 'e_stop', result: 'stop', decidedAt: '2026-12-01T10:00:00Z' },
    },
  }
  const ctxRetry = buildDraftContext({ draftId: 'a1', insights: withPendingRetry, draftTopic: '工具' })
  assert.equal(ctxRetry.suggestedReferences.some(r => r.id === 'l_stop'), false)

  // 回归：按 decidedAt 判断最近结论，不按数组顺序误判
  const byDecidedAt = {
    ...insights,
    experiments: [
      { id: 'e_cur', sourceKey: 'd_tool', action: '首段直接给截图', draftId: 'a1', part: '开头', result: null },
      // 数组排在前面，但判断时间更早（repeat）
      { id: 'e_earlier_repeat', sourceKey: 'd_tool', action: '旧再试', draftId: 'a2', lessonId: 'l_stop', methodId: 'm_stop', result: 'repeat', activeDecisionId: 'dec_old' },
      // 数组排在后面，但判断时间更晚（stop）
      { id: 'e_later_stop', sourceKey: 'd_tool', action: '新停用', draftId: 'a3', lessonId: 'l_stop', methodId: 'm_stop', result: 'stop', activeDecisionId: 'dec_new' },
    ],
    reviewDecisions: {
      dec_old: { id: 'dec_old', experimentId: 'e_earlier_repeat', result: 'repeat', decidedAt: '2026-12-01T10:00:00Z' },
      dec_new: { id: 'dec_new', experimentId: 'e_later_stop', result: 'stop', decidedAt: '2026-12-05T10:00:00Z' },
    },
  }
  assert.equal(buildDraftContext({ draftId: 'a1', insights: byDecidedAt, draftTopic: '工具' }).suggestedReferences.some(r => r.id === 'l_stop'), false)

  // 当更晚的判断是 repeat 时，重新允许出现在建议中
  byDecidedAt.reviewDecisions.dec_old.decidedAt = '2026-12-08T10:00:00Z'
  assert.equal(buildDraftContext({ draftId: 'a1', insights: byDecidedAt, draftTopic: '工具' }).suggestedReferences.some(r => r.id === 'l_stop'), true)
})

test('Task 16 稿面个人准则仅按未发表稿 reviewTopic 触发，暂停/待复核/按稿隐藏均不出现', () => {
  const insights = {
    details: [],
    experiments: [],
    writingPrinciples: {
      p1: { id: 'p1', name: '成果前置', scope: '工具实测', action: '前两段先放截图', exception: '风险先讲', enabled: true, needsReview: false },
      p_paused: { id: 'p_paused', name: '已暂停', scope: '工具实测', action: '不该出现', enabled: false, needsReview: false },
      p_review: { id: 'p_review', name: '待复核', scope: '工具实测', action: '不该出现', enabled: true, needsReview: true },
      p_other: { id: 'p_other', name: '其他题材', scope: '观点', action: '不该出现', enabled: true, needsReview: false },
    },
    principleDismissals: {
      '["a2","p1"]': { draftId: 'a2', principleId: 'p1', revision: 1 },
    },
  }
  const hit = buildDraftContext({ draftId: 'a1', insights, draftTopic: '工具实测' })
  assert.deepEqual(hit.principles.map(p => p.id), ['p1'])
  assert.equal(buildDraftContext({ draftId: 'a2', insights, draftTopic: '工具实测' }), null)
  assert.equal(buildDraftContext({ draftId: 'a1', insights, draftTopic: '' }), null)
})

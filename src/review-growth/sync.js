// 复盘成长模块的同步集合清单：供 cloud-merge 与读写端共享，零 Node 依赖。

export const growthKeys = [
  'draftReferences',
  'primaryAttemptByDraft',
  'reviewDecisions',
  'reviewEvidence',
  'writingPrinciples',
  'principleDismissals',
]

export const DELETE_WINS_GROWTH_KEYS = new Set(['lessons', 'reviewEvidence'])

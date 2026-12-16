// 全站 AI 模型的分场景槽位定义与任务路由：前后端共用，零外部依赖。

export const MODEL_SLOTS = [
  {
    id: 'write',
    label: '写稿与改稿',
    shortLabel: '写稿改稿',
    summary: '写初稿、对话改稿、按段 / 一键去 AI 味、写作口吻提炼与试写、单篇复盘',
    recommendVision: false,
  },
  {
    id: 'prep',
    label: '备稿与轻任务',
    shortLabel: '备稿轻任务',
    summary: '商单 Brief 提炼、自由纸条聚拢、拟标题、副标题、开头横幅与报告对齐',
    recommendVision: false,
  },
  {
    id: 'derive',
    label: '一稿多发',
    shortLabel: '一稿多发',
    summary: '串推改写、小红书文案与卡片组图 HTML 设计 / 单页重设计',
    recommendVision: true,
  },
  {
    id: 'visual',
    label: '风格与配图',
    shortLabel: '风格配图',
    summary: '封面 / 插图风格识图拆解、封面提示词、插图位策划与 SVG 动画卡',
    recommendVision: true,
  },
]

export const MODEL_SLOT_IDS = MODEL_SLOTS.map(slot => slot.id)

const SLOT_ID_SET = new Set(MODEL_SLOT_IDS)

const TASK_TO_SLOT = {
  'article-review': 'write',
  'review-grouping': 'write',
  draft: 'write',
  chat: 'write',
  fix: 'write',
  fixall: 'write',
  'style-analyze': 'write',
  'style-preview': 'write',

  'prep-extract-brief': 'prep',
  'prep-cluster-notes': 'prep',
  titles: 'prep',
  subtitles: 'prep',
  banner: 'prep',
  report: 'prep',

  'derive-xhs-card': 'derive',
  'derive-xhs-cards': 'derive',
  'derive-thread': 'derive',

  cover: 'visual',
  'inline-diagrams': 'visual',
  'svg-card-draft': 'visual',
  'cover-style-analyze': 'visual',
  'inline-style-analyze': 'visual',
  'inline-style-test-diagram': 'visual',
}

/** 将后端 task 名或槽位 ID 归类为对应的场景槽位；未匹配返回 null（走全局默认）。 */
export function slotForTask(taskOrSlot) {
  if (typeof taskOrSlot !== 'string' || !taskOrSlot) return null
  if (SLOT_ID_SET.has(taskOrSlot)) return taskOrSlot
  if (TASK_TO_SLOT[taskOrSlot]) return TASK_TO_SLOT[taskOrSlot]
  if (taskOrSlot.startsWith('derive-')) return 'derive'
  return null
}

/** 规整分场景模型覆盖对象：只保留合法槽位且 provider/model 均非空的条目。 */
export function normalizeModelSlots(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const id of MODEL_SLOT_IDS) {
    const entry = raw[id]
    const provider = typeof entry?.provider === 'string' ? entry.provider.trim().slice(0, 200) : ''
    const model = typeof entry?.model === 'string' ? entry.model.trim().slice(0, 200) : ''
    if (provider && model) out[id] = { provider, model }
  }
  return out
}

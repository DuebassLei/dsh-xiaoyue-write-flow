// 独立贴图的 Antigravity 零 Key 协作：对话里的账户模型按这里给的提示词策划、逐页出图，
// 写回时把它的输出当作「模型返回」交给与有模型时完全相同的策划/渲染流程（冻结、校验、按页合并都不另写一套）。
import { buildNewspicCardPrompt } from './derive.js'
import { freezeGenerationChoices, peekTemplateSnapshot, restyleWork } from './newspic-choices.js'
import { createDefaultPageRenderer, startRenderJob } from './newspic-jobs.js'
import { buildOutlinePrompt, createDefaultOutlinePlanner, planWorkOutline, prepareOutlineChannels } from './newspic-plan.js'
import { isImagePage } from './newspic-model.js'
import { getNewspicStore, hydrateNewspicInput } from './newspic-service.js'

export const NEWSPIC_COLLAB_TASKS = ['newspic_plan', 'newspic_card']

const bad = (message, status = 400) => Object.assign(new Error(message), { status })
const newRunId = () => `run_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`
const asModel = result => async () => String(result ?? '')

function requireWorkId(params) {
  const workId = typeof params?.workId === 'string' ? params.workId.trim() : ''
  if (!workId) throw bad('贴图协作任务需要 params.workId')
  return workId
}

function applyHint(task, params) {
  return `生成后立即调用 studio_apply_result({ task: ${JSON.stringify(task)}, params: ${JSON.stringify(params)}, result }) 写回贴图作品。`
}

// 出图队列：指定页按给定顺序；否则排这一版缺的页（整套生成时版本还不存在，即全部页）
async function cardPrompt({ newspicStore, root, params }) {
  const workId = requireWorkId(params)
  let work = await newspicStore.get(workId)
  const pageIds = Array.isArray(params.pageIds) && params.pageIds.length ? params.pageIds.map(String) : null
  const runId = params.runId || (pageIds && work.activeRunId) || newRunId()
  const run = await newspicStore.getRun(workId, runId)
  // 换个风格：这一套还没出第一页时按新风格改大纲（之后各页按这一套的大纲快照出图）
  if (params.style && typeof params.style === 'object' && !pageIds && !run) work = await restyleWork(newspicStore, workId, params.style)
  const outline = run?.outlineSnapshot?.pages?.length ? run.outlineSnapshot : work.outline
  if (!outline?.pages?.length) throw bad('请先完成大纲策划后再出图')
  const done = new Set((run?.payload?.cards ?? []).filter(c => c?.html).map(c => c.id))
  const imageIds = new Set(outline.pages.filter(isImagePage).map(p => p.id))
  const queue = (pageIds ?? outline.pages.map(p => p.id).filter(id => !done.has(id))).filter(id => !imageIds.has(id))
  if (!queue.length) throw bad('这一版没有需要绘制的页')
  const index = outline.pages.findIndex(p => p.id === queue[0])
  if (index < 0) throw bad(`要绘制的页不在该版本大纲中：${queue[0]}`)
  const text = typeof params.cardPrompt === 'string' ? params.cardPrompt : ''
  const { system, user } = await buildNewspicCardPrompt({ work, outline, index, root, cardPrompt: text })
  const nextParams = { workId, runId, pageId: queue[0], queue: queue.slice(1), ...(text ? { cardPrompt: text } : {}) }
  return {
    task: 'newspic_card',
    workId,
    page: index + 1,
    totalCards: outline.pages.length,
    remaining: queue.length,
    params: nextParams,
    system,
    user,
    applyHint: `输出第 ${index + 1} 页的 <xhs-page-style page="${index + 1}">（可选）与 <xhs-card page="${index + 1}"> 后，${applyHint('newspic_card', nextParams)}`,
  }
}

export async function getNewspicCollabPrompt({ store, root, task, params = {} }) {
  const newspicStore = getNewspicStore({ store, root })
  const resolvedRoot = root || store?.root
  if (task === 'newspic_card') return cardPrompt({ store, newspicStore, root: resolvedRoot, params })
  const workId = requireWorkId(params)
  const work = await newspicStore.get(workId)
  const { channels } = await prepareOutlineChannels({
    work,
    hydrateInput: (w, sourceText) => hydrateNewspicInput({ store, work: w, sourceText }),
  })
  const templateSnapshot = await peekTemplateSnapshot(resolvedRoot, work?.input)
  const { system, user } = buildOutlinePrompt({ work, channels, templateSnapshot })
  const mode = params.mode === 'review' ? 'review' : 'direct'
  const nextParams = { workId, mode }
  return {
    task,
    workId,
    params: nextParams,
    system,
    user,
    applyHint: `输出大纲 JSON 后，${applyHint('newspic_plan', nextParams)}${mode === 'direct' ? '写回结果会带第 1 页的出图提示词，请接着逐页出图。' : ''}`,
  }
}

export async function applyNewspicCollabResult({ store, root, task, params = {}, result }) {
  const newspicStore = getNewspicStore({ store, root })
  const resolvedRoot = root || store?.root
  const workId = requireWorkId(params)

  if (task === 'newspic_plan') {
    const mode = params.mode === 'review' ? 'review' : 'direct'
    const planned = await planWorkOutline({
      newspicStore,
      workId,
      mode,
      callPlanner: createDefaultOutlinePlanner({ callModelFn: asModel(result) }),
      freezeChoices: w => freezeGenerationChoices(newspicStore.root, w.input),
      hydrateInput: (w, sourceText) => hydrateNewspicInput({ store, work: w, sourceText }),
    })
    const pages = planned.outline.pages.length
    if (mode !== 'direct') {
      return { ok: true, task, workId, done: true, summary: `大纲已写回（共 ${pages} 页），等用户在贴图页确认后再出图。` }
    }
    const next = await cardPrompt({ store, newspicStore, root: resolvedRoot, params: { workId } })
    return { ok: true, task, workId, done: false, nextCardPrompt: next, summary: `大纲已写回（共 ${pages} 页）。请按下方提示词出第 1 页并写回。` }
  }

  const pageId = String(params.pageId || '')
  if (!pageId || !params.runId) throw bad('newspic_card 写回需要 params.runId 与 params.pageId（照抄 studio_get_prompt 给的 params）')
  let renderError = null
  const base = createDefaultPageRenderer({ root: resolvedRoot, callModelFn: asModel(result) })
  await startRenderJob({
    root: resolvedRoot,
    newspicStore,
    workId,
    runId: params.runId,
    targetPageIds: [pageId],
    cardPrompt: typeof params.cardPrompt === 'string' ? params.cardPrompt : '',
    renderPage: async args => {
      try {
        return await base(args)
      } catch (err) {
        renderError = err
        throw err
      }
    },
    concurrency: 1,
    host: 'antigravity',
  })
  if (renderError) throw renderError

  const queue = Array.isArray(params.queue) ? params.queue.map(String) : []
  if (!queue.length) {
    return { ok: true, task, workId, runId: params.runId, done: true, summary: '这一批页面已全部写回贴图画布。' }
  }
  const next = await cardPrompt({
    store,
    newspicStore,
    root: resolvedRoot,
    params: { workId, runId: params.runId, pageIds: queue, ...(params.cardPrompt ? { cardPrompt: params.cardPrompt } : {}) },
  })
  return { ok: true, task, workId, runId: params.runId, done: false, nextCardPrompt: next, summary: `${pageId} 已写回，还剩 ${queue.length} 页。请按下方提示词继续。` }
}

// client/studio-model.js
// 画室页的纯逻辑：画风/图型/主题色/影调分组筛选、进度文案、状态标签。无 DOM 依赖，可在 node:test 中直接测。
export const STUDIO_MODES_VIEW = [
  { id: 'single', label: '图片' },
  { id: 'series', label: '系列' },
  { id: 'comic', label: '漫图' },
  { id: 'book', label: '绘本' },
]

export function studioJobMode(job) {
  if (!job) return ''
  if (job.mode === 'comic') return job.book || job.recipe?.comic?.book ? 'book' : 'comic'
  if (job.mode === 'edit') return 'single'
  return job.mode === 'single' || job.mode === 'series' ? job.mode : ''
}

export function resultCanvasFit(width, height, count) {
  const columns = Math.min(count, 4)
  if (!columns) return 1
  const rows = Math.ceil(count / columns)
  return Math.min(1, Math.max(0.25, Math.min((width - 32) / (columns * 200 + (columns - 1) * 12), (height - 32) / (rows * 220 + (rows - 1) * 12))))
}

export function resultCanvasDrag(start, x, y) {
  const dx = x - start.x
  const dy = y - start.y
  const moved = start.moved || Math.hypot(dx, dy) >= 5
  return { moved, left: start.left - dx, top: start.top - dy }
}

export function isCurrentStudioEdit(context, current) {
  return Boolean(context && context === current.edit && context.jobId === current.jobId && context.mode === current.mode && context.request === current.request)
}

export const STUDIO_MODE_GUIDES = [
  {
    id: 'single',
    label: '图片',
    summary: '一个画面主题出一张图。',
    fit: '封面、正文单图、临时灵感草图。',
    steps: [
      '在上方「画面主题」里描述看得见的画面、动作与环境。',
      '左侧配方可选画风、图型、主题色、比例与补充说明。',
      '点击「生成图片」，完成后在结果区改图、放大或导出。',
    ],
    examples: [
      { label: '氛围场景', topic: '清晨的老式咖啡馆靠窗木桌，一只橘猫蜷在翻开的书旁打盹，阳光穿过木格窗在桌面投下斜长光影，白瓷杯口升起细细热气，窗外街道虚化成暖色光斑。写实摄影质感，浅景深，暖色调，画面右侧留出放标题的空白' },
      { label: '极简图标', topic: '极简线条风格的咖啡杯图标，杯身用一笔圆弧概括，把手和上升的热气各用两笔细线，米白纯色背景，主体居中，四周留出均匀边距，墨绿单色线条，无阴影无渐变，适合做应用图标' },
    ],
  },
  {
    id: 'series',
    label: '系列',
    summary: '一个母题拆成多张统一风格的套图。',
    fit: '封面系列、知识卡片合集、同一主题的多场景配图。',
    steps: [
      '填写整套图共同的「系列母题」，并设置张数（1–12 张）。',
      '点击「AI 规划套图」生成套图草稿，也可用 CSV 批量导入或手动添加。',
      '逐张修改标题、画面主题、文案与图型；「全套统一要求」会注入每张提示词保持统一。',
      '建议先点「先出样张」，确认风格后再点「生成全套」。',
    ],
    examples: [
      { label: '四季系列', topic: '山间咖啡馆的四季套图，共四张：同一扇木格窗、同一张靠窗木桌和一杯热咖啡，只换窗外景色。春天是盛开的樱花与飘落花瓣，夏天是雷雨敲打玻璃与水雾，秋天是红叶落在窗台与暖橘天光，冬天是白雪覆盖屋檐与屋内暖灯。四张构图和机位完全一致，写实插画风格，色调随季节变化' },
      { label: '教程卡片', topic: '新手整理读书笔记的五步法套图，共五张，每张只讲一步：划重点、写摘要、做标签、建索引、定期回顾。统一竖版卡片版式，左上角大号步骤序号，中间一幅扁平插画演示动作，底部两行短标题说明要点，米白底色配墨绿与橙黄点缀，整体简洁易读' },
    ],
  },
  {
    id: 'comic',
    label: '漫图',
    summary: '把故事拆成多格漫画分镜，带旁白、对话气泡与角色设定。',
    fit: '四格漫画、小说漫画推文、连续剧情的科普。',
    steps: [
      '粘贴故事梗概或原文（不超过 8000 字），并设置页数（2–12 页）。',
      '点击「AI 提取角色」核对人物和关系，或从角色库添加，每篇最多 3 位。',
      '点击「AI 规划分镜」自动安排出场；逐页点击角色名调整，也可以选择全员或空镜。',
      '同样建议先出第 1 页样张，确认后再生成全套。',
    ],
    examples: [
      { label: '四格寓言', topic: '雪夜里，小狐狸发现天上的月亮不见了，提着一盏小灯笼出门寻找。第一格它抬头望着空荡荡的夜空发愁；第二格它先后问树上的猫头鹰和雪地里的兔子，大家都摇头；第三格它走过一盏昏黄的路灯，低头看见湖面；第四格湖水里静静浮着一轮圆月，小狐狸恍然大悟地笑了。温暖绘本风，暗蓝夜色配暖黄灯光，每格一句简短旁白' },
      { label: '干货解说', topic: '用四格漫画解释为什么手机到中午就掉电：第一格主角盯着只剩三成电量的手机发愁；第二格一群后台应用像小偷一样偷偷搬走电池里的电；第三格屏幕常亮、信号弱时手机不停搜索基站，电量快速往下掉；第四格主角关闭后台刷新、调低亮度、打开省电模式，电量曲线变得平缓。扁平科普漫画风，每格配一句通俗旁白' },
    ],
  },
  {
    id: 'book', label: '绘本', summary: '把故事排成单页与跨页插画，文字独立排版。',
    fit: '睡前故事、科普绘本、原创角色连载。',
    steps: [
      '填写书名和故事，提取角色，勾选本篇可以使用的场景。',
      '规划 2–12 幅画面，逐幅调整出场人物、场景和朗读文字，勾选跨页可将一幅横图排成两页。',
      '生成后在画面预览中检查一致性，确认图文排版后导出 PDF。',
    ],
    examples: [
      { label: '雨天邮局', topic: '下雨了，蜗牛邮差小慢背着邮包，沿着湿漉漉的石板路慢慢送信。屋檐下的小雀看它没有伞，啄下一片大叶子帮它撑在头顶。他们一起走过满是水洼的广场，雨点在水面溅起一圈圈涟漪，终于把信送到树洞邮局。收信的松鼠拆开信封，里面只有一句话：谢谢你们一路照顾彼此。' },
      { label: '月亮灯', topic: '一只怕黑的小狐狸在溪边捡到一枚会发光的月亮碎片，它把碎片挂在树枝上，照亮了回家的路。萤火虫绕着碎片飞舞，迷路的小刺猬和小鹿也循着光跟了上来。大家坐在山坡上，看着碎片慢慢升回夜空，重新拼成一轮圆圆的月亮。温暖水彩绘本风，柔和夜色与暖光对比，适合睡前朗读。' },
    ],
  },
]

export const STUDIO_STATUS_LABELS = {
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  partial: '部分完成',
  failed: '失败',
  canceled: '已取消',
  interrupted: '已中断',
  pending: '待生成',
}

export function studioStatusLabel(status) {
  return STUDIO_STATUS_LABELS[status] ?? String(status ?? '')
}

export function jobModeLabel(mode) {
  if (mode === 'series') return '系列'
  if (mode === 'comic') return '漫图'
  if (mode === 'edit') return '改图'
  return '图片'
}

const LOCAL_GROUP_LABEL = '我的画风'

export function catalogListFor(catalog, kind) {
  if (!catalog) return []
  if (kind === 'style') {
    const local = (catalog.localStyles ?? []).map(item => ({ ...item, group: 'local', local: true }))
    return [...(catalog.styles ?? []), ...local]
  }
  if (kind === 'layout') return catalog.layouts ?? []
  if (kind === 'color') return catalog.colors ?? []
  if (kind === 'tone') return catalog.tones ?? []
  return []
}

export function groupOptions(list) {
  const seen = new Map()
  for (const item of list ?? []) {
    const id = String(item?.group ?? item?.id?.slice(0, 2) ?? '').trim()
    if (!id || seen.has(id)) continue
    seen.set(id, id === 'local' ? LOCAL_GROUP_LABEL : id)
  }
  return [{ id: 'all', label: '全部' }, ...[...seen.entries()].map(([id, label]) => ({ id, label }))]
}

export function filterCatalogItems(list, { group = 'all', search = '' } = {}) {
  const q = String(search ?? '').trim().toLowerCase()
  return (list ?? []).filter(item => {
    if (group && group !== 'all' && String(item?.group ?? item?.id?.slice(0, 2) ?? '') !== group) return false
    if (!q) return true
    const hay = `${item?.id ?? ''} ${item?.name ?? ''} ${item?.nameEn ?? ''} ${item?.author ?? ''}`.toLowerCase()
    return hay.includes(q)
  })
}

export function findCatalogEntry(catalog, kind, id) {
  if (!id) return null
  if (kind === 'layout' && (id === 'none' || id === 'auto')) {
    return { id, name: id === 'auto' ? '自动图型' : '不指定图型' }
  }
  return catalogListFor(catalog, kind).find(item => item.id === id) ?? null
}

export function selectionName(catalog, kind, id) {
  if (!id) return '未选择'
  const entry = findCatalogEntry(catalog, kind, id)
  return entry ? `${entry.id} · ${entry.name ?? entry.id}` : id
}

export function studioImageUrl(jobId, itemId, version = '') {
  const params = new URLSearchParams({ job: String(jobId ?? ''), item: String(itemId ?? '') })
  if (version) params.set('v', String(version))
  return `studio/image?${params.toString()}`
}

export function studioVersionUrl(jobId, itemId, versionId) {
  const params = new URLSearchParams({ job: String(jobId ?? ''), item: String(itemId ?? ''), version: String(versionId ?? '') })
  return `studio/image?${params.toString()}`
}

export function progressLabel(job) {
  if (!job) return ''
  const items = Array.isArray(job.items) ? job.items : []
  if (!items.length) return ''
  const ok = items.filter(it => it.status === 'succeeded').length
  if (job.status === 'running' || job.status === 'queued') {
    const running = items.find(it => it.status === 'running')
    const index = running ? Number.isInteger(running.index) ? running.index + 1 : 1 : Math.min(ok + 1, items.length)
    return `第 ${Math.min(Math.max(index, 1), items.length)}/${items.length} 张生成中`
  }
  return `已完成 ${ok}/${items.length}`
}

export function pickStageItem(job, selectedItemId = '') {
  if (!job) return null
  const items = Array.isArray(job.items) ? job.items : []
  if (!items.length) return null
  if (selectedItemId) {
    const found = items.find(it => it.id === selectedItemId)
    if (found) return found
  }
  return items.find(it => it.status === 'running')
    ?? items.find(it => it.status === 'succeeded')
    ?? items[0]
}

export function mergeCatalogSearch(catalog, kind, group, search) {
  return filterCatalogItems(catalogListFor(catalog, kind), { group, search })
}

export const SERIES_LAYOUT_MODE_OPTIONS = [
  { id: 'ai', label: 'AI 推荐图型' },
  { id: 'fixed', label: '固定图型' },
  { id: 'none', label: '无图型' },
]

export const RECIPE_IMPORT_KEYS = [
  'provider', 'model', 'resolution', 'ratio', 'mode', 'style', 'style2', 'fusion',
  'layout', 'layoutVariant', 'color', 'tone', 'whitespace', 'language', 'extra', 'mood',
]

const RECOMMEND_LABELS = { style: '画风', style2: '第二画风', layout: '图型', color: '主题色', tone: '影调' }

export function pickRecipeImportFields(source) {
  const src = source && typeof source === 'object' ? source : {}
  const out = {}
  for (const key of RECIPE_IMPORT_KEYS) {
    if (key === 'fusion') {
      if (typeof src.fusion === 'boolean') out.fusion = src.fusion
      continue
    }
    if (key === 'layoutVariant') {
      const n = Number(src.layoutVariant)
      if (Number.isInteger(n) && n >= 1 && n <= 7) out.layoutVariant = n
      continue
    }
    if (typeof src[key] === 'string') out[key] = src[key]
  }
  return out
}

export function createModePrompts(defaults = {}) {
  return Object.fromEntries(['single', 'series', 'comic', 'book'].map(mode => [mode, {
    extra: defaults.extra || '', mood: defaults.mood || '', promptLibraryText: '', promptLibraryMode: '',
  }]))
}

export function patchModePrompts(prompts, mode, patch) {
  if (!prompts) return prompts
  const fields = Object.fromEntries(['extra', 'mood', 'promptLibraryText', 'promptLibraryMode']
    .filter(key => patch[key] !== undefined).map(key => [key, patch[key]]))
  return { ...prompts, [mode]: { ...prompts[mode], ...fields } }
}

export function parseImportedRecipe(doc, max = 12) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new Error('配方文件格式不正确：需要 JSON 对象')
  }
  const src = doc.recipe && typeof doc.recipe === 'object' && !Array.isArray(doc.recipe) ? doc.recipe : doc
  const fields = pickRecipeImportFields(src)
  const prompt = typeof src.promptLibraryText === 'string' ? src.promptLibraryText.trim() : ''
  if (prompt.length > 16000) throw new Error('提示词超过 16000 字，请精简后再导入。')
  fields.promptLibraryText = prompt
  fields.promptLibraryMode = prompt ? (src.promptLibraryMode === 'raw' ? 'raw' : 'merge') : ''
  const items = Array.isArray(doc.items) ? doc.items : (Array.isArray(src.items) ? src.items : [])
  const comic = doc.mode === 'comic' || (Boolean(src.comic) && !['single', 'series', 'edit'].includes(doc.mode))
  const cards = items.slice(0, max).map(item => comic ? createComicPage(item) : createDraftCard(item))
  const refs = Array.isArray(src.comic?.characterRefs) ? src.comic.characterRefs : []
  const characters = refs.filter(c => c?.name && c.description).slice(0, COMIC_CHARACTER_LIMIT)
    .map((c, i) => createComicCharacter({ ...c, assetId: '', refDataUrl: '', references: [] }, c.id || c.key || `import-${i}`))
  const outlineRaw = typeof doc.seriesOutline === 'string' ? doc.seriesOutline : (typeof src.seriesOutline === 'string' ? src.seriesOutline : '')
  return {
    fields,
    cards,
    ...(comic ? { characters } : {}),
    outline: outlineRaw.trim().slice(0, 420),
    topic: typeof doc.topic === 'string' ? doc.topic : '',
    title: typeof doc.title === 'string' ? doc.title : '',
    truncated: items.length > max,
    total: items.length,
  }
}

export function clampSeriesCount(value, max = 12) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 1
  return Math.min(Math.max(Math.trunc(n), 1), Math.max(1, Number(max) || 1))
}

export function createDraftCard(raw = {}, key = '') {
  const src = raw && typeof raw === 'object' ? raw : {}
  const card = {
    key: String(key || ''),
    title: String(src.title ?? '').trim().slice(0, 60),
    theme: String(src.theme ?? '').trim().slice(0, 300),
    text: String(src.text ?? '').trim().slice(0, 600),
    promptLibraryText: String(src.promptLibraryText ?? '').trim(),
    promptLibraryMode: src.promptLibraryMode === 'raw' ? 'raw' : (src.promptLibraryText ? 'merge' : ''),
    layout: typeof src.layout === 'string' ? src.layout.trim() : '',
  }
  if (src.layoutVariant !== undefined && src.layoutVariant !== null && src.layoutVariant !== '') {
    const n = Number(src.layoutVariant)
    if (Number.isInteger(n) && n >= 1 && n <= 7) card.layoutVariant = n
  }
  return card
}

export function draftCardPayload(card) {
  const out = {
    title: String(card?.title ?? '').trim(),
    theme: String(card?.theme ?? '').trim(),
    text: String(card?.text ?? '').trim(),
    ...(card?.promptLibraryText ? { promptLibraryText: String(card.promptLibraryText).trim(), promptLibraryMode: card.promptLibraryMode === 'raw' ? 'raw' : 'merge' } : {}),
    layout: typeof card?.layout === 'string' ? card.layout.trim() : '',
  }
  if (card?.layoutVariant !== undefined && card?.layoutVariant !== null && card?.layoutVariant !== '') {
    const n = Number(card.layoutVariant)
    if (Number.isInteger(n) && n >= 1 && n <= 7) out.layoutVariant = n
  }
  return out
}

export function validateDraftCards(cards, max = 12) {
  const list = Array.isArray(cards) ? cards : []
  if (!list.length) return '还没有分镜草稿，请先 AI 规划、导入 CSV 或添加一张'
  if (list.length > max) return `系列图最多 ${max} 张`
  for (let i = 0; i < list.length; i += 1) {
    const card = list[i]
    if (!String(card?.theme ?? '').trim() && !String(card?.title ?? '').trim()) return `第 ${i + 1} 张缺少主题`
  }
  return ''
}

export function moveDraftCard(cards, key, dir) {
  const list = Array.isArray(cards) ? [...cards] : []
  const index = list.findIndex(card => card.key === key)
  const target = index + dir
  if (index < 0 || target < 0 || target >= list.length) return list
  const [item] = list.splice(index, 1)
  list.splice(target, 0, item)
  return list
}

export function recommendedText(rec) {
  if (!rec || typeof rec !== 'object') return ''
  return Object.entries(rec)
    .filter(([, value]) => typeof value === 'string' && value)
    .map(([key, value]) => `${RECOMMEND_LABELS[key] || key} ${value}`)
    .join('，')
}

export function zipFilename(jobId) {
  const id = String(jobId ?? '')
  return `studio-${id.slice(0, 8) || 'job'}.zip`
}

export function describePack(pack) {
  if (!pack) return { ready: false, text: '资源包状态暂不可用' }
  if (!pack.ready) return { ready: false, text: '资源包尚未就绪' }
  const sourceLabel = pack.source === 'local' ? '本地目录' : pack.source === 'cache' ? '本机缓存' : pack.source === 'builtin' ? '内置资源' : '在线'
  const counts = pack.counts ?? {}
  return {
    ready: true,
    text: `${sourceLabel}${pack.version ? ` · ${pack.version}` : ''} · 画风 ${counts.styles ?? 0} / 图型 ${counts.layouts ?? 0} / 主题色 ${counts.colors ?? 0} / 影调 ${counts.tones ?? 0}`,
  }
}

/** 校验 studio/state 返回的数据结构：正常返回空字符串，否则返回可读原因。 */
export function studioStateError(state) {
  if (!state || typeof state !== 'object') return '画室状态数据异常'
  if (!state.pack || typeof state.pack !== 'object') return '画室状态缺少资源包信息'
  return ''
}

/** 画室整页加载阶段：loading（首次读取中）/ error（读取失败或数据异常）/ ready（已有可渲染状态）。 */
export function studioScreenState(state, loadError) {
  if (!state) return loadError ? 'error' : 'loading'
  return studioStateError(state) ? 'error' : 'ready'
}

/** 当前提供方可选的模型列表（自定义 OpenAI 兼容没有固定列表，返回空数组，UI 改用文本输入）。 */
export function providerModelList(models, provider) {
  const list = Array.isArray(models) ? models : []
  return list.filter(m => m && m.provider === provider)
}

/** 切换提供方时的默认模型：优先取该提供方固定列表的第一个；列表为空（自由填写）时清空。 */
export function firstModelFor(models, provider) {
  return providerModelList(models, provider)[0]?.id || ''
}

// ---------------------------------------------------------------------------
// 漫图（P3）：分镜页草稿、角色设定、旁白/气泡开关与推荐图型
// ---------------------------------------------------------------------------

export const COMIC_LAYOUT_MODE_OPTIONS = [
  { id: 'ai', label: 'AI 推荐图型' },
  { id: 'fixed', label: '固定图型' },
]

export const COMIC_LAYOUT_RECOMMENDATIONS = ['SB-002', 'SB-001', 'SB-003', 'SB-006', 'SB-007']

export const COMIC_TOGGLE_OPTIONS = [
  { id: 'on', label: '开' },
  { id: 'off', label: '关' },
]

export const COMIC_CHARACTER_LIMIT = 3

export function clampComicCount(value, max = 12) {
  const upper = Math.max(2, Number(max) || 12)
  const n = Number(value)
  if (!Number.isFinite(n)) return Math.min(6, upper)
  return Math.min(Math.max(Math.trunc(n), 2), upper)
}

export function createComicPage(raw = {}, key = '') {
  const src = raw && typeof raw === 'object' ? raw : {}
  const page = {
    key: String(key || ''),
    title: String(src.title ?? '').trim().slice(0, 60),
    theme: String(src.theme ?? '').trim().slice(0, 300),
    text: String(src.text ?? '').trim().slice(0, typeof src.spread === 'boolean' ? 1600 : 400),
    promptLibraryText: String(src.promptLibraryText ?? '').trim(),
    promptLibraryMode: src.promptLibraryMode === 'raw' ? 'raw' : (src.promptLibraryText ? 'merge' : ''),
    layout: typeof src.layout === 'string' ? src.layout.trim() : '',
  }
  if (typeof src.sceneId === 'string' && src.sceneId) page.sceneId = src.sceneId.slice(0, 80)
  if (typeof src.spread === 'boolean') page.spread = src.spread
  if (Array.isArray(src.characterIds)) page.characterIds = src.characterIds.filter(value => typeof value === 'string').slice(0, 3)
  if (typeof src.narration === 'boolean') page.narration = src.narration
  if (typeof src.bubble === 'boolean') page.bubble = src.bubble
  if (src.layoutVariant !== undefined && src.layoutVariant !== null && src.layoutVariant !== '') {
    const n = Number(src.layoutVariant)
    if (Number.isInteger(n) && n >= 1 && n <= 7) page.layoutVariant = n
  }
  return page
}

export function comicPagePayload(page) {
  const out = {
    title: String(page?.title ?? '').trim(),
    theme: String(page?.theme ?? '').trim(),
    text: String(page?.text ?? '').trim(),
    ...(page?.promptLibraryText ? { promptLibraryText: String(page.promptLibraryText).trim(), promptLibraryMode: page.promptLibraryMode === 'raw' ? 'raw' : 'merge' } : {}),
    layout: typeof page?.layout === 'string' ? page.layout.trim() : '',
    ...(Array.isArray(page?.characterIds) ? { characterIds: page.characterIds.filter(value => typeof value === 'string').slice(0, 3) } : {}),
  }
  if (page?.sceneId) out.sceneId = page.sceneId
  if (typeof page?.spread === 'boolean') out.spread = page.spread
  if (typeof page?.narration === 'boolean') out.narration = page.narration
  if (typeof page?.bubble === 'boolean') out.bubble = page.bubble
  if (page?.layoutVariant !== undefined && page?.layoutVariant !== null && page?.layoutVariant !== '') {
    const n = Number(page.layoutVariant)
    if (Number.isInteger(n) && n >= 1 && n <= 7) out.layoutVariant = n
  }
  return out
}

export function validateComicPages(pages, max = 12) {
  const list = Array.isArray(pages) ? pages : []
  if (!list.length) return '还没有分镜页，请先 AI 规划或添加一页'
  if (list.length < 2) return '漫图至少需要 2 页'
  if (list.length > max) return `漫图最多 ${max} 页`
  for (let i = 0; i < list.length; i += 1) {
    const page = list[i]
    if (!String(page?.theme ?? '').trim() && !String(page?.title ?? '').trim()) return `第 ${i + 1} 页缺少画面`
  }
  return ''
}

export function createComicCharacter(raw = {}, key = '') {
  const src = raw && typeof raw === 'object' ? raw : {}
  return {
    key: String(src.characterId || key || src.key || src.id || ''),
    id: String(src.libraryId || src.id || ''),
    useReferences: src.useReferences !== false,
    personality: String(src.personality ?? '').trim().slice(0, 300),
    name: String(src.name ?? '').trim().slice(0, 60),
    identity: String(src.identity ?? '').trim().slice(0, 120),
    description: String(src.description ?? '').trim().slice(0, 400),
    outfit: String(src.outfit ?? '').trim().slice(0, 300),
    palette: String(src.palette ?? '').trim().slice(0, 120),
    notes: String(src.notes ?? '').trim().slice(0, 300),
    role: ['protagonist', 'supporting', 'background'].includes(src.role) ? src.role : 'supporting',
    tags: Array.isArray(src.tags) ? [...new Set(src.tags.map(tag => String(tag ?? '').trim()).filter(Boolean))].slice(0, 12) : [],
    category: String(src.category ?? '未分类').trim() || '未分类',
    locks: { appearance: src.locks?.appearance !== false, outfit: src.locks?.outfit !== false, palette: src.locks?.palette !== false, personality: src.locks?.personality === true },
    relations: Array.isArray(src.relations) ? src.relations : [],
    references: Array.isArray(src.references) ? src.references : [],
    versions: Array.isArray(src.versions) ? src.versions : [],
    refDataUrl: typeof src.refDataUrl === 'string' ? src.refDataUrl : '',
  }
}

export function validateComicCharacters(list) {
  const items = Array.isArray(list) ? list : []
  const filled = items.filter(item => String(item?.name ?? '').trim() || String(item?.description ?? '').trim())
  if (filled.length > COMIC_CHARACTER_LIMIT) return `角色设定最多 ${COMIC_CHARACTER_LIMIT} 个`
  for (let i = 0; i < filled.length; i += 1) {
    const item = filled[i]
    const name = String(item?.name ?? '').trim()
    const description = String(item?.description ?? '').trim()
    if (!name) return `第 ${i + 1} 个角色缺少名称`
    if (!description) return `角色「${name}」缺少描述`
  }
  return ''
}

export function comicCharacterPayloads(list) {
  return (Array.isArray(list) ? list : [])
    .map(item => ({
      name: String(item?.name ?? '').trim(),
      description: String(item?.description ?? '').trim(),
      ...Object.fromEntries(['identity', 'outfit', 'palette', 'personality', 'notes', 'role']
        .filter(key => typeof item?.[key] === 'string').map(key => [key, item[key].trim()])),
      ...(item?.id || item?.key ? { characterId: item.id || item.key } : {}),
      ...(item?.id ? { libraryId: item.id } : {}),
      ...(item?.locks ? { locks: item.locks } : {}),
      ...(Array.isArray(item?.relations) ? { relations: item.relations.filter(r => r?.targetId && r.label).map(({ targetId, label }) => ({ targetId, label })) } : {}),
      ...(item?.useReferences !== undefined || item?.id || item?.key ? { useReferences: item.useReferences !== false } : {}),
      ...(item?.useReferences !== false && typeof item?.assetId === 'string' && item.assetId ? { assetId: item.assetId } : {}),
      ...(item?.useReferences !== false && typeof item?.refDataUrl === 'string' && item.refDataUrl ? { refDataUrl: item.refDataUrl } : {}),
    }))
    .filter(item => item.name && item.description)
}

// ---------------------------------------------------------------------------
// P4：SC-021 构图变体、回写封面/插图/图库、改图、拼长图与分享配方
// ---------------------------------------------------------------------------

export const LAYOUT_VARIANTS = [
  { id: 1, label: '类型 01 · 跨界续绘' },
  { id: 2, label: '类型 02 · 撕纸第二世界' },
  { id: 3, label: '类型 03 · 越界破框' },
  { id: 4, label: '类型 04 · 微缩浮岛' },
  { id: 5, label: '类型 05 · 记忆图谱' },
  { id: 6, label: '类型 06 · 悬浮落地' },
  { id: 7, label: '类型 07 · 正负形咬合' },
]

export function normalizeLayoutVariant(value, fallback = 1) {
  const n = Number(value)
  if (Number.isInteger(n) && n >= 1 && n <= 7) return n
  const f = Number(fallback)
  return Number.isInteger(f) && f >= 1 && f <= 7 ? f : 1
}

export function layoutVariantOptions() {
  return LAYOUT_VARIANTS.map(item => ({ ...item }))
}

export function layoutVariantLabel(value) {
  const n = normalizeLayoutVariant(value)
  return (LAYOUT_VARIANTS.find(item => item.id === n) ?? LAYOUT_VARIANTS[0]).label
}

export function applyPayload(input = {}) {
  const src = input && typeof input === 'object' ? input : {}
  const jobId = String(src.jobId ?? src.id ?? '').trim()
  if (!jobId) throw new Error('缺少画室任务编号')
  const itemId = String(src.itemId ?? '').trim()
  if (!itemId) throw new Error('请选择要回写的图片')
  const target = String(src.target ?? '').trim().toLowerCase()
  if (!['cover', 'inline', 'library'].includes(target)) throw new Error('回写目标只能是 cover、inline 或 library')
  const articleId = String(src.articleId ?? '').trim()
  if ((target === 'cover' || target === 'inline') && !articleId) {
    throw new Error(target === 'cover' ? '请先选择要设为封面的稿件' : '请先选择要插入插图的稿件')
  }
  const out = { id: jobId, itemId, target }
  if (articleId) out.articleId = articleId
  if (target === 'inline') {
    const blockId = String(src.blockId ?? '').trim()
    if (!blockId) throw new Error('请选择要插入的段落')
    out.blockId = blockId
  }
  if (target === 'cover' && src.crop && typeof src.crop === 'object') {
    const crop = {}
    const ox = Number(src.crop.offsetX ?? src.crop.x)
    const oy = Number(src.crop.offsetY ?? src.crop.y)
    if (Number.isFinite(ox)) crop.offsetX = Math.min(Math.max(ox, 0), 1)
    if (Number.isFinite(oy)) crop.offsetY = Math.min(Math.max(oy, 0), 1)
    if (Object.keys(crop).length) out.crop = crop
  }
  return out
}

export function editPayload(input = {}) {
  const src = input && typeof input === 'object' ? input : {}
  const jobId = String(src.jobId ?? src.id ?? '').trim()
  if (!jobId) throw new Error('缺少画室任务编号')
  const itemId = String(src.itemId ?? '').trim()
  if (!itemId) throw new Error('请选择要改的图片')
  const instruction = String(src.instruction ?? '').trim()
  if (!instruction) throw new Error('请先写一句改法')
  if (instruction.length > 1000) throw new Error('改法不能超过 1000 字')
  const mode = src.mode === undefined || src.mode === null || src.mode === '' ? 'rewrite' : String(src.mode).trim().toLowerCase()
  if (!['rewrite', 'inpaint'].includes(mode)) throw new Error('改图方式无效')
  const out = { id: jobId, itemId, instruction, mode }
  if (mode === 'inpaint') {
    const mask = typeof src.mask === 'string' ? src.mask.trim() : ''
    if (!/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.test(mask)) throw new Error('请先涂出要修改的区域')
    out.mask = mask
  }
  return out
}

export function stitchFilename(jobId) {
  const id = String(jobId ?? '')
  return `studio-${id.slice(0, 8) || 'job'}-long.png`
}

const SHARE_STRIP_KEYS = new Set([
  'apikey', 'api_key', 'key', 'token', 'secret', 'password', 'authorization', 'baseurl', 'base_url',
  'path', 'root', 'dir', 'directory', 'file', 'filename', 'refdataurl', 'mask',
])
const LOCAL_ABS_PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\|\/(?:home|Users|tmp|var|etc|opt|root|mnt|private)\/)/

function stripShareValue(value) {
  if (Array.isArray(value)) return value.map(stripShareValue)
  if (typeof value === 'string') {
    if (/^data:/i.test(value)) return ''
    if (LOCAL_ABS_PATH_RE.test(value)) return ''
    return value
  }
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    const lower = key.toLowerCase()
    if (SHARE_STRIP_KEYS.has(lower) || /(?:apikey|api_key|token|secret|password|refdataurl)/.test(lower)) continue
    out[key] = stripShareValue(item)
  }
  return out
}

export function shareRecipeText(exported) {
  const clean = stripShareValue(exported && typeof exported === 'object' ? exported : {})
  return JSON.stringify(clean, null, 2)
}

/** 把资源包 attribution（字符串 / 数组 / {name,url} / 作者映射）转为可安全渲染的短文本。 */
export function attributionText(value) {
  if (!value) return ''
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) return value.map(attributionText).filter(Boolean).join('、')
  if (typeof value === 'object') {
    for (const key of ['name', 'title', 'text', 'label']) {
      if (typeof value[key] === 'string' && value[key].trim()) return value[key].trim()
    }
    const names = Object.keys(value).filter(key => !key.startsWith('_') && !key.startsWith('$'))
    if (names.length) return `handraw-style（${names.length} 位作者）`
  }
  return ''
}

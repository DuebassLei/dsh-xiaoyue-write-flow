// /dsh-xiaoyue-write-flow/newspic/* 独立贴图工作台接口。host.js 在 route() 里分流到这里。
// 项目推送复用 wechat/newspic/start（manifest 带 projectId），这里管项目 CRUD、AI 生成与 job 进度。
import { json } from './http-utils.js'
import { newspicJobMap, DRAFT_JOB_TTL_MS } from './job-stores.js'
import {
  listNewspicProjects, readNewspicComposerDraft, saveNewspicProject, writeNewspicComposerDraft,
  deleteNewspicProject, newspicProjectSummary, newspicProjectView,
} from './newspic-store.js'
import { newspicGenerateJobView, runNewspicGenerateJob, runNewspicOutline } from './newspic-generate.js'
import { XHS_STYLE_KITS } from './xhs-style-kits.js'
import { isPersonalXhsTemplateId } from './xhs-template-shared.js'
import { DERIVE_LIMITS, sanitizeReferenceImages } from './derive-shared.js'
import { readSettings } from './settings.js'

const MAX_PROJECT_JSON = 8 * 1024 * 1024

export function isNewspicPath(path) {
  return path.startsWith('newspic/')
}

/** 项目推送 job 的进度快照（内存 job，结束态超过 TTL 即不再回显，与 article 模式一致） */
function projectJobView(map, projectId) {
  const job = map.get(`project:${projectId}`)
  if (!job || job.kind === 'generate') return null
  const expired = job.status !== 'running' && Date.now() - (job.finishedAt ?? job.updatedAt ?? 0) > DRAFT_JOB_TTL_MS
  return expired ? null : { ...job }
}

export async function routeNewspic(deps, req, res, path, url, { readJson }) {
  const { store } = deps

  if (req.method === 'GET' && path === 'newspic/projects') {
    const projects = await listNewspicProjects(store)
    const settings = await readSettings(store.root)
    const currentAppId = settings.mp?.appId ?? ''
    const map = newspicJobMap(store)
    const generateJobs = Object.fromEntries(projects
      .map(project => [project.id, newspicGenerateJobView(map, project.id)])
      .filter(([, job]) => job))
    return json(res, 200, {
      ok: true,
      projects: projects.map(project => newspicProjectSummary(project, { currentAppId })),
      detail: Object.fromEntries(projects.map(project => [project.id, newspicProjectView(project)])),
      jobs: {
        ...Object.fromEntries(projects.map(project => [project.id, projectJobView(map, project.id)]).filter(([, job]) => job)),
        ...generateJobs,
      },
      composerDraft: await readNewspicComposerDraft(store),
    })
  }

  if (req.method !== 'POST') return json(res, 405, { error: '不支持的请求方法' })
  const body = await readJson(req, MAX_PROJECT_JSON)

  // 公共入参校验：想法/套件/页数/参考图（outline 与 generate 共用）
  function validateGenerateInput(payload) {
    const idea = String(payload?.idea ?? '').trim()
    if (!idea) return { error: '请先输入一句想法，再点击生成。' }
    if (idea.length > 6000) return { error: '想法内容过长（上限 6000 字）。' }
    const rawKitId = String(payload?.kitId ?? 'auto').trim()
    if (rawKitId !== 'auto' && !XHS_STYLE_KITS.some(kit => kit.id === rawKitId)) {
      return { error: `不支持的视觉风格：${rawKitId}` }
    }
    const count = [6, 8].includes(payload?.pageCount) ? payload.pageCount : 'auto'
    const refs = Array.isArray(payload?.referenceImages) ? payload.referenceImages : []
    if (refs.length > DERIVE_LIMITS.xhs.referenceImages) {
      return { error: `参考图最多 ${DERIVE_LIMITS.xhs.referenceImages} 张。` }
    }
    const templateId = typeof payload?.templateId === 'string' ? payload.templateId.trim() : ''
    if (templateId && !isPersonalXhsTemplateId(templateId)) {
      return { error: '无效的个人模板 ID。' }
    }
    return {
      idea, kitId: rawKitId, pageCount: count,
      designPromptExtra: typeof payload?.designPrompt === 'string' ? payload.designPrompt : '',
      referenceImages: refs, templateId, useBrand: payload?.useBrand !== false,
    }
  }

  switch (path) {
    case 'newspic/outline': {
      // 先看大纲：只跑 Stage1 蓝图，同步返回每页摘要，不创建项目不产出页面
      const input = validateGenerateInput(body)
      if (input.error) return json(res, 400, { error: input.error })
      try {
        const outline = await runNewspicOutline(deps.ctx, store, input)
        return json(res, 200, { ok: true, outline })
      } catch (err) {
        return json(res, err.status || 502, { error: err.message || '大纲生成失败' })
      }
    }
    case 'newspic/generate': {
      // AI 生成：先创建/复用项目壳，再异步跑蓝图（创作台「一句想法 → 生成」主入口）
      const input = validateGenerateInput(body)
      if (input.error) return json(res, 400, { error: input.error })
      const project = body?.project && typeof body.project === 'object' ? body.project : null
      // 「先看大纲」确认后的直通生成：携带确认过的大纲，跳过 Stage1
      const outline = body?.outline && typeof body.outline === 'object' && body.outline.confirmed === true ? body.outline : null
      let target = project
      if (!target?.id) {
        const now = new Date().toISOString()
        target = {
          id: `np${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
          title: String(outline?.title ?? input.idea).slice(0, 64) || '未命名贴图',
          createdAt: now,
          updatedAt: now,
          pages: [],
        }
      }
      const saved = await saveNewspicProject(store, target)
      const projectId = saved.project.id
      const map = newspicJobMap(store)
      const running = map.get(`project:${projectId}`)
      if (running?.status === 'running') {
        return json(res, 409, { error: '这个项目正在生成中，请稍候。' })
      }
      // 异步执行：路由立即返回 projectId，前端轮询 newspic/projects 的 jobs
      void runNewspicGenerateJob(deps.ctx, store, {
        projectId,
        ...input,
        outline,
        ownerId: deps.ownerId ?? '',
        hostLabel: deps.hostLabel ?? 'dsh',
      }).catch(() => {})
      return json(res, 200, { ok: true, projectId })
    }
    case 'newspic/cancel': {
      const job = newspicJobMap(store).get(`project:${body.projectId}`)
      if (job?.kind === 'generate' && job.id === body.jobId && job.status === 'running') {
        job.controller.abort()
      }
      return json(res, 200, { ok: true })
    }
    case 'newspic/composer-draft': {
      // 创作台草稿：想法与素材随输入落盘，刷新或换设备回来还在
      const idea = String(body?.idea ?? '').slice(0, 6000)
      const refs = sanitizeReferenceImages(body?.referenceImages, { maxCount: DERIVE_LIMITS.xhs.referenceImages })
      const draft = {
        idea,
        referenceImages: refs,
        styleCardId: String(body?.styleCardId ?? 'auto').slice(0, 32),
        pageCount: [6, 8].includes(body?.pageCount) ? body.pageCount : 'auto',
        templateId: isPersonalXhsTemplateId(String(body?.templateId ?? '')) ? String(body.templateId) : '',
        useBrand: body?.useBrand !== false,
        updatedAt: new Date().toISOString(),
      }
      await writeNewspicComposerDraft(store, draft)
      return json(res, 200, { ok: true, draft })
    }
    case 'newspic/project/save': {
      if (!body?.project || typeof body.project !== 'object') {
        return json(res, 400, { error: '缺少贴图项目数据' })
      }
      const { project, overflow } = await saveNewspicProject(store, body.project)
      return json(res, 200, {
        ok: true,
        project: newspicProjectView(project),
        warning: overflow ? '贴图项目数量已达上限，已自动清理最久未更新的项目。' : null,
      })
    }
    case 'newspic/project/delete': {
      const projectId = String(body?.id ?? '').trim()
      if (!projectId) return json(res, 400, { error: '缺少项目 id' })
      await deleteNewspicProject(store, projectId)
      newspicJobMap(store).delete(`project:${projectId}`)
      return json(res, 200, { ok: true })
    }
    case 'newspic/project/dismiss': {
      const projectId = String(body?.id ?? '').trim()
      const jobId = typeof body?.jobId === 'string' ? body.jobId : ''
      const map = newspicJobMap(store)
      const existing = map.get(`project:${projectId}`)
      if (projectId && existing && existing.status !== 'running' && (!jobId || existing.id === jobId)) {
        map.delete(`project:${projectId}`)
      }
      return json(res, 200, { ok: true })
    }
    default:
      return json(res, 404, { error: '没有这个接口' })
  }
}

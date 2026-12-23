// /dsh-xiaoyue-write-flow 文章相关接口入口。host.js 在 route() 里分流到这里。
import { json } from './http-utils.js'
import { routeArticleLifecycle } from './article-lifecycle-routes.js'
import { routeArticleMedia } from './article-media-routes.js'
import { routeArticleContent } from './article-content-routes.js'

const LIFECYCLE_PATHS = new Set(['articles/reimport/preview', 'articles/reimport', 'articles/duplicate', 'articles/review-topic', 'articles/new', 'articles/redraft', 'images/retry', 'articles/view', 'schedule/set', 'schedule/clear', 'articles/publish', 'articles/correct-publish', 'articles/unpublish', 'articles/archive', 'articles/restore', 'articles/select', 'articles/delete', 'articles/delete-batch', 'assets/cleanup'])
const MEDIA_PATHS = new Set(['images/upload', 'svg-cards/draft', 'svg-cards/preview', 'svg-cards/insert', 'zhuque/report', 'zhuque/test', 'zhuque/detect'])
const CONTENT_PATHS = new Set(['chat', 'titles/regen', 'headings/subtitles', 'title/pick', 'summary/update', 'block/append', 'block/move', 'block/replace-all', 'block/update', 'block/full-edit/preview', 'block/full-edit', 'layout/previewed', 'layout/preferences', 'layout/follow-card', 'layout/end-mark', 'layout/image-frame', 'banner/style', 'banner/generate', 'block/fix', 'block/fix-all', 'job/stop', 'block/keep', 'block/restore-revision', 'block/revert', 'undo', 'notice/clear'])

const ARTICLE_PREFIXES = ['articles/', 'images/', 'svg-cards/', 'schedule/', 'assets/', 'titles/', 'headings/', 'title/', 'summary/', 'block/', 'layout/', 'banner/', 'job/', 'notice/', 'zhuque/']
const ARTICLE_EXACT = new Set(['chat', 'undo'])
export function isArticlePath(path) {
  return ARTICLE_PREFIXES.some(prefix => path.startsWith(prefix)) || ARTICLE_EXACT.has(path)
}

export async function routeArticle(deps, req, res, path, url, helpers) {
  if (MEDIA_PATHS.has(path)) return routeArticleMedia(deps, req, res, path, url, helpers)
  const { readBody } = helpers
  const body = await readBody()
  if (LIFECYCLE_PATHS.has(path)) return routeArticleLifecycle(deps, req, res, path, url, helpers, body)
  if (CONTENT_PATHS.has(path)) return routeArticleContent(deps, req, res, path, url, helpers, body)
  return json(res, 404, { error: '没有这个接口' })
}

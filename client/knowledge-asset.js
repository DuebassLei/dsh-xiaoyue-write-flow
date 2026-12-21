// 知识库图片上传与 Markdown 插入辅助。
import { apiUrl } from './runtime.js'

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const IMAGE_NAME_RE = /\.(png|jpe?g|gif|webp)$/i

export function isSupportedImage(file) {
  if (!file) return false
  const type = String(file.type ?? '').toLowerCase()
  return IMAGE_TYPES.has(type) || IMAGE_NAME_RE.test(String(file.name ?? ''))
}

export function clipboardImageFiles(event) {
  const files = []
  const items = event?.clipboardData?.items
  if (items) {
    for (const item of items) {
      if (item.kind !== 'file') continue
      const file = item.getAsFile()
      if (file && isSupportedImage(file)) files.push(file)
    }
  }
  if (!files.length) {
    const list = event?.clipboardData?.files
    if (list) {
      for (const file of list) {
        if (file && isSupportedImage(file)) files.push(file)
      }
    }
  }
  return files.filter((file, index) => files.indexOf(file) === index)
}

export async function uploadKnowledgeImage(file) {
  if (!file) throw new Error('没有选择图片')
  if (!isSupportedImage(file)) throw new Error('仅支持 PNG、JPG、GIF、WebP 图片')
  if (file.size > MAX_IMAGE_BYTES) throw new Error('图片不能超过 8MB')
  const res = await fetch(apiUrl('knowledge/asset'), {
    method: 'POST',
    headers: { 'content-type': file.type || 'application/octet-stream' },
    body: file,
  })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(body?.error || `图片上传失败（${res.status}）`)
  if (!body?.asset?.url) throw new Error('图片上传响应无效')
  return body.asset
}

export function imageMarkdown(asset, alt = '图片') {
  const label = String(alt ?? '').replace(/[[\]\r\n]/g, ' ').trim() || '图片'
  return `![${label}](${asset.url})`
}

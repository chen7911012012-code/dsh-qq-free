/**
 * QQ 开放平台「素材管理」：把 Markdown 里的图片先传到平台，拿到 `qqbot-media://` 引用。
 *
 * 为什么必须走这条路：自定义 Markdown 里的公网图片需要**平台自己下载转存**，
 * 实测（2026-12）除了官方文档里的示例 COS 地址，几乎所有图床都会返回
 * `40034141 图片转存失败` —— 消息里只剩文字，图看不到。把图先传成平台素材，
 * 再用 `qqbot-media://image/v1/<token>` 引用就不会有转存这一步，稳定能显示。
 *
 * 官方流程（三步）：
 *   1. POST /v2/media-images/prepare   申请预签名上传地址
 *   2. PUT  <presigned_url>            直传二进制（Content-Type 必须与声明一致）
 *   3. POST /v2/media-images/complete  登记，拿 url / image_id
 *
 * 限制：单张 ≤10MB、png/jpeg/gif/webp、单机器人 100 张、90 天滑动过期。
 *
 * 只依赖 node 内置模块。
 *
 * @module @local/dsh-qq-free/media-library
 */

import { createHash } from 'node:crypto'

const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

/** 根据 Content-Type 给出平台接受的扩展名。 */
export function extensionFor(contentType) {
  const type = String(contentType ?? '').toLowerCase().split(';')[0].trim()
  return EXTENSIONS[type] ?? ''
}

function contentTypeFromExtension(name) {
  const lower = String(name ?? '').toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.gif')) return 'image/gif'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  return ''
}

/**
 * 上传一张图到平台素材库。
 * @param {{apiBase: string, token: string, data: Buffer, fileName?: string, contentType?: string, timeoutMs?: number}} input
 * @returns {Promise<{imageId: string, url: string, ttl: number}>} 失败抛错（错误信息带平台原因）
 */
export async function uploadMarkdownImage(input) {
  const apiBase = String(input.apiBase || 'https://api.sgroup.qq.com').replace(/\/+$/, '')
  const token = String(input.token ?? '')
  if (token.length === 0) throw new Error('缺少 access_token')
  const data = input.data
  if (!Buffer.isBuffer(data) || data.length === 0) throw new Error('图片内容为空')
  if (data.length > 10 * 1024 * 1024) throw new Error('图片超过平台 10MB 上限')
  const contentType = String(input.contentType ?? '').toLowerCase().split(';')[0].trim()
    || contentTypeFromExtension(input.fileName)
  if (extensionFor(contentType).length === 0) throw new Error(`平台不支持的图片类型：${contentType || '未知'}`)
  const fileName = String(input.fileName ?? '').trim()
    || `checkin.${extensionFor(contentType)}`
  const timeoutMs = Math.max(5000, Number(input.timeoutMs) || 60_000)
  const md5 = createHash('md5').update(data).digest('hex')
  const sha1 = createHash('sha1').update(data).digest('hex')
  const headers = {
    authorization: `QQBot ${token}`,
    'content-type': 'application/json',
    'user-agent': 'dsh-qq-free/1.84',
  }

  const prepared = await fetch(`${apiBase}/v2/media-images/prepare`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ file_name: fileName, file_size: data.length, content_type: contentType, md5, sha1 }),
    signal: AbortSignal.timeout(Math.min(timeoutMs, 30_000)),
  })
  const preparedRaw = await prepared.text()
  let preparedBody = null
  try { preparedBody = JSON.parse(preparedRaw) } catch { preparedBody = null }
  if (!prepared.ok || preparedBody === null || typeof preparedBody.presigned_url !== 'string') {
    const reason = preparedBody?.message || preparedRaw.slice(0, 160) || prepared.statusText
    const code = preparedBody?.err_code ?? preparedBody?.code
    throw new Error(`申请上传失败：HTTP ${prepared.status} ${reason}${code !== undefined ? `（平台错误码 ${code}）` : ''}`)
  }

  const upload = await fetch(preparedBody.presigned_url, {
    method: 'PUT',
    headers: { 'content-type': contentType },
    body: data,
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!upload.ok) throw new Error(`直传图片失败：HTTP ${upload.status}`)
  // COS 会在 ETag 里回文件 MD5（去掉引号），complete 要用它做一致性校验
  const etag = String(upload.headers.get('etag') ?? '').replace(/"/g, '').trim()

  const completed = await fetch(`${apiBase}/v2/media-images/complete`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ upload_id: preparedBody.upload_id, md5: etag.length > 0 ? etag : md5 }),
    signal: AbortSignal.timeout(Math.min(timeoutMs, 30_000)),
  })
  const completedRaw = await completed.text()
  let completedBody = null
  try { completedBody = JSON.parse(completedRaw) } catch { completedBody = null }
  if (!completed.ok || completedBody === null || typeof completedBody.url !== 'string') {
    const reason = completedBody?.message || completedRaw.slice(0, 160) || completed.statusText
    const code = completedBody?.err_code ?? completedBody?.code
    throw new Error(`素材登记失败：HTTP ${completed.status} ${reason}${code !== undefined ? `（平台错误码 ${code}）` : ''}`)
  }
  return {
    imageId: String(completedBody.image_id ?? ''),
    url: completedBody.url,
    ttl: Number(completedBody.ttl) || 0,
  }
}

/** 列出素材库里还有效的图片（按上传时间倒序）。 */
export async function listMarkdownImages({ apiBase, token, timeoutMs = 20_000 }) {
  const base = String(apiBase || 'https://api.sgroup.qq.com').replace(/\/+$/, '')
  const response = await fetch(`${base}/v2/media-images`, {
    headers: { authorization: `QQBot ${token}`, 'user-agent': 'dsh-qq-free/1.84' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  const raw = await response.text()
  let body = null
  try { body = JSON.parse(raw) } catch { body = null }
  if (!response.ok || body === null) return []
  const images = Array.isArray(body.images) ? body.images : []
  return images.map((item) => ({
    imageId: String(item?.image_id ?? ''),
    url: String(item?.url ?? ''),
    fileName: String(item?.file_name ?? ''),
    createdAt: Number(item?.created_at) || 0,
    expiresAt: Number(item?.expires_at) || 0,
  }))
}

/** 删除一张素材，释放配额。 */
export async function deleteMarkdownImage({ apiBase, token, imageId, timeoutMs = 20_000 }) {
  const id = String(imageId ?? '').trim()
  if (id.length === 0) return false
  const base = String(apiBase || 'https://api.sgroup.qq.com').replace(/\/+$/, '')
  const response = await fetch(`${base}/v2/media-images/${encodeURIComponent(id)}/delete`, {
    method: 'DELETE',
    headers: { authorization: `QQBot ${token}`, 'user-agent': 'dsh-qq-free/1.84' },
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => null)
  return response !== null && response.ok
}

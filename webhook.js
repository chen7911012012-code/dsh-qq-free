/**
 * QQ 开放平台 Webhook（HTTPS 回调）接收：回调地址验证 + Ed25519 验签 + 事件转发。
 *
 * 签名规则（官方文档 sign.html / webhook.html）：
 * - seed = AppSecret 重复拼接到 >=32 字节后取前 32 字节，用 Ed25519 生成密钥；
 * - 回调地址验证（op=13）：返回 { plain_token, signature }，signature = hex(Ed25519Sign(event_ts + plain_token))；
 * - 事件推送：请求头 X-Signature-Ed25519 / X-Signature-Timestamp，
 *   验签内容 = timestamp + 原始 body 字符串。
 *
 * 只依赖 node 内置 crypto。
 *
 * @module @local/dsh-qq-free/webhook
 */

import { createPrivateKey, createPublicKey, sign as edSign, verify as edVerify } from 'node:crypto'

const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')

/** 由机器人 AppSecret 派生 Ed25519 密钥对（与官方 SDK 的 seed 规则一致）。 */
export function deriveEd25519Keys(secret) {
  const raw = String(secret ?? '')
  if (raw.length === 0) throw new Error('缺少 AppSecret')
  let seed = raw
  while (Buffer.byteLength(seed, 'utf8') < 32) seed += seed
  const seedBuffer = Buffer.from(seed, 'utf8').subarray(0, 32)
  const privateKey = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seedBuffer]),
    format: 'der',
    type: 'pkcs8',
  })
  return { privateKey, publicKey: createPublicKey(privateKey) }
}

/**
 * 创建 webhook 处理函数。
 * @returns {(rawBody: string, headers: Record<string, unknown>) => Promise<{status: number, body: object}>}
 */
export function createWebhookHandler({ getConfig, onEvent, onActivity, logger }) {
  return async function handleWebhook(rawBody, headers = {}) {
    const raw = String(rawBody ?? '')
    let payload = null
    try {
      payload = JSON.parse(raw)
    } catch {
      return { status: 400, body: { error: 'invalid json' } }
    }
    if (payload === null || typeof payload !== 'object') return { status: 400, body: { error: 'invalid payload' } }

    const config = getConfig() ?? {}
    let keys
    try {
      keys = deriveEd25519Keys(config.appSecret)
    } catch (error) {
      logger?.warn?.(`qq-free webhook: ${error instanceof Error ? error.message : String(error)}`)
      return { status: 500, body: { error: 'appSecret not configured' } }
    }

    // 回调地址验证（op=13）：平台会发 { op: 13, d: { plain_token, event_ts } }
    if (Number(payload.op) === 13) {
      const d = payload.d ?? {}
      const plainToken = String(d.plain_token ?? '')
      const eventTs = String(d.event_ts ?? '')
      if (plainToken.length === 0 || eventTs.length === 0) {
        return { status: 400, body: { error: 'missing plain_token/event_ts' } }
      }
      const signature = edSign(null, Buffer.from(`${eventTs}${plainToken}`), keys.privateKey).toString('hex')
      try { onActivity?.('validated') } catch { /* ignore */ }
      return { status: 200, body: { plain_token: plainToken, signature } }
    }

    // 普通事件：先验签，再用原始 body 字符串（不要重新序列化）
    const signatureHex = String(headers['x-signature-ed25519'] ?? '').trim()
    const timestamp = String(headers['x-signature-timestamp'] ?? '').trim()
    if (signatureHex.length === 0 || timestamp.length === 0) {
      return { status: 401, body: { error: 'missing signature' } }
    }
    let valid = false
    try {
      valid = edVerify(null, Buffer.from(`${timestamp}${raw}`), keys.publicKey, Buffer.from(signatureHex, 'hex'))
    } catch {
      valid = false
    }
    if (!valid) {
      logger?.warn?.('qq-free webhook: 签名校验失败，已拒绝该回调')
      return { status: 401, body: { error: 'invalid signature' } }
    }

    const type = String(payload.t ?? '')
    const data = payload.d ?? {}
    const eventId = String(payload.id ?? '')
    try { onActivity?.('event') } catch { /* ignore */ }
    if (type.length > 0) {
      Promise.resolve(onEvent?.({ type, data, eventId })).catch((error) => {
        logger?.warn?.(`qq-free webhook: 事件处理失败 ${error instanceof Error ? error.message : String(error)}`)
      })
    }
    // HTTP 回调模式必须回 op=12（HTTP Callback ACK）确认收到事件；带 d=0 兼容官方协议示例。
    // 以前回的是 {ok:true}，平台认为回调没确认，按钮点击会弹「请求第三方失败」。
    return { status: 200, body: { op: 12, d: 0 } }
  }
}

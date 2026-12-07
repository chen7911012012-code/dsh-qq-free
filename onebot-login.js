/**
 * OneBot（LLBot / LuckyLillia）WebUI 扫码登录客户端。
 *
 * LLBot 的 WebUI 只认 `x-webui-token: sha256(password)`，密码存在
 * `<llbot>/data/webui_token.txt`。这里用它拿到实例后端的登录接口：
 *   GET  /i/<instance>/api/login-qrcode[?refresh=1] → { pngBase64QrcodeData, expireTime }
 *   GET  /i/<instance>/api/login-state              → { phase, uin }
 *   GET  /i/<instance>/api/quick-login-list         → 本地已登录过的 QQ（可一键登录）
 *   POST /i/<instance>/api/quick-login              → 用保存的会话直接登录
 *
 * 只读 + 登录相关，不碰消息。
 *
 * @module @local/dsh-qq-free/onebot-login
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** LLBot 的默认安装位置（用户机器上就是这里）。 */
const DEFAULT_ROOTS = [
  'C:/Users/Administrator/OneBotAlt/LuckyLillia',
  'C:/Users/Administrator/OneBotAlt/LuckyLillia/bin/llbot',
]

function sha256(text) {
  return createHash('sha256').update(String(text)).digest('hex')
}

/** 找 LLBot 数据目录（含 webui_token.txt 的那层）。 */
export function findLlbotDataDir(extraRoots = []) {
  const roots = [...extraRoots, ...DEFAULT_ROOTS]
  for (const root of roots) {
    for (const candidate of [join(root, 'bin', 'llbot', 'data'), join(root, 'data'), root]) {
      if (existsSync(join(candidate, 'webui_token.txt'))) return candidate
    }
  }
  return ''
}

/** 读 WebUI 密码，并换算成接口需要的 token。 */
export function readWebuiToken(dataDir) {
  const file = join(dataDir, 'webui_token.txt')
  if (!existsSync(file)) return { password: '', token: '' }
  const password = readFileSync(file, 'utf8').trim()
  return { password, token: password.length > 0 ? sha256(password) : '' }
}

/** 读网关端口与默认实例名。 */
export function readManagerConfig(dataDir) {
  const file = join(dataDir, 'manager.json')
  try {
    const conf = JSON.parse(readFileSync(file, 'utf8'))
    return {
      host: String(conf?.gateway?.host ?? '127.0.0.1'),
      port: Number(conf?.gateway?.port) || 3080,
      instance: String(conf?.defaultInstance ?? 'default'),
    }
  } catch {
    return { host: '127.0.0.1', port: 3080, instance: 'default' }
  }
}

export function createOneBotLogin(options = {}) {
  const logger = options.logger ?? console
  const extraRoots = Array.isArray(options.extraRoots) ? options.extraRoots : []
  const timeoutMs = Number(options.timeoutMs) || 20_000

  function context() {
    const dataDir = findLlbotDataDir(extraRoots)
    if (dataDir.length === 0) throw new Error('找不到 LLBot 数据目录（webui_token.txt）')
    const { token } = readWebuiToken(dataDir)
    if (token.length === 0) throw new Error('LLBot WebUI 没有设置密码，无法调用登录接口')
    const conf = readManagerConfig(dataDir)
    const base = `http://${conf.host}:${conf.port}/i/${encodeURIComponent(conf.instance)}`
    return { base, token, ...conf, dataDir }
  }

  async function call(path, { method = 'GET', body } = {}) {
    const { base, token } = context()
    const url = base + path
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetch(url, {
        method,
        headers: {
          'x-webui-token': token,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      })
      const text = await response.text()
      let payload = null
      try { payload = JSON.parse(text) } catch { payload = { raw: text } }
      if (!response.ok || payload?.success === false) {
        const auth = response.headers.get('x-webui-auth') ?? ''
        const reason = payload?.message ?? `HTTP ${response.status}`
        const error = new Error(auth === 'locked' ? 'LLBot WebUI 已锁定（密码错误次数过多，请重启 LLBot 解锁）' : reason)
        error.status = response.status
        error.auth = auth
        throw error
      }
      return payload?.data ?? payload
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    /** 连接信息（不返回密码本身，只说明有没有配）。 */
    status() {
      try {
        const ctx = context()
        return { ok: true, host: ctx.host, port: ctx.port, instance: ctx.instance, dataDir: ctx.dataDir }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },

    /** 当前登录状态：phase=online/offline 等。 */
    async loginState() {
      const data = await call('/api/login-state')
      return {
        supported: data?.supported !== false,
        phase: String(data?.phase ?? 'unknown'),
        uin: String(data?.uin ?? ''),
        online: String(data?.phase ?? '') === 'online',
      }
    },

    /** 详细信息（昵称、登录方式等）。 */
    async loginInfo() {
      const data = await call('/api/login-info')
      return {
        uin: String(data?.uin ?? ''),
        nick: String(data?.nick ?? ''),
        online: data?.online === true,
        mode: String(data?.mode ?? ''),
        protocol: String(data?.protocol ?? ''),
        loginMethod: String(data?.loginMethod ?? ''),
        loginMethods: Array.isArray(data?.loginMethods) ? data.loginMethods.map(String) : [],
      }
    },

    /** 生成扫码登录二维码（refresh=true 强制换一张）。 */
    async qrcode(refresh = false) {
      const data = await call(refresh ? '/api/login-qrcode?refresh=1' : '/api/login-qrcode')
      const base64 = String(data?.pngBase64QrcodeData ?? '')
      if (base64.length === 0) throw new Error('LLBot 没有返回二维码图片')
      return {
        dataUrl: base64.startsWith('data:') ? base64 : `data:image/png;base64,${base64}`,
        expireSeconds: Number(data?.expireTime) || 120,
      }
    },

    /** 本地保存过会话的 QQ（可一键登录，免扫码）。 */
    async quickLoginList() {
      const data = await call('/api/quick-login-list')
      const list = Array.isArray(data?.LocalLoginInfoList) ? data.LocalLoginInfoList : []
      return {
        ready: data?.ready === true,
        accounts: list.map((item) => ({
          uin: String(item?.uin ?? ''),
          nickName: String(item?.nickName ?? ''),
          faceUrl: String(item?.faceUrl ?? ''),
          isQuickLogin: item?.isQuickLogin === true,
        })).filter((item) => item.uin.length > 0),
      }
    },

    /** 用保存的会话直接登录。 */
    async quickLogin(uin) {
      await call('/api/quick-login', { method: 'POST', body: { uin: String(uin) } })
      logger.info?.(`qq-free: 已请求 OneBot 快捷登录 ${uin}`)
      return { requested: true, uin: String(uin) }
    },

    /** 取消正在进行的登录。 */
    async cancelLogin() {
      await call('/api/login-cancel', { method: 'POST', body: {} })
      return { canceled: true }
    },
  }
}

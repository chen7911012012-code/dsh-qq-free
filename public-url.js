/**
 * 稳定的公网访问地址。
 *
 * cloudflared quick tunnel 每次重启都会换一个 *.trycloudflare.com 域名，
 * 手机上的书签/二维码就失效了。这里优先识别 Tailscale Funnel 的
 * MagicDNS 固定域名（https://<主机名>.<tailnet>.ts.net），它跨重启不变。
 *
 * 只依赖 node 内置模块。
 *
 * @module @local/dsh-qq-free/public-url
 */

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

const TAILSCALE_CANDIDATES = [
  'C:\\Program Files\\Tailscale\\tailscale.exe',
  'C:\\Program Files (x86)\\Tailscale\\tailscale.exe',
  '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
  '/usr/bin/tailscale',
  '/usr/local/bin/tailscale',
  '/opt/homebrew/bin/tailscale',
]

function runCli(binary, args, timeout = 8000) {
  return new Promise((resolve) => {
    try {
      execFile(binary, args, { timeout, windowsHide: true, encoding: 'utf8' }, (error, stdout) => {
        resolve(error ? '' : String(stdout ?? ''))
      })
    } catch {
      resolve('')
    }
  })
}

/** 找本机的 tailscale 可执行文件；没有就返回空串。 */
export function findTailscaleBinary() {
  return TAILSCALE_CANDIDATES.find((candidate) => existsSync(candidate)) ?? ''
}

/**
 * 读 `tailscale funnel status --json`，返回解析后的配置；失败返回 null。
 */
async function readFunnelStatus(binary) {
  const out = await runCli(binary, ['funnel', 'status', '--json'])
  if (out.length === 0) return null
  try {
    const parsed = JSON.parse(out)
    return parsed !== null && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/**
 * 在 funnel 配置里找「指定 HTTPS 端口 + 根路径 / 代理到本机 port」的处理者。
 * 找到返回域名（不含端口），找不到返回空串。
 */
function funnelHostFor(status, httpsPort, port) {
  if (status === null || typeof status !== 'object') return ''
  const web = status.Web !== null && typeof status.Web === 'object' ? status.Web : {}
  const allowed = status.AllowFunnel !== null && typeof status.AllowFunnel === 'object' ? status.AllowFunnel : {}
  const pattern = new RegExp(`^https?://(?:127\\.0\\.0\\.1|localhost):${port}(?:/|$)`, 'i')
  for (const [key, entry] of Object.entries(web)) {
    const match = /:(\d+)$/.exec(key)
    const keyPort = match ? Number(match[1]) : 443
    if (keyPort !== httpsPort) continue
    const handler = entry && entry.Handlers && typeof entry.Handlers === 'object' ? entry.Handlers['/'] : null
    const proxy = String(handler && handler.Proxy || '')
    if (!pattern.test(proxy)) continue
    if (allowed[key] !== true) continue
    return key.replace(/:\d+$/, '')
  }
  return ''
}

/**
 * 读 `tailscale funnel status`，只有确认 Funnel 开着、且指定 HTTPS 端口的根路径
 * 代理到本机 `port` 时才返回固定域名，避免把没生效的地址写进配置。
 * httpsPort 默认 443（主账号）；额外账号用 8443 等独立端口。
 */
export async function detectTailscaleBaseUrl(port, binary = findTailscaleBinary(), httpsPort = 443) {
  if (binary.length === 0) return ''
  const target = Math.max(1, Math.min(65535, Number(port) || 8788))
  const securePort = Math.max(1, Math.min(65535, Number(httpsPort) || 443))
  const status = await readFunnelStatus(binary)
  const host = funnelHostFor(status, securePort, target)
  if (host.length > 0) {
    return `https://${host}${securePort === 443 ? '' : `:${securePort}`}`
  }
  if (securePort !== 443) return ''
  // 老版本 tailscale 没有 --json 时退回文本解析
  const out = await runCli(binary, ['funnel', 'status'])
  if (out.length === 0) return ''
  const hosts = [...out.matchAll(/https:\/\/([a-z0-9][a-z0-9.-]*\.ts\.net)/gi)].map((match) => match[1].toLowerCase())
  if (hosts.length === 0) return ''
  const proxyPattern = new RegExp(`proxy\\s+https?://(?:127\\.0\\.0\\.1|localhost):${target}(?:\\b|/)`, 'i')
  if (!proxyPattern.test(out)) return ''
  return `https://${hosts[0]}`
}

/** 规范化手填的公网地址：只接受 http(s)，去掉末尾斜杠。 */
export function normalizeBaseUrl(value) {
  const raw = String(value ?? '').trim()
  if (raw.length === 0) return ''
  if (!/^https?:\/\//i.test(raw)) return ''
  try {
    const url = new URL(raw)
    const path = url.pathname.replace(/\/+$/, '')
    return `${url.origin}${path}`
  } catch {
    return ''
  }
}

/** 把相对路径拼到公网地址后面。 */
export function joinBaseUrl(base, pathname) {
  const root = normalizeBaseUrl(base)
  const tail = String(pathname ?? '').replace(/^\/+/, '')
  return root.length > 0 ? `${root}/${tail}` : `/${tail}`
}

/**
 * 确保 Tailscale Funnel 把指定 HTTPS 端口的根路径代理到本机端口。
 * 机器重启 / Tailscale 重装后 Funnel 配置可能丢失，这里自动补回来，
 * 这样 ts.net 固定域名（也就是分群网页地址）不用改。
 * httpsPort 默认 443（主账号）；额外账号用 8443 等独立端口，互不影响。
 */
export async function ensureTailscaleFunnel(port, binary = findTailscaleBinary(), httpsPort = 443) {
  if (binary.length === 0) return { ok: false, applied: false, reason: '找不到 tailscale' }
  const target = Math.max(1, Math.min(65535, Number(port) || 8788))
  const securePort = Math.max(1, Math.min(65535, Number(httpsPort) || 443))
  const before = await readFunnelStatus(binary)
  if (funnelHostFor(before, securePort, target).length > 0) {
    return { ok: true, applied: false, reason: '' }
  }
  if (securePort === 443) {
    await runCli(binary, ['funnel', '--bg', String(target)], 20_000)
  } else {
    await runCli(binary, ['funnel', `--https=${securePort}`, '--bg', String(target)], 20_000)
  }
  const after = await readFunnelStatus(binary)
  const ok = funnelHostFor(after, securePort, target).length > 0
  if (ok) return { ok: true, applied: true, reason: '' }
  // 读不到 JSON 状态时退回文本判断（老版本 tailscale）
  if (after === null) {
    const text = await runCli(binary, ['funnel', 'status'])
    const proxyPattern = new RegExp(`proxy\\s+https?://(?:127\\.0\\.0\\.1|localhost):${target}(?:\\b|/)`, 'i')
    if (proxyPattern.test(text) && /funnel on/i.test(text)) return { ok: true, applied: true, reason: '' }
  }
  return {
    ok: false,
    applied: true,
    reason: 'Funnel 配置未生效（请检查 tailscale funnel 状态）',
  }
}

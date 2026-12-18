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
 * 读 `tailscale funnel status`，只有确认 Funnel 开着、且根路径代理到本机
 * `port` 时才返回固定域名，避免把没生效的地址写进配置。
 */
export async function detectTailscaleBaseUrl(port, binary = findTailscaleBinary()) {
  if (binary.length === 0) return ''
  const target = Math.max(1, Math.min(65535, Number(port) || 8788))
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
 * 确保 Tailscale Funnel 把根路径代理到本机端口。
 * 机器重启 / Tailscale 重装后 Funnel 配置可能丢失，这里自动补回来，
 * 这样 ts.net 固定域名（也就是分群网页地址）不用改。
 */
export async function ensureTailscaleFunnel(port, binary = findTailscaleBinary()) {
  if (binary.length === 0) return { ok: false, applied: false, reason: '找不到 tailscale' }
  const target = Math.max(1, Math.min(65535, Number(port) || 8788))
  const proxyPattern = new RegExp(`proxy\\s+https?://(?:127\\.0\\.0\\.1|localhost):${target}(?:\\b|/)`, 'i')
  const before = await runCli(binary, ['funnel', 'status'])
  if (proxyPattern.test(before) && /funnel on/i.test(before)) {
    return { ok: true, applied: false, reason: '' }
  }
  await runCli(binary, ['funnel', '--bg', String(target)], 20_000)
  const after = await runCli(binary, ['funnel', 'status'])
  const ok = proxyPattern.test(after) && /funnel on/i.test(after)
  return { ok, applied: true, reason: ok ? '' : (after || before).replace(/\s+/g, ' ').trim().slice(0, 300) || 'funnel status 为空' }
}

/**
 * 真实运行验证：起一个临时 HTTP 服务器当「名单链接」，再用真插件实例验证
 * 「名单抓取 → 主网页渲染 → 分群网页渲染 → 保存设置」整条链路。
 * 运行：node tools/verify-join-whitelist.mjs
 */

import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dataRoot = mkdtempSync(join(tmpdir(), 'qqf-wl-verify-'))
process.env.DSH_PROFILE_DIR = dataRoot

let listBody = '111111111\n222222222'
const listServer = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
  res.end(listBody)
})
await new Promise((resolve) => listServer.listen(0, '127.0.0.1', resolve))
const listPort = listServer.address().port
const LIST_URL = `http://127.0.0.1:${listPort}/qq.txt`

let failures = 0
function check(name, condition, detail = '') {
  if (condition) console.log(`  ok   ${name}`)
  else { failures += 1; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`) }
}

// ── 假 ctx / fetch / WebSocket（参照 smoke.mjs 的最小实现）────────────────
const routes = new Map()
const sections = []
const tools = []
const cleanups = []
const webServer = {
  register({ path, handler }) {
    routes.set(path, handler)
    return () => routes.delete(path)
  },
}
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
  get(name) {
    if (name === 'systemPrompt') return { section(section) { sections.push(section); return () => {} } }
    if (name === 'tools') return { register(definition) { tools.push(definition) } }
    return undefined
  },
  inject(deps, callback) {
    if (deps.includes('webServer')) callback({ webServer })
  },
  effect(fn) {
    const dispose = fn()
    cleanups.push(dispose)
  },
  provide: () => () => {},
  defineTool(tool) { tools.push(tool) },
  settingsSection(section) { sections.push(section) },
}

const realFetch = globalThis.fetch
globalThis.fetch = async (url, init = {}) => {
  const target = String(url)
  if (target.startsWith(`http://127.0.0.1:${listPort}/`)) return realFetch(url, init)
  if (target.includes('getAppAccessToken')) {
    return new Response(JSON.stringify({ access_token: 'T', expires_in: 7200 }), { status: 200 })
  }
  if (target.endsWith('/gateway')) return new Response(JSON.stringify({ url: 'ws://mock-gw' }), { status: 200 })
  if (target.includes('api.github.com') || target.includes('registry.npmjs.org')) {
    return new Response('{}', { status: 404 })
  }
  if (target.includes('api.sgroup.qq.com')) {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    if (target.includes('/approval_join_request/')) {
      approved.push({ target, op: body?.op })
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }
    return new Response(JSON.stringify({ id: 'M1' }), { status: 200 })
  }
  return new Response('{}', { status: 200 })
}

const approved = []
class FakeSocket extends EventTarget {
  constructor(url) {
    super()
    this.url = url
    this.readyState = 1
    sockets.push(this)
    setTimeout(() => {
      this.dispatchEvent(new Event('open'))
      setTimeout(() => {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ op: 10, d: { heartbeat_interval: 30000 } }) }))
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ op: 0, s: 1, t: 'READY', d: { session_id: 's1', user: { id: '1', username: '机器人' } } }) }))
      }, 5)
    }, 5)
  }
  send() {}
  close() { this.readyState = 3; this.dispatchEvent(new Event('close')) }
}
const sockets = []
globalThis.WebSocket = FakeSocket

const later = (ms) => new Promise((r) => setTimeout(r, ms))
const module = await import('../index.js')
await module.apply(ctx, { appId: '', appSecret: '' })

function call(path, method = 'GET', body) {
  const handler = routes.get(path)
  if (handler === undefined) throw new Error(`路由未注册：${path}`)
  const payload = body === undefined ? '' : JSON.stringify(body)
  const req = {
    method,
    headers: { host: '127.0.0.1:1' },
    async *[Symbol.asyncIterator]() { if (payload !== '') yield Buffer.from(payload, 'utf8') },
  }
  return new Promise((resolve, reject) => {
    const res = {
      status: 0,
      writeHead(status) { this.status = status },
      end(text) { try { resolve({ status: this.status, body: JSON.parse(text) }) } catch (e) { reject(new Error(`非 JSON：${text.slice(0, 120)}`)) } },
    }
    Promise.resolve(handler(req, res)).catch(reject)
  })
}

const GROUP = 'VERIFYGROUP12345'
await call('/qq-free/targets', 'POST', { action: 'add', scope: 'group', openid: GROUP, name: '验证群' })
await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['joinRequest'] })

// ── 主网页 / 分群网页的 HTML 是否都带上了名单界面 ──────────────────────
const remotePage = (await import('../remote-page.js')).REMOTE_PAGE
const { renderGroupPage } = await import('../group-page.js')
await call('/qq-free/group-pages', 'POST', { action: 'save', groupOpenid: GROUP })
const pages = (await call('/qq-free/state')).body.groupPages
const token = pages.find((item) => item.groupOpenid === GROUP)?.token ?? ''
const groupPage = token.length > 0 ? renderGroupPage(token) : ''

check('主网页有每群独立的名单链接设置', remotePage.includes('id="joinWhitelistList"') && remotePage.includes('joinWhitelistRules'))
check('分群网页也有名单链接设置', groupPage.includes('id="joinWhitelistOn"') && groupPage.includes('id="joinWhitelistUrl"'))
check('分群网页的名单保存会走申请（有申请提示文案）', /申请/.test(groupPage) && groupPage.includes('join-whitelist-save'))

// ── 真实抓取名单：走本地 HTTP，不用 mock ──────────────────────────────
const saved = await call('/qq-free/join-whitelist', 'POST', {
  action: 'save', groupOpenid: GROUP, enabled: true, url: LIST_URL, intervalMinutes: 5,
})
check('保存后立刻真实拉取名单', saved.status === 200
  && saved.body.joinWhitelist?.count === 2
  && saved.body.joinWhitelist?.ok === true, JSON.stringify(saved.body.joinWhitelist))
check('状态里能看到名单链接和数量', String(saved.body.state?.joinWhitelist?.perGroup?.[GROUP]?.url ?? '') === LIST_URL
  && saved.body.state.joinWhitelist.perGroup[GROUP].count === 2)

const testIn = await call('/qq-free/join-whitelist', 'POST', { action: 'test', groupOpenid: GROUP, qq: '111111111' })
check('核对：名单内命中', testIn.body.result?.matched === true, JSON.stringify(testIn.body))
const testOut = await call('/qq-free/join-whitelist', 'POST', { action: 'test', groupOpenid: GROUP, qq: '777777777' })
check('核对：名单外不命中', testOut.body.result?.matched === false && testOut.body.result?.reason === 'not-in-list', JSON.stringify(testOut.body))

// ── 入群申请事件的自动放行已由 test/smoke.mjs 用假网关完整覆盖；这里只验证真实抓取链路 ──

console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`)
listServer.close()
rmSync(dataRoot, { recursive: true, force: true })
process.exit(failures === 0 ? 0 : 1)

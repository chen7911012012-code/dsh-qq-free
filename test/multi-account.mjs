/**
 * 多账号冒烟测试：主账号 + config.accounts 里的第二个账号。
 * 验证：两个网关连接、统一主网页（按账号切换）、共享配置、数据镜像（群设置/成员/签到）、
 * 主人按 QQ 号共享、备用账号不重复响应非 @ 群消息。
 * 运行：node test/multi-account.mjs
 */

import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request as httpRequest, createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dataRoot = mkdtempSync(join(tmpdir(), 'qq-free-multi-'))
process.env.DSH_PROFILE_DIR = dataRoot
process.env.QQF_DISABLE_MEMBERSHIP_SWEEP = '1'

let failures = 0
function check(name, condition, detail = '') {
  if (condition) console.log(`  ok   ${name}`)
  else {
    failures += 1
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
  })
}

function httpCall(url, options = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url)
    const request = httpRequest({
      hostname: parsed.hostname,
      port: parsed.port,
      path: `${parsed.pathname}${parsed.search}`,
      method: options.method ?? 'GET',
      headers: options.headers ?? {},
    }, (response) => {
      let text = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => { text += chunk })
      response.on('end', () => resolve({
        status: response.statusCode,
        text,
        headers: response.headers,
        json: () => JSON.parse(text),
      }))
    })
    request.on('error', reject)
    if (options.body !== undefined) request.write(JSON.stringify(options.body))
    request.end()
  })
}

class MockWebSocket {
  static instances = []
  constructor(url) {
    this.url = url
    this.sent = []
    this.readyState = 1
    MockWebSocket.instances.push(this)
  }
  send(data) { this.sent.push(JSON.parse(data)) }
  close() {
    this.readyState = 3
    this.onclose?.({})
  }
  emit(frame) { this.onmessage?.({ data: JSON.stringify(frame) }) }
}
globalThis.WebSocket = MockWebSocket

const sent = []
globalThis.fetch = async (url, init = {}) => {
  const target = String(url)
  if (target.includes('getAppAccessToken')) {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : {}
    return new Response(JSON.stringify({ access_token: `TOKEN-${body.appId}`, expires_in: 7200 }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (target.endsWith('/gateway')) {
    return new Response(JSON.stringify({ url: 'ws://mock-gateway' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (target.startsWith('https://api.sgroup.qq.com/')) {
    sent.push({ target, method: String(init.method ?? 'GET'), body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined, authorization: init.headers?.authorization })
    return new Response(JSON.stringify({ id: `MSG-${Date.now()}`, ext_info: { ref_idx: 'REFIDX-1' } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return new Response('not found', { status: 404 })
}

const routes = new Map()
const tools = []
const cleanups = []
const sections = []
const ctx = {
  logger: {
    info: (msg) => console.log(`  [log] ${msg}`),
    warn: (msg) => console.log(`  [warn] ${msg}`),
    error: (msg) => console.log(`  [err] ${msg}`),
    debug: () => {},
  },
  get(name) {
    if (name === 'tools') return { register(definition) { tools.push(definition) } }
    if (name === 'systemPrompt') return { section(section) { sections.push(section); return () => {} } }
    return undefined
  },
  inject(deps, callback) {
    if (deps.includes('webServer')) callback({ webServer: { register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path) } } })
  },
  effect(fn) {
    const dispose = fn()
    cleanups.push(dispose)
  },
}

function call(path, method = 'GET', body) {
  const handler = routes.get(path)
  if (handler === undefined) throw new Error(`路由未注册：${path}`)
  const payload = body === undefined ? '' : JSON.stringify(body)
  const req = {
    method,
    headers: { host: '127.0.0.1:63381' },
    async *[Symbol.asyncIterator]() {
      if (payload !== '') yield Buffer.from(payload, 'utf8')
    },
  }
  return new Promise((resolve, reject) => {
    const res = {
      status: 0,
      writeHead(status) { this.status = status },
      end(text) {
        try {
          resolve({ status: this.status, body: JSON.parse(text) })
        } catch (error) {
          reject(new Error(`响应不是 JSON：${text.slice(0, 120)}`))
        }
      },
    }
    Promise.resolve(handler(req, res)).catch(reject)
  })
}

const primaryDir = join(dataRoot, '.qq-free')
const secondaryDir = join(dataRoot, 'qq-free-accounts', 'bot2')
mkdirSync(primaryDir, { recursive: true })
mkdirSync(secondaryDir, { recursive: true })
const webPort = await freePort()

writeFileSync(join(primaryDir, 'config.json'), JSON.stringify({
  appId: 'APP1',
  appSecret: 'SEC1',
  persona: '初始人设',
  chatEnabled: true,
  webEnabled: true,
  webPort,
  webToken: 'main01',
  publicBaseUrl: '',
  funnelHttpsPort: 1,
  accounts: [{ id: 'bot2', name: '二号机', appId: 'APP2', appSecret: 'SEC2', enabled: true }],
}, null, 2))
writeFileSync(join(secondaryDir, 'config.json'), JSON.stringify({
  appId: 'APP2',
  appSecret: 'SEC2',
  webEnabled: false,
  funnelHttpsPort: 1,
}, null, 2))

// 两个账号各有一个「同名群」，主账号里有成员/群设置/签到数据，验证启动后自动镜像到二号机
writeFileSync(join(primaryDir, 'state.json'), JSON.stringify({
  targets: [{ id: 'group-p1', scope: 'group', openid: 'P_GROUP_1', name: '测试群', addedAt: '2026-12-01T00:00:00.000Z' }],
  members: [{ groupOpenid: 'P_GROUP_1', openid: 'P_MEMBER_1', name: '张三', qq: '123456789', role: 'owner', at: '2026-12-01T00:00:00.000Z' }],
  groupBlocks: [{ groupOpenid: 'P_GROUP_1', all: false, enabled: ['chat', 'welcome', 'checkin'], features: [], updatedAt: '2026-12-01T00:00:00.000Z' }],
  groupWelcomes: { P_GROUP_1: { enabled: true, text: '欢迎新成员', updatedAt: '2026-12-01T00:00:00.000Z' } },
  checkins: { 'P_GROUP_1:P_MEMBER_1': { points: 5, days: 1, lastDate: '2026-12-17', name: '张三', lastAt: '2026-12-17T10:00:00.000Z', groupOpenid: 'P_GROUP_1', memberOpenid: 'P_MEMBER_1' } },
  memberJoins: { 'P_GROUP_1:P_MEMBER_1': 1796000000 },
  migrations: { autoRecallDefaultsOff: true, contentFilterDefaultsOff: true, recallEchoDefaultsOff: true, checkinDefaultsOff: true, groupAdminAlwaysOn: true, welcomeFeatureSyncFixed: true, featureWhitelistMigrated: true, featureBlockCanonicalized: true },
}, null, 2))
writeFileSync(join(secondaryDir, 'state.json'), JSON.stringify({
  targets: [{ id: 'group-s1', scope: 'group', openid: 'S_GROUP_1', name: '测试群', addedAt: '2026-12-02T00:00:00.000Z' }],
  members: [{ groupOpenid: 'S_GROUP_1', openid: 'S_MEMBER_1', name: '张三', qq: '', role: 'member', at: '2026-12-02T00:00:00.000Z' }],
  groupBlocks: [{ groupOpenid: 'S_GROUP_1', all: true, features: [], defaultBlocked: true, updatedAt: '2026-12-02T00:00:00.000Z' }],
  migrations: { autoRecallDefaultsOff: true, contentFilterDefaultsOff: true, recallEchoDefaultsOff: true, checkinDefaultsOff: true, groupAdminAlwaysOn: true, welcomeFeatureSyncFixed: true, featureWhitelistMigrated: true, featureBlockCanonicalized: true },
}, null, 2))

const module = await import('../index.js')
await module.apply(ctx, { appId: '', appSecret: '', provider: 'deepseek-account', model: 'deepseek-flash' })
await sleep(400)
for (const ws of MockWebSocket.instances) {
  if (ws.readyState === 1 && ws.opened !== true) {
    ws.opened = true
    ws.onopen?.()
    ws.emit({ op: 10, d: { heartbeat_interval: 30000 } })
  }
}
await sleep(300)

const base = `http://127.0.0.1:${webPort}`
const primary = await call('/qq-free/state')
check('主账号快照标出两个账号', primary.body.account?.id === 'main' && primary.body.accounts?.length === 2 && primary.body.activeAccount === 'main')
check('两个账号各连一条网关', MockWebSocket.instances.length >= 2, `ws=${MockWebSocket.instances.length}`)
const identifyTokens = MockWebSocket.instances.flatMap((ws) => ws.sent.filter((frame) => frame.op === 2).map((frame) => String(frame.d?.token ?? '')))
check('两个网关分别用自己的凭据 IDENTIFY', identifyTokens.includes('QQBot TOKEN-APP1') && identifyTokens.includes('QQBot TOKEN-APP2'), identifyTokens.join(','))

let mainState = await httpCall(`${base}/api/state?token=main01`)
check('统一主网页可访问', mainState.status === 200 && mainState.json().account?.id === 'main')
let bot2State = await httpCall(`${base}/api/state?token=main01`, { headers: { 'x-qqf-account': 'bot2' } })
check('主网页按账号切换到二号机', bot2State.status === 200 && bot2State.json().account?.id === 'bot2' && bot2State.json().account?.appId === 'APP2')
check('切换账号后数据仍是同一份（主账号群）', bot2State.json().targets?.some((t) => t.openid === 'P_GROUP_1'))
check('主网页返回账号列表与当前处理账号', Array.isArray(bot2State.json().accounts) && bot2State.json().accounts.length === 2 && bot2State.json().activeAccount === 'main')

await sleep(1200)
const sState = JSON.parse(readFileSync(join(secondaryDir, 'state.json'), 'utf8'))
const sBlock = (sState.groupBlocks || []).find((b) => b.groupOpenid === 'S_GROUP_1')
check('群功能开关镜像到二号机', sBlock && sBlock.enabled?.includes('welcome') && sBlock.enabled?.includes('chat') && sBlock.enabled?.includes('checkin'), JSON.stringify(sBlock))
check('群欢迎设置镜像到二号机', sState.groupWelcomes?.S_GROUP_1?.enabled === true && sState.groupWelcomes?.S_GROUP_1?.text === '欢迎新成员')
const sMember = (sState.members || []).find((m) => m.openid === 'S_MEMBER_1')
check('成员按昵称映射并补全 QQ 号', sMember && sMember.qq === '123456789', JSON.stringify(sMember))
check('签到数据镜像到二号机', sState.checkins?.['S_GROUP_1:S_MEMBER_1']?.points === 5)
check('入群时间镜像到二号机', sState.memberJoins?.['S_GROUP_1:S_MEMBER_1'] === 1796000000)

let result = await call('/qq-free/owner', 'POST', { ownerOpenid: 'P_MEMBER_1' })
check('设置主人成功', result.status === 200)
const primaryConfig = JSON.parse(readFileSync(join(primaryDir, 'config.json'), 'utf8'))
check('主人 openid 与 QQ 号一起保存', primaryConfig.ownerOpenid === 'P_MEMBER_1' && primaryConfig.ownerQq === '123456789')
bot2State = await httpCall(`${base}/api/state?token=main01`, { headers: { 'x-qqf-account': 'bot2' } })
check('二号机共享同一个主人 QQ', bot2State.json().ownerQq === '123456789')

result = await httpCall(`${base}/api/config?token=main01`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: { persona: '共享新人设' } })
check('主网页改共享配置成功', result.status === 200 && result.json().ok === true)
bot2State = await httpCall(`${base}/api/state?token=main01`, { headers: { 'x-qqf-account': 'bot2' } })
check('二号机立刻用上同一份共享配置', bot2State.json().persona === '共享新人设')
const secondaryConfig = JSON.parse(readFileSync(join(secondaryDir, 'config.json'), 'utf8'))
check('二号机配置文件只留账号级项（不存共享配置）', !('persona' in secondaryConfig) && !('defaultTarget' in secondaryConfig) && secondaryConfig.appId === 'APP2')

result = await httpCall(`${base}/api/config?token=main01`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: { activeAccount: 'bot2' } })
check('主网页可切换当前处理账号', result.status === 200 && result.json().state?.activeAccount === 'bot2')
await httpCall(`${base}/api/config?token=main01`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: { activeAccount: 'main' } })

// 备用账号（activeAccount=main）收到非 @ 群消息不应响应；@ 它时才响应
const secondarySocket = MockWebSocket.instances.find((ws) => ws.sent.some((frame) => frame.op === 2 && String(frame.d?.token ?? '') === 'QQBot TOKEN-APP2'))
check('找到二号机网关连接', secondarySocket !== undefined)
const before = sent.length
secondarySocket.emit({
  op: 0, s: 2, t: 'GROUP_MESSAGE_CREATE',
  d: { id: 'EV-NOMENTION-1', group_openid: 'S_GROUP_1', content: '签到', timestamp: '2026-12-18T10:00:00+08:00', author: { member_openid: 'S_MEMBER_1', member_nickname: '张三', member_role: 'member' } },
})
await sleep(300)
check('备用账号不响应未 @ 它的群消息', sent.length === before, `sent=${sent.length - before}`)
secondarySocket.emit({
  op: 0, s: 3, t: 'GROUP_MESSAGE_CREATE',
  d: { id: 'EV-MENTION-1', group_openid: 'S_GROUP_1', content: '<qqbot-at-user id="bot2"/> 签到', timestamp: '2026-12-18T10:00:05+08:00', mentions: [{ member_openid: 'BOT2', is_you: true }], author: { member_openid: 'S_MEMBER_1', member_nickname: '张三', member_role: 'member' } },
})
await sleep(600)
const sState2 = JSON.parse(readFileSync(join(secondaryDir, 'state.json'), 'utf8'))
console.log('DEBUG secondary checkins:', JSON.stringify(sState2.checkins))
console.log('DEBUG secondary log tail:', JSON.stringify((sState2.log || []).slice(-4)))
console.log('DEBUG sent tail:', JSON.stringify(sent.slice(before)).slice(0, 600))
const bot2Sent = sent.slice(before).filter((item) => item.authorization === 'QQBot TOKEN-APP2')
check('@ 二号机时由二号机回复', bot2Sent.length > 0, JSON.stringify(sent.slice(before)).slice(0, 300))

for (const dispose of cleanups) {
  try { dispose?.() } catch { /* ignore */ }
}
await sleep(50)
console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`)
process.exit(failures === 0 ? 0 : 1)

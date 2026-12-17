/**
 * 多账号冒烟测试：主账号 + config.accounts 里的第二个账号。
 * 验证：两个网关连接、数据目录隔离、共享配置双向同步、按账号配置隔离、问答库共享。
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
const secondaryPort = await freePort()

writeFileSync(join(primaryDir, 'config.json'), JSON.stringify({
  appId: 'APP1',
  appSecret: 'SEC1',
  persona: '初始人设',
  chatEnabled: true,
  webEnabled: false,
  webToken: 'main01',
  accounts: [{ id: 'bot2', name: '二号机', appId: 'APP2', appSecret: 'SEC2', enabled: true }],
}, null, 2))
writeFileSync(join(secondaryDir, 'config.json'), JSON.stringify({
  appId: 'APP2',
  appSecret: 'SEC2',
  webEnabled: true,
  webPort: secondaryPort,
  webToken: 'tok2',
  funnelHttpsPort: 1,
  replyLogFile: join(dataRoot, 'qq-replies-2.md'),
  napcatSyncEnabled: false,
}, null, 2))

const module = await import('../index.js')
await module.apply(ctx, { appId: '', appSecret: '', provider: 'deepseek-account', model: 'deepseek-flash' })
await sleep(250)
for (const ws of MockWebSocket.instances) {
  if (ws.readyState === 1 && ws.opened !== true) {
    ws.opened = true
    ws.onopen?.()
    ws.emit({ op: 10, d: { heartbeat_interval: 30000 } })
  }
}
await sleep(150)

const secondaryBase = `http://127.0.0.1:${secondaryPort}`
let primary = await call('/qq-free/state')
check('主账号快照标出两个账号', primary.body.account?.id === 'main' && primary.body.account?.primary === true && primary.body.accounts?.length === 2)
check('额外账号有自己的数据目录', primary.body.accounts?.find((item) => item.id === 'bot2')?.dataDir === secondaryDir)
check('两个账号各连一条网关', MockWebSocket.instances.length >= 2, `ws=${MockWebSocket.instances.length}`)
const identifyTokens = MockWebSocket.instances.flatMap((ws) => ws.sent.filter((frame) => frame.op === 2).map((frame) => String(frame.d?.token ?? '')))
check('两个网关分别用自己的凭据 IDENTIFY', identifyTokens.includes('QQBot TOKEN-APP1') && identifyTokens.includes('QQBot TOKEN-APP2'), identifyTokens.join(','))

let secondary = await httpCall(`${secondaryBase}/api/state?token=tok2`)
check('额外账号网页面板可访问', secondary.status === 200 && secondary.json().ok === true)
check('额外账号独立身份', secondary.json().account?.id === 'bot2' && secondary.json().account?.primary === false)
check('共享人设初始一致', secondary.json().persona === '初始人设')

let result = await call('/qq-free/config', 'POST', { persona: '共享新人设' })
check('主账号改共享人设成功', result.status === 200 && result.body.state.persona === '共享新人设')
secondary = await httpCall(`${secondaryBase}/api/state?token=tok2`)
check('额外账号立即同步共享人设', secondary.json().persona === '共享新人设')

result = await httpCall(`${secondaryBase}/api/config?token=tok2`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: { persona: '二号改的人设' } })
check('额外账号改共享人设成功', result.status === 200 && result.json().ok === true)
primary = await call('/qq-free/state')
check('主账号立即同步共享人设', primary.body.persona === '二号改的人设')
const primaryFile = JSON.parse(readFileSync(join(primaryDir, 'config.json'), 'utf8'))
const secondaryFile = JSON.parse(readFileSync(join(secondaryDir, 'config.json'), 'utf8'))
check('共享人设写进主账号配置文件', primaryFile.persona === '二号改的人设')
check('额外账号配置文件不放共享项', !('persona' in secondaryFile))

result = await call('/qq-free/targets', 'POST', { action: 'add', scope: 'group', openid: 'PRIMARYGROUP123456', name: '主账号的群' })
check('主账号添加目标成功', result.status === 200)
secondary = await httpCall(`${secondaryBase}/api/state?token=tok2`)
check('额外账号看不到主账号的群', Array.isArray(secondary.json().targets) && secondary.json().targets.length === 0)

result = await httpCall(`${secondaryBase}/api/owner?token=tok2`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: { ownerOpenid: 'OWNER_OPENID_2' } })
check('额外账号设置自己的主人', result.status === 200 && result.json().ok === true)
primary = await call('/qq-free/state')
const secondaryFile2 = JSON.parse(readFileSync(join(secondaryDir, 'config.json'), 'utf8'))
check('额外账号的主人 openid 互不影响', primary.body.ownerOpenid === '' && secondaryFile2.ownerOpenid === 'OWNER_OPENID_2')

result = await call('/qq-free/qa', 'POST', { action: 'add', question: '多账号问答', answer: '两个号都能答' })
check('主账号添加问答成功', result.status === 200)
secondary = await httpCall(`${secondaryBase}/api/state?token=tok2`)
check('额外账号立刻读到共享问答库', Array.isArray(secondary.json().qa) && secondary.json().qa.some((entry) => entry.question === '多账号问答'))

check('主账号配置没被额外账号覆盖', primaryFile.appId === 'APP1' && primaryFile.webToken === 'main01' && primaryFile.webEnabled === false)
check('额外账号配置保留自己的凭据与端口', secondaryFile2.appId === 'APP2' && secondaryFile2.webPort === secondaryPort && secondaryFile2.webToken === 'tok2')

for (const dispose of cleanups) {
  try { dispose?.() } catch { /* ignore */ }
}
await sleep(50)
console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`)
process.exit(failures === 0 ? 0 : 1)

/**
 * qqbot-kit 端到端：走真实 channel.js + index.js，用假网关灌一条群消息，
 * 验证「qqbot-kit 命令被接管、qq-free 不重复回复」。
 *
 * 运行：node test/kit-host.test.mjs
 */

import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dataRoot = mkdtempSync(join(tmpdir(), 'qq-free-kit-host-'))
process.env.DSH_PROFILE_DIR = dataRoot

let failures = 0
function check(name, condition, detail = '') {
  if (condition) console.log(`  ok   ${name}`)
  else {
    failures += 1
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const GROUP = 'GROUPOPENIDKIT'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

class MockWebSocket {
  static instances = []
  constructor(url) {
    this.url = url
    this.readyState = 1
    MockWebSocket.instances.push(this)
  }
  send() {}
  close() { this.readyState = 3; this.onclose?.({}) }
  emit(frame) { this.onmessage?.({ data: JSON.stringify(frame) }) }
}
globalThis.WebSocket = MockWebSocket

/* ── 假网关：token / gateway / OpenAPI 全部本地化，记录所有出站请求 ── */
const sent = []
globalThis.fetch = async (url, init = {}) => {
  const target = String(url)
  if (target.includes('getAppAccessToken')) {
    return new Response(JSON.stringify({ access_token: 'TOKEN', expires_in: 7200 }), { status: 200 })
  }
  if (target.endsWith('/gateway')) {
    return new Response(JSON.stringify({ url: 'ws://mock-gateway' }), { status: 200 })
  }
  if (target.startsWith('https://api.sgroup.qq.com/')) {
    sent.push({
      target,
      method: String(init.method ?? 'GET').toUpperCase(),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    })
    return new Response(JSON.stringify({ id: 'MSGID', timestamp: new Date().toISOString() }), { status: 200 })
  }
  return new Response('{}', { status: 200 })
}

/* ── 假 DSH 宿主 ── */
const routes = new Map()
const ctx = {
  logger: {
    info: (m) => console.log(`  [log] ${m}`),
    warn: (m) => console.log(`  [warn] ${m}`),
    error: (m) => console.log(`  [err] ${m}`),
    debug: () => {},
  },
  get(name) {
    if (name === 'llm') {
      return {
        listProviders: () => [{ id: 'deepseek-account', name: 'DeepSeek' }],
        stream: () => (async function* () {
          yield { type: 'text-delta', index: 0, text: 'AI 回复了' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })(),
      }
    }
    if (name === 'tools') return { register() {} }
    if (name === 'systemPrompt') return { section: () => () => {} }
    return undefined
  },
  inject(deps, callback) {
    if (deps.includes('webServer')) {
      callback({
        webServer: {
          register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path) },
        },
      })
    }
  },
  effect(fn) { return fn() },
}

/* ── 插件自己的 qqbot-kit 插件：只注册一个 !kitping 命令 ── */
const kitDir = join(dataRoot, '.qq-free', 'qqbot-kit')
mkdirSync(kitDir, { recursive: true })
writeFileSync(join(kitDir, 'qqbot.plugins.json'), JSON.stringify({
  plugins: [join(dataRoot, 'demo-plugin.mjs')],
}, null, 2))
writeFileSync(join(dataRoot, 'demo-plugin.mjs'), `
export default {
  name: 'demo-kit-plugin',
  apply(ctx) {
    ctx.commands.register({ name: 'kitping', run: () => 'kit-pong' })
  },
}
`)

const module = await import('../index.js')
await module.apply(ctx, {
  appId: 'APPID',
  appSecret: 'SECRET',
  chatEnabled: true,
  webEnabled: false,
  kitEnabled: true,
  kitPrefix: '!',
})

async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = predicate()
    if (value) return value
    await sleep(50)
  }
  return undefined
}

// 等网关连上（channel 在 chatEnabled 时才启动，connect() 内部还要等一次 fetch）
const ws = await waitFor(() => MockWebSocket.instances.find((item) => String(item.url).includes('mock-gateway')))
check('网关已建立', Boolean(ws))
check('只有一条网关连接（没有为 kit 另开）',
  MockWebSocket.instances.filter((item) => String(item.url).includes('mock-gateway')).length === 1)

ws?.emit({ op: 10, d: { heartbeat_interval: 30000 } })
await sleep(50)
ws?.emit({ op: 0, s: 1, t: 'READY', d: { session_id: 'S1', user: { id: 'BOT' } } })

// 等 kit 兼容层真正就绪（异步载入插件 + start）
await waitFor(() => routes.has('/qq-free/kit'))
await sleep(600)

function callRoute(path, body) {
  const handler = routes.get(path)
  if (handler === undefined) throw new Error(`路由未注册：${path}`)
  const payload = JSON.stringify(body ?? {})
  const req = {
    method: 'POST',
    headers: { host: '127.0.0.1:63381' },
    async *[Symbol.asyncIterator]() { yield Buffer.from(payload, 'utf8') },
  }
  return new Promise((resolve, reject) => {
    const res = {
      status: 0,
      writeHead(status) { this.status = status },
      end(text) {
        try { resolve({ status: this.status, body: JSON.parse(text) }) } catch { resolve({ status: this.status, body: null }) }
      },
    }
    Promise.resolve(handler(req, res)).catch(reject)
  })
}

// 群功能是白名单模型：运势 / 签到 / 闲聊默认关闭，先按真实面板路径显式打开
await callRoute('/qq-free/group-blocks', {
  action: 'save', groupOpenid: GROUP, enabled: ['chat', 'fortune', 'checkin', 'commands'],
})

function groupMessage(id, content) {
  return {
    op: 0, s: 2, t: 'GROUP_AT_MESSAGE_CREATE',
    d: {
      id,
      content,
      group_openid: GROUP,
      group_name: '测试群',
      timestamp: new Date().toISOString(),
      author: { member_openid: 'MEMBER1', member_nickname: '小明', id: 'MEMBER1' },
      mentions: [],
    },
  }
}

function repliesFor(msgId) {
  return sent.filter((item) => item.target.endsWith('/messages') && item.body?.msg_id === msgId)
}

/** 出站文本：qq-free 有时用 content，有时用 markdown.content（@ 或 Markdown 消息）。 */
function textOf(item) {
  return String(item.body?.content ?? item.body?.markdown?.content ?? '')
}

/* ── 1. kit 命令：只回一次 kit-pong ── */
sent.length = 0
ws?.emit(groupMessage('KIT1', '!kitping'))
await sleep(500)
const kitReplies = repliesFor('KIT1')
const kitText = kitReplies.map(textOf).join('|')
check('!kitping 有回复', kitReplies.length > 0, JSON.stringify(kitReplies.map((item) => item.body)))
check('回复内容是 kit-pong', kitText.includes('kit-pong'), kitText)
check('没有触发 qq-free 的 AI 回复（不双回）', !kitText.includes('AI 回复了'), kitText)
check('只回了一条，不是两条', kitReplies.length === 1, `实际 ${kitReplies.length} 条`)

/* ── 2. qq-free 中文指令完全不受影响 ── */
sent.length = 0
ws?.emit(groupMessage('FREE1', '签到'))
await sleep(500)
const checkinText = repliesFor('FREE1').map(textOf).join('|')
check('qq-free 的「签到」照常走自己的逻辑',
  checkinText.includes('签到成功') || checkinText.includes('已经签到'), checkinText)

/* ── 3. 其它内置指令也不被抢 ── */
sent.length = 0
ws?.emit(groupMessage('FREE2', '今日运势'))
await sleep(500)
check('qq-free 的「今日运势」仍由 qq-free 处理',
  repliesFor('FREE2').some((item) => textOf(item).length > 0))

/* ── 4. 普通聊天不受影响：仍走 AI ── */
sent.length = 0
ws?.emit(groupMessage('CHAT1', '今天过得怎么样'))
await sleep(1200)
const chatText = repliesFor('CHAT1').map(textOf).join('|')
check('普通消息仍走 qq-free 的 AI 回复', chatText.includes('AI 回复了'), chatText)

/* ── 5. 未知 ! 命令不抢答：交回 qq-free ── */
sent.length = 0
ws?.emit(groupMessage('UNKNOWN1', '!nope'))
await sleep(800)
const unknownText = repliesFor('UNKNOWN1').map(textOf).join('|')
check('未知 !命令 不抢答（不输出「未找到命令」）', !unknownText.includes('未找到命令'), unknownText)

/* ── 6. 面板路由在位 ── */
check('注册了 /qq-free/kit 路由', routes.has('/qq-free/kit'))

rmSync(dataRoot, { recursive: true, force: true })
console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`)
process.exit(failures === 0 ? 0 : 1)

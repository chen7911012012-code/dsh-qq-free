/**
 * qqbot-kit 兼容层测试：重点验证「嵌入后不与 qq-free 冲突」。
 * 运行：node test/kit.test.mjs
 */

import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  Container, EventBus, CommandRegistry, createKit, createStorage, defineCommand, definePlugin,
  KIT_VERSION, RESERVED_COMMAND_NAMES, token, CORE_SERVICES,
} from '../qqbot-kit.js'

let failures = 0
function check(name, condition, detail = '') {
  if (condition) console.log(`  ok   ${name}`)
  else {
    failures += 1
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const root = mkdtempSync(join(tmpdir(), 'qq-free-kit-'))
const dataDir = join(root, 'qqbot-kit')
mkdirSync(dataDir, { recursive: true })
const silent = { info() {}, warn() {}, error() {}, debug() {} }

/* ── 1. 基础件形状对齐 qqbot-kit ───────────────────────────────────────── */
{
  const container = new Container()
  container.value(token('demo'), 42)
  check('Container：value/resolve 同 qqbot-kit 形状', (await container.resolve(token('demo'))) === 42)
  check('Container：createScope 继承父级', (await container.createScope().resolve(token('demo'))) === 42)
  check('CORE_SERVICES 暴露 7 个核心 token', Object.keys(CORE_SERVICES).length === 7)

  const events = new EventBus()
  let hits = 0
  events.on('x', () => { hits += 1 })
  events.on('x', () => { throw new Error('监听器炸了') })
  await events.emit('x', {})
  check('EventBus：一个监听器抛错不影响其它监听器', hits === 1)

  const storage = createStorage({ driver: 'file', dir: join(root, 'kv'), fileName: 'kv.json' }, root)
  await storage.scope('p1').set('k', 'v')
  check('Storage：作用域读写隔离', (await storage.scope('p1').get('k')) === 'v'
    && (await storage.scope('p2').get('k')) === undefined)

  const commands = new CommandRegistry()
  commands.register(defineCommand({ name: 'ping', run: () => 'pong' }))
  check('CommandRegistry：注册与取回', commands.get('ping')?.name === 'ping')
  let duplicated = false
  try { commands.register(defineCommand({ name: 'ping', run: () => '' })) } catch { duplicated = true }
  check('CommandRegistry：重名拒绝注册', duplicated)
  check('KIT_VERSION 对齐 0.1.2', KIT_VERSION === '0.1.2')
}

/* ── 2. 关键：命令前缀不与 qq-free 抢 ──────────────────────────────────── */
{
  const kit = createKit({ cwd: root, dataDir, commandPrefix: '!', logger: silent })
  check('默认前缀是 ! 而不是 qq-free 的 /', kit.prefix === '!')

  const reserved = kit.registerCommand(defineCommand({ name: '签到', run: () => '不该注册' }))
  check('保留词「签到」被拒绝注册', reserved.ok === false && reserved.reason === 'reserved')
  check('保留词没有进入命令表', kit.commands.get('签到') === undefined)

  const ok = kit.registerCommand(defineCommand({ name: 'ping', run: () => 'pong' }))
  check('普通命令正常注册', ok.ok === true)

  const replies = []
  const takeover = await kit.feed({ scope: 'group', openid: 'G1', msgId: 'M1', content: '!ping', reply: (t) => replies.push(t) })
  check('!命令 被接管并回复 pong', takeover === true && replies.join('') === 'pong')

  const notMine = await kit.feed({ scope: 'group', openid: 'G1', msgId: 'M2', content: '签到', reply: (t) => replies.push(t) })
  check('qq-free 的中文指令不被 kit 抢', notMine === false)

  const slash = await kit.feed({ scope: 'group', openid: 'G1', msgId: 'M3', content: '/ping', reply: (t) => replies.push(t) })
  check('/前缀 不被 kit 抢（留给 qq-free）', slash === false)

  const unknown = await kit.feed({ scope: 'group', openid: 'G1', msgId: 'M4', content: '!nope', reply: (t) => replies.push(t) })
  check('未知命令不抢答，交回 qq-free', unknown === false && replies.length === 1)
}

/* ── 3. 插件加载、隔离与容错 ───────────────────────────────────────────── */
{
  const kitDir = join(root, 'plugins')
  mkdirSync(kitDir, { recursive: true })
  writeFileSync(join(kitDir, 'good.mjs'), `
export default {
  name: 'demo-good',
  apply(ctx, config) {
    ctx.commands.register({ name: 'kit-hello', run: () => \`hello \${config.who ?? 'world'}\` })
    ctx.effect(() => { globalThis.__kitCleaned = true })
    ctx.storage.set('loaded', true)
  },
}
`)
  writeFileSync(join(kitDir, 'conflict.mjs'), `
export default {
  name: 'demo-conflict',
  apply(ctx) { ctx.commands.register({ name: '今日运势', run: () => '抢到了' }) },
}
`)
  writeFileSync(join(kitDir, 'broken.mjs'), `export default { name: 'demo-broken' }`)

  const kit = createKit({ cwd: root, dataDir, commandPrefix: '!', logger: silent })
  const result = await kit.loadPlugins([
    { package: join(kitDir, 'good.mjs'), options: { who: 'YG' } },
    join(kitDir, 'conflict.mjs'),
    join(kitDir, 'broken.mjs'),
    join(kitDir, 'not-exist.mjs'),
  ])
  check('正常插件载入成功', kit.status().plugins.some((p) => p.name === 'demo-good'))
  check('坏插件 / 缺失插件只跳过，不拖垮宿主', result.skipped >= 2, JSON.stringify(kit.status().skipped))
  check('插件里注册的保留词同样被拦', kit.commands.get('今日运势') === undefined)

  const replies = []
  await kit.feed({ scope: 'c2c', openid: 'U1', msgId: 'M9', content: '!kit-hello', reply: (t) => replies.push(t) })
  check('插件命令带自定义配置生效', replies.join('') === 'hello YG', replies.join(''))

  await kit.stop()
  check('stop 触发插件清理', globalThis.__kitCleaned === true)
  check('stop 后状态复位', kit.status().started === false)
}

/* ── 4. 中间件顺序：命令永远在最后，插件中间件能先拦 ────────────────────── */
{
  const kit = createKit({ cwd: root, dataDir, commandPrefix: '!', logger: silent })
  kit.registerCommand(defineCommand({ name: 'blocked', run: () => '不该出现' }))
  kit.middleware.use(async (context, next) => {
    if (String(context.message.content).includes('拦截')) {
      context.stop('plugin-veto')
      await context.reply('插件先拦下了')
      return
    }
    await next()
  })

  const replies = []
  const takeover = await kit.feed({ scope: 'group', openid: 'G2', msgId: 'M10', content: '!blocked 拦截', reply: (t) => replies.push(t) })
  check('插件中间件先于命令执行', takeover === true && replies.join('') === '插件先拦下了', replies.join(''))

  const normal = []
  await kit.feed({ scope: 'group', openid: 'G2', msgId: 'M11', content: '!blocked', reply: (t) => normal.push(t) })
  check('中间件放行后命令照常执行', normal.join('') === '不该出现')
}

/* ── 5. 宿主隔离：不建连接、不碰 qq-free 文件 ─────────────────────────── */
{
  const kit = createKit({ cwd: root, dataDir, logger: silent })
  const status = kit.status()
  check('影子网关模式（不另开 WebSocket）', status.mode === 'shadow-gateway')
  check('虚拟 bot 明确标记', kit.bot.virtual === true)
  let threw = false
  try { await kit.bot.sendChannelMessage('c', 'x') } catch { threw = true }
  check('未接入的能力明确报错而不是静默', threw)
  check('存储落在独立数据目录', status.dataDir === dataDir)
}

/* ── 6. 保留词清单覆盖 qq-free 的真实指令 ─────────────────────────────── */
{
  for (const name of ['签到', '打卡', '今日运势', '群信息', '禁言', '踢人', '添加代管', '同意']) {
    check(`保留词包含「${name}」`, RESERVED_COMMAND_NAMES.has(name))
  }
}

rmSync(root, { recursive: true, force: true })
console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`)
process.exitCode = failures === 0 ? 0 : 1

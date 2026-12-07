/**
 * qqbot-kit 兼容层（零依赖嵌入版）。
 *
 * 目标：把 [qqbot-kit](https://github.com/qitry/qqbot-kit)（QQ 官方机器人第三方框架与 CLI）
 * 的插件 / 命令 / 中间件 / 存储 / 事件模型嵌进本插件，**且不与 qq-free 现有功能冲突**。
 *
 * 关键决策——为什么是「影子网关」而不是直接跑 qqbot-kit 的 App：
 * 1. 官方同一个 AppID 同时只能有一个稳定的消息接收方。qq-free 已经用 channel.js 直连网关，
 *    再让 qqbot-kit 的 @tencent-connect/qqbot-nodejs 连一次，两边会互相踢线、抢事件。
 *    所以这里不建任何连接：bot 是**虚拟 bot**，事件由 qq-free 的 channel 喂进来，发送复用 qq-free 的接口。
 * 2. 命令命名空间隔离：qqbot-kit 默认前缀 `/`，会和 qq-free 的中文指令、`/` 斜杠指令撞车。
 *    这里默认前缀 `!`，并且**保留词一律拒绝注册**（见 RESERVED_COMMAND_NAMES）。
 * 3. 中间件默认只留 errorHandler（preset: minimal）：去重、@ 门槛、并发队列全部交给 qq-free，
 *    否则两条链会双重拦截、双重回复。
 * 4. 存储落在 `DATA_DIR/qqbot-kit/`，不碰 qq-free 的 config.json / state.json / qa.json。
 * 5. 端口不抢：健康检查默认关闭，启用也只绑 127.0.0.1 且与 qq-free 的 webPort / 转发端口做冲突检测。
 *
 * 兼容的 qqbot-kit API（0.1.2）：definePlugin / defineCommand / CommandRegistry / EventBus /
 * Container / createStorage / middleware preset / qqbot.lock.json 形状的清单。
 * 插件清单格式与 qqbot-kit 相同（`qqbot.plugins.json` 的 plugins 数组），因此生态插件可直接投放。
 *
 * @module @local/dsh-qq-free/qqbot-kit
 */

import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** 对齐的 qqbot-kit core 版本（写进状态页，便于排查插件 core 兼容性）。 */
export const KIT_VERSION = '0.1.2'

/**
 * qq-free 已经占用的群指令词。qqbot-kit 侧的命令只要同名（不含前缀）就拒绝注册，
 * 避免「!签到」「/今日运势」这类调用被两边同时抢。
 */
export const RESERVED_COMMAND_NAMES = new Set([
  '签到', '打卡',
  '今日运势', '今日运程', '抽运势',
  '群信息', '获取群信息',
  '同意', '通过', '拒绝', '不同意',
  '禁言', '解禁', '解除禁言', '踢人', '踢出', '移出',
  '添加代管', '取消代管', '代管列表',
  '帮助', 'help',
])

const MAX_EVENT_HISTORY = 200

/* ────────────────────────────── 基础件 ────────────────────────────── */

/** 依赖注入容器（与 qqbot-kit 的 token/Container 同形状，够插件用）。 */
export function token(id) {
  return { id }
}

export const CORE_SERVICES = {
  app: token('qqbot.app'),
  logger: token('qqbot.logger'),
  config: token('qqbot.config'),
  events: token('qqbot.events'),
  commands: token('qqbot.commands'),
  storage: token('qqbot.storage'),
  container: token('qqbot.container'),
}

export class Container {
  constructor(parent) {
    this.parent = parent
    this.registrations = new Map()
    this.scopedInstances = new Map()
  }

  register(tok, factory, lifetime = 'singleton') {
    this.registrations.set(tok.id, { tok, factory, lifetime })
    return this
  }

  value(tok, value) {
    this.registrations.set(tok.id, { tok, factory: () => value, lifetime: 'singleton', instance: value })
    return this
  }

  has(tok) {
    return this.registrations.has(tok.id) || (this.parent?.has(tok) ?? false)
  }

  async resolve(tok) {
    const registration = this.find(tok)
    if (!registration) throw new Error(`Service not registered: ${String(tok.id)}`)
    if (registration.lifetime === 'singleton') {
      if (registration.instance === undefined) registration.instance = await registration.factory(this)
      return registration.instance
    }
    if (registration.lifetime === 'scoped') {
      if (this.scopedInstances.has(tok.id)) return this.scopedInstances.get(tok.id)
      const instance = await registration.factory(this)
      this.scopedInstances.set(tok.id, instance)
      return instance
    }
    return registration.factory(this)
  }

  createScope() {
    return new Container(this)
  }

  find(tok) {
    return this.registrations.get(tok.id) ?? this.parent?.find(tok)
  }
}

/** 事件总线。emit 不抛：单个监听器炸掉不影响其它监听器。 */
export class EventBus {
  constructor() {
    this.handlers = new Map()
    this.history = []
  }

  on(name, handler) {
    if (!this.handlers.has(name)) this.handlers.set(name, new Set())
    this.handlers.get(name).add(handler)
    return () => this.off(name, handler)
  }

  off(name, handler) {
    this.handlers.get(name)?.delete(handler)
    return this
  }

  once(name, handler) {
    const dispose = this.on(name, async (payload) => {
      dispose()
      await handler(payload)
    })
    return dispose
  }

  async emit(name, payload) {
    const list = [...(this.handlers.get(name) ?? [])]
    if (this.history.length >= 0) {
      this.history.push({ name, at: new Date().toISOString() })
      if (this.history.length > MAX_EVENT_HISTORY) this.history.shift()
    }
    for (const handler of list) {
      try {
        await handler(payload)
      } catch {
        // 事件监听器的异常不外溢：qqbot-kit 侧同样是 best-effort
      }
    }
    return list.length
  }

  count(name) {
    return this.handlers.get(name)?.size ?? 0
  }
}

/** 内存 / 文件 KV，对齐 @tencent-connect/qqbot-nodejs 的 KVStore 形状。 */
class MemoryKVStore {
  constructor() {
    this.map = new Map()
  }
  async get(key) { return this.map.get(key) }
  async set(key, value) { this.map.set(key, value) }
  async delete(key) { return this.map.delete(key) }
  async has(key) { return this.map.has(key) }
  async keys() { return [...this.map.keys()] }
}

class FileKVStore {
  constructor({ dir, fileName }) {
    this.dir = dir
    this.file = join(dir, fileName)
    this.data = {}
    this.load()
  }

  load() {
    try {
      if (!existsSync(this.file)) return
      const parsed = JSON.parse(readFileSync(this.file, 'utf8'))
      this.data = parsed !== null && typeof parsed === 'object' ? parsed : {}
    } catch {
      this.data = {}
    }
  }

  flush() {
    try {
      mkdirSync(this.dir, { recursive: true })
      const tmp = `${this.file}.tmp`
      writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      renameSync(tmp, this.file)
      return true
    } catch {
      return false
    }
  }

  async get(key) { return this.data[key] }
  async set(key, value) { this.data[key] = value; this.flush() }
  async delete(key) {
    if (!(key in this.data)) return false
    delete this.data[key]
    this.flush()
    return true
  }
  async has(key) { return key in this.data }
  async keys() { return Object.keys(this.data) }
}

class ScopedKV {
  constructor(store, prefix) {
    this.store = store
    this.prefix = prefix
  }
  key(key) { return `${this.prefix}:${key}` }
  async get(key) { return this.store.get(this.key(key)) }
  async set(key, value) { return this.store.set(this.key(key), value) }
  async delete(key) { return this.store.delete(this.key(key)) }
  async has(key) { return this.store.has(this.key(key)) }
  async keys(prefix) {
    const base = `${this.prefix}:`
    const all = await this.store.keys()
    return all.filter((key) => key.startsWith(base)).map((key) => key.slice(base.length))
      .filter((key) => (prefix ? key.startsWith(prefix) : true))
  }
}

export function createStorage(config = {}, cwd = process.cwd()) {
  const driver = config.driver ?? 'file'
  const store = driver === 'memory'
    ? new MemoryKVStore()
    : new FileKVStore({ dir: resolve(cwd, config.dir ?? '.qqbot'), fileName: config.fileName ?? 'kv.json' })
  return {
    store,
    scope: (name) => new ScopedKV(store, `plugin:${name}`),
    flush: async () => { if (typeof store.flush === 'function') store.flush() },
  }
}

/* ────────────────────────────── 命令 ────────────────────────────── */

export function defineCommand(definition) {
  return definition
}

function normalizeCommandNames(definition) {
  return [
    ...(Array.isArray(definition.name) ? definition.name : [definition.name]),
    ...(definition.aliases ?? []),
  ].map((name) => String(name).trim().replace(/^[/!]+/, '')).filter(Boolean)
}

export class CommandRegistry {
  constructor() {
    this.commands = new Map()
  }

  register(definition) {
    const names = normalizeCommandNames(definition)
    if (names.length === 0) throw new Error('命令名不能为空')
    for (const name of names) {
      if (this.commands.has(name)) throw new Error(`命令重复注册：${name}`)
    }
    const entry = { definition, names }
    for (const name of names) this.commands.set(name, entry)
    return this
  }

  unregister(name) {
    const entry = this.commands.get(String(name))
    if (!entry) return false
    for (const key of entry.names) this.commands.delete(key)
    return true
  }

  get(name) {
    return this.commands.get(name)?.definition
  }

  list() {
    return [...new Set(this.commands.values())].map((entry) => entry.definition)
  }

  names() {
    return [...this.commands.keys()]
  }

  helpText(prefix = '!') {
    const lines = ['可用命令：']
    for (const command of this.list().filter((item) => !item.hidden)) {
      const names = Array.isArray(command.name) ? command.name : [command.name]
      const aliases = command.aliases?.length ? `（别名：${command.aliases.join(', ')}）` : ''
      const usage = command.usage ? ` ${command.usage}` : ''
      lines.push(`  ${prefix}${names[0]}${usage}  ${command.description ?? ''}${aliases}`.trimEnd())
    }
    lines.push(`使用 ${prefix}help <命令> 查看详情。`)
    return lines.join('\n')
  }

  commandHelp(name, prefix = '!') {
    const command = this.get(name)
    if (!command) return undefined
    const names = Array.isArray(command.name) ? command.name : [command.name]
    const lines = [
      `${prefix}${names[0]}${command.usage ? ` ${command.usage}` : ''}`,
      command.description ?? '',
    ]
    if (command.aliases?.length) lines.push(`别名：${command.aliases.join(', ')}`)
    return lines.filter(Boolean).join('\n')
  }
}

/** 极简 argv 解析：只吃 `--key value` / `--flag` / 位置参数。不引 yargs-parser。 */
function parseArgs(tokens) {
  const positional = []
  const options = {}
  for (let index = 0; index < tokens.length; index += 1) {
    const tokenText = tokens[index]
    if (tokenText.startsWith('--')) {
      const body = tokenText.slice(2)
      const eq = body.indexOf('=')
      if (eq > 0) {
        options[body.slice(0, eq)] = body.slice(eq + 1)
        continue
      }
      const next = tokens[index + 1]
      if (next !== undefined && !next.startsWith('--')) {
        options[body] = next
        index += 1
      } else {
        options[body] = true
      }
      continue
    }
    positional.push(tokenText)
  }
  return { positional, options }
}

/* ────────────────────────────── 插件加载 ────────────────────────────── */

export function definePlugin(definition) {
  if (!definition || typeof definition.apply !== 'function') {
    throw new TypeError('definePlugin 需要 apply(ctx, config) 函数')
  }
  return definition
}

function splitPackageSpec(spec) {
  if (spec.startsWith('@')) {
    const at = spec.indexOf('@', 1)
    return at > 0 ? { name: spec.slice(0, at), range: spec.slice(at + 1) } : { name: spec }
  }
  const at = spec.indexOf('@')
  return at > 0 ? { name: spec.slice(0, at), range: spec.slice(at + 1) } : { name: spec }
}

function isLocalSpec(spec) {
  return spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('file:')
}

/* ────────────────────────────── 宿主 ────────────────────────────── */

/**
 * 创建 qqbot-kit 宿主。
 *
 * @param {object} options
 * @param {string} options.cwd            解析本地插件路径的基准目录
 * @param {string} options.dataDir        存储目录（建议 DATA_DIR/qqbot-kit）
 * @param {string} options.commandPrefix  命令前缀，默认 `!`
 * @param {object} options.logger         复用 qq-free 的 logger
 * @param {(target: object, text: string, meta?: object) => Promise<any>} options.sendText 主动发送
 * @param {(payload: object) => Promise<any>} options.replyTo 被动回复（带 msg_id）
 * @param {(message: object) => boolean} [options.shouldIntercept]  额外的接管判断
 */
export function createKit(options = {}) {
  const cwd = options.cwd ?? process.cwd()
  const dataDir = options.dataDir ?? join(cwd, '.qqbot')
  const commandPrefix = String(options.commandPrefix ?? '!')
  const logger = options.logger ?? console
  const sendTextImpl = options.sendText
  const replyImpl = options.replyTo
  const store = createStorage({ driver: 'file', dir: dataDir, fileName: 'kv.json' }, cwd)

  const events = new EventBus()
  const commands = new CommandRegistry()
  const container = new Container()
  const middlewares = []
  const cleanups = []
  const loaded = []
  const skipped = []
  const stats = {
    started: false,
    messages: 0,
    intercepted: 0,
    replies: 0,
    errors: 0,
    lastEventAt: null,
    lastError: '',
  }

  /** 虚拟 bot：只提供 qqbot-kit 插件会用到的那部分表面，绝不建网关连接。 */
  const bot = {
    accountId: 'qq-free-shadow',
    alias: 'qq-free',
    virtual: true,
    use(middleware) {
      if (typeof middleware === 'function') middlewares.push(middleware)
      return bot
    },
    on(name, handler) {
      return events.on(`bot:${name}`, handler)
    },
    off(name, handler) {
      events.off(`bot:${name}`, handler)
      return bot
    },
    async sendText(target, content, sendOptions = {}) {
      if (typeof sendTextImpl !== 'function') throw new Error('qqbot-kit: sendText 未接入')
      return sendTextImpl(target, content, sendOptions)
    },
    async sendChannelMessage() {
      throw new Error('qqbot-kit: 频道消息未接入（qq-free 只处理群聊与私聊）')
    },
    async sendDmMessage() {
      throw new Error('qqbot-kit: 频道私信未接入')
    },
    openStream({ target } = {}) {
      let buffer = ''
      return {
        write(chunk) { buffer += String(chunk ?? '') },
        async end() {
          if (buffer.length > 0 && typeof sendTextImpl === 'function') {
            await sendTextImpl(target, buffer, { kind: 'kit-stream' })
          }
          return { content: buffer }
        },
        abort() { buffer = '' },
      }
    },
    async start() { return bot },
    async stop() { return bot },
  }

  const app = {
    cwd,
    virtual: true,
    bot,
    events,
    commands,
    container,
    storage: store,
    middleware: {
      use: (middleware) => { if (typeof middleware === 'function') middlewares.push(middleware) },
      list: () => [...middlewares],
    },
    bots: [{ config: { alias: 'qq-free', appId: '' }, bot, ready: true }],
    use(middleware) {
      if (typeof middleware === 'function') middlewares.push(middleware)
      return app
    },
    command(definition) {
      commands.register(definition)
      return app
    },
    getBot() {
      return app.bots[0]
    },
  }

  for (const [name, value] of [
    ['app', app], ['logger', logger], ['events', events], ['commands', commands],
    ['storage', store], ['container', container], ['bot', bot],
  ]) {
    container.value(token(name), value)
  }
  container.value(CORE_SERVICES.app, app)
  container.value(CORE_SERVICES.logger, logger)
  container.value(CORE_SERVICES.events, events)
  container.value(CORE_SERVICES.commands, commands)
  container.value(CORE_SERVICES.storage, store)
  container.value(CORE_SERVICES.container, container)

  /* ── 命令保留词检查：撞 qq-free 中文指令的直接拒绝注册 ── */
  function registerCommand(definition) {
    const names = normalizeCommandNames(definition)
    const conflict = names.find((name) => RESERVED_COMMAND_NAMES.has(name))
    if (conflict) {
      const message = `命令「${conflict}」与 qq-free 内置指令同名，已跳过注册`
      stats.lastError = message
      logger.warn(`qqbot-kit: ${message}`)
      return { ok: false, skipped: true, reason: 'reserved', name: conflict }
    }
    commands.register(definition)
    return { ok: true }
  }

  /* ── 插件解析：本地路径 → 直接 import；npm 包名 → 解析不动就跳过（不拖垮 qq-free） ── */
  async function resolveEntry(entry) {
    const normalized = typeof entry === 'string' ? { package: entry } : entry
    const spec = String(normalized.package ?? '').trim()
    if (spec.length === 0) throw new Error('插件条目缺少 package 字段')
    const packageName = splitPackageSpec(spec).name

    if (isLocalSpec(spec)) {
      const bare = spec.startsWith('file:') ? spec.slice('file:'.length) : spec
      let absolute = isAbsolute(bare) ? bare : resolve(cwd, bare)
      if (existsSync(absolute) && existsSync(join(absolute, 'package.json'))) {
        try {
          const pkg = JSON.parse(readFileSync(join(absolute, 'package.json'), 'utf8'))
          const main = typeof pkg.exports === 'string' ? pkg.exports : (pkg.main ?? pkg.module)
          if (main) absolute = resolve(absolute, main)
          else if (existsSync(join(absolute, 'index.js'))) absolute = join(absolute, 'index.js')
        } catch {
          // package.json 坏了就按目录入口猜
          if (existsSync(join(absolute, 'index.js'))) absolute = join(absolute, 'index.js')
        }
      }
      return { name: packageName, path: absolute, options: normalized.options ?? {} }
    }

    const require = createRequire(join(cwd, 'package.json'))
    try {
      const resolved = require.resolve(spec)
      return { name: packageName, path: resolved, options: normalized.options ?? {} }
    } catch (error) {
      throw new Error(`插件 ${spec} 未安装或无法解析：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  function createPluginContext(name, config) {
    return {
      app,
      bot,
      container,
      logger: typeof logger.child === 'function' ? logger.child({ plugin: name }) : logger,
      config,
      commands: {
        register: (definition) => registerCommand(definition),
      },
      middleware: app.middleware,
      events,
      storage: store.scope(name),
      effect: (cleanup) => { if (typeof cleanup === 'function') cleanups.push(cleanup) },
      provide: (service, value) => { container.value(token(service), value) },
      resolve: (service) => container.resolve(token(service)),
      kit: {
        version: KIT_VERSION,
        prefix: commandPrefix,
        defineCommand,
        definePlugin,
      },
    }
  }

  async function loadPlugin(entry) {
    const info = await resolveEntry(entry)
    if (!existsSync(info.path)) throw new Error(`插件入口不存在：${info.path}`)
    const module = await import(pathToFileURL(info.path).href)
    const definition = module?.default ?? module
    if (!definition || typeof definition.apply !== 'function') {
      throw new Error(`插件 ${info.name} 没有导出 definePlugin 对象（需要 apply(ctx, config)）`)
    }
    const name = String(definition.name || info.name)
    const ctx = createPluginContext(name, info.options)
    await definition.apply(ctx, info.options)
    loaded.push({ name, path: info.path, definition, context: ctx })
    return { name, ok: true }
  }

  async function loadPlugins(entries = []) {
    for (const entry of entries) {
      try {
        await loadPlugin(entry)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        stats.lastError = message
        skipped.push({ entry: typeof entry === 'string' ? entry : entry?.package, reason: message })
        logger.warn(`qqbot-kit: 插件加载失败已跳过 ${typeof entry === 'string' ? entry : entry?.package}：${message}`)
      }
    }
    return { loaded: loaded.length, skipped: skipped.length }
  }

  /* ── 中间件洋葱链 ── */
  async function runMiddleware(message, finalHandler) {
    let index = -1
    const state = { stopped: false, reason: '' }
    const context = buildMiddleContext(message, state)
    const dispatch = async (position) => {
      if (position <= index) throw new Error('中间件重复调用 next()')
      index = position
      const middleware = middlewares[position]
      if (!middleware) {
        await finalHandler()
        return
      }
      await middleware(context, () => dispatch(position + 1))
    }
    await dispatch(0)
    return state
  }

  function buildMiddleContext(message, state) {
    return {
      message,
      state: (message.state ??= {}),
      stop: (reason) => { state.stopped = true; message.state.stopped = true; state.reason = String(reason ?? '') },
      reply: async (content) => {
        stats.replies += 1
        return deliver(message, content)
      },
      send: async (content, target) => {
        stats.replies += 1
        return bot.sendText(target ?? message.replyTarget, content, { kind: 'kit-command' })
      },
    }
  }

  async function deliver(message, content) {
    const text = String(content ?? '')
    if (text.length === 0) return undefined
    // 首选通道自带的被动回复（带 msg_id，不占主动消息额度）
    const inlineReply = message.raw?.reply
    if (typeof inlineReply === 'function') {
      try {
        return await inlineReply(text)
      } catch (error) {
        stats.errors += 1
        stats.lastError = error instanceof Error ? error.message : String(error)
        logger.warn(`qqbot-kit: 被动回复失败，改走主动发送：${stats.lastError}`)
      }
    }
    if (typeof replyImpl === 'function') {
      try {
        return await replyImpl({
          scope: message.kind,
          openid: message.targetId,
          msgId: message.messageId,
          text,
        })
      } catch (error) {
        stats.errors += 1
        stats.lastError = error instanceof Error ? error.message : String(error)
      }
    }
    if (typeof sendTextImpl === 'function') {
      return sendTextImpl(message.replyTarget, text, { kind: 'kit-command' })
    }
    return undefined
  }

  /* ── 命令中间件：等价于 qqbot-kit 的 createCommandMiddleware ── */
  // 签名与 qqbot-kit 一致：第一个参数是 middleware context（含 .message），第二个是 next。
  async function commandMiddleware(context, next) {
    const message = context?.message ?? context
    const trimmed = String(message?.content ?? '').trim()
    if (!trimmed.startsWith(commandPrefix)) {
      await next()
      return
    }
    const rest = trimmed.slice(commandPrefix.length).trim()
    const [rawName, ...tokens] = rest.split(/\s+/)
    if (!rawName) {
      await next()
      return
    }
    if (rawName === 'help') {
      const topic = tokens[0]
      await deliver(message, topic ? (commands.commandHelp(topic, commandPrefix) ?? `未找到命令：${topic}`) : commands.helpText(commandPrefix))
      message.stop('help')
      stats.intercepted += 1
      return
    }
    const command = commands.get(rawName)
    if (!command) {
      // 不抢答未知命令：留给 qq-free（它可能有自己的 `/` 处理）
      await next()
      return
    }
    const parsed = parseArgs(tokens)
    const commandContext = {
      bot,
      app,
      message,
      replyTarget: message.replyTarget,
      args: parsed.positional,
      options: parsed.options,
      rawArgs: tokens,
      command: { name: rawName, args: tokens, raw: rest },
      state: message.state ?? {},
      logger,
      storage: store.scope(`command:${rawName}`),
      services: container,
      reply: (content) => deliver(message, content),
      send: (content, target) => bot.sendText(target ?? message.replyTarget, content),
      stream: () => bot.openStream({ target: message.replyTarget }),
    }
    if (typeof command.authorize === 'function') {
      const allowed = await command.authorize(commandContext)
      if (allowed !== true) {
        await deliver(message, typeof allowed === 'string' ? allowed : '无权限执行此命令。')
        message.stop('unauthorized')
        stats.intercepted += 1
        return
      }
    }
    message.stop('command')
    stats.intercepted += 1
    try {
      const result = await command.run(commandContext)
      if (typeof result === 'string' && result.length > 0) await deliver(message, result)
      else if (result && result.kind === 'text') await deliver(message, result.content)
    } catch (error) {
      stats.errors += 1
      const text = error instanceof Error ? error.message : String(error)
      stats.lastError = text
      logger.warn(`qqbot-kit: 命令 ${rawName} 执行失败：${text}`)
      await deliver(message, `命令执行失败：${text}`)
    }
  }

  // 命令中间件永远排在最后：插件的中间件先有机会拦截
  function ensureCommandTail() {
    const index = middlewares.indexOf(commandMiddleware)
    if (index >= 0 && index !== middlewares.length - 1) {
      middlewares.splice(index, 1)
      middlewares.push(commandMiddleware)
    } else if (index < 0) {
      middlewares.push(commandMiddleware)
    }
  }

  /**
   * 入站：qq-free 的 channel 把每条有效消息都喂进来。
   * 返回 true 表示「这次由 kit 接管，qq-free 不要再处理」。
   */
  async function feed(payload = {}) {
    stats.messages += 1
    stats.lastEventAt = new Date().toISOString()
    const message = {
      kind: payload.scope === 'c2c' ? 'c2c' : 'group',
      content: String(payload.content ?? ''),
      messageId: String(payload.msgId ?? ''),
      senderId: String(payload.senderId ?? ''),
      senderName: String(payload.senderName ?? ''),
      targetId: String(payload.openid ?? ''),
      replyTarget: payload.replyTarget ?? null,
      state: {},
      raw: payload,
      stop(reason) { this.state.stopped = true; this.state.reason = String(reason ?? '') },
    }

    // 观察者事件：插件可以监听全部消息（欢迎语、统计之类），不拦截
    await events.emit('bot:message', { app, bot, message, ctx: null })

    ensureCommandTail()
    let state
    try {
      state = await runMiddleware(message, async () => {})
    } catch (error) {
      stats.errors += 1
      const text = error instanceof Error ? error.message : String(error)
      stats.lastError = text
      logger.warn(`qqbot-kit: 消息处理失败：${text}`)
      return false
    }
    const intercepted = state.stopped || message.state?.stopped === true
    if (intercepted) return true
    if (typeof options.shouldIntercept === 'function') {
      try {
        return options.shouldIntercept(message) === true
      } catch {
        return false
      }
    }
    return false
  }

  async function start() {
    if (stats.started) return kitStatus()
    stats.started = true
    for (const plugin of loaded) {
      try {
        if (typeof plugin.definition.onReady === 'function') await plugin.definition.onReady(plugin.context)
      } catch (error) {
        stats.errors += 1
        const text = error instanceof Error ? error.message : String(error)
        stats.lastError = text
        logger.warn(`qqbot-kit: 插件 ${plugin.name} onReady 失败：${text}`)
      }
    }
    return kitStatus()
  }

  async function stop() {
    for (const plugin of [...loaded].reverse()) {
      try {
        if (typeof plugin.definition.onStop === 'function') await plugin.definition.onStop(plugin.context)
      } catch (error) {
        logger.warn(`qqbot-kit: 插件 ${plugin.name} onStop 失败：${error instanceof Error ? error.message : String(error)}`)
      }
    }
    for (const cleanup of cleanups.reverse()) {
      try { await cleanup() } catch { /* 清理失败不影响退出 */ }
    }
    cleanups.length = 0
    await store.flush()
    stats.started = false
    return kitStatus()
  }

  function kitStatus() {
    return {
      version: KIT_VERSION,
      mode: 'shadow-gateway',
      prefix: commandPrefix,
      started: stats.started,
      dataDir,
      commands: commands.names(),
      commandCount: commands.list().length,
      plugins: loaded.map((plugin) => ({ name: plugin.name, path: plugin.path })),
      skipped,
      middlewares: middlewares.length,
      messages: stats.messages,
      intercepted: stats.intercepted,
      replies: stats.replies,
      errors: stats.errors,
      lastEventAt: stats.lastEventAt,
      lastError: stats.lastError,
    }
  }

  const kit = {
    app,
    bot,
    events,
    commands,
    container,
    storage: store,
    version: KIT_VERSION,
    prefix: commandPrefix,
    dataDir,
    defineCommand,
    definePlugin,
    registerCommand,
    loadPlugins,
    feed,
    start,
    stop,
    middleware: app.middleware,
    status: kitStatus,
  }

  return kit
}

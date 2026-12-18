/**
 * 远程自由发言网页：一个独立的小 HTTP 服务，手机/外网浏览器打开后用
 * token 登录即可控制机器人发言（文字 / @成员 / DeepSeek 生成 / 媒体）。
 *
 * 只依赖 node 内置模块；鉴权用配置里的 webToken。
 *
 * @module @local/dsh-qq-free/remote
 */

import { createServer } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const MAX_BODY = 10 * 1024 * 1024

function tokenMatches(expected, supplied) {
  if (typeof expected !== 'string' || expected.length === 0) return false
  if (typeof supplied !== 'string' || supplied.length !== expected.length) return false
  try {
    return timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))
  } catch {
    return false
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (size === 0) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new Error('请求体不是 JSON'))
      }
    })
    req.on('error', reject)
  })
}

function json(res, status, body) {
  const raw = Buffer.from(JSON.stringify(body), 'utf8')
  const accept = String(res.req?.headers['accept-encoding'] ?? '')
  const compressed = raw.length > 1024 && /\bgzip\b/.test(accept)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...(compressed ? { 'content-encoding': 'gzip', vary: 'Accept-Encoding' } : {}),
  })
  res.end(compressed ? gzipSync(raw, { level: 6 }) : raw)
}

// 页面 HTML 是固定字符串（主网页 12 万字符、分群网页 4 万字符），每次请求都现算 sha1 + gzip
// 在手机上没必要；按内容缓存压缩结果，页面升级后内容变了自然换新缓存。
const htmlCache = new Map()
function html(req, res, status, body, cacheable = true) {
  let cached = htmlCache.get(body)
  if (cached === undefined) {
    const raw = Buffer.from(body, 'utf8')
    cached = {
      raw,
      etag: `"${createHash('sha1').update(raw).digest('hex')}"`,
      gzip: gzipSync(raw, { level: 6 }),
    }
    if (htmlCache.size >= 8) htmlCache.clear()
    htmlCache.set(body, cached)
  }
  // 页面内容会随插件升级变化，用 no-cache + ETag：每次都回源校验，变了就立刻生效
  const cacheControl = cacheable ? 'no-cache' : 'no-store'
  if (cacheable && req.headers['if-none-match'] === cached.etag) {
    res.writeHead(304, { etag: cached.etag, 'cache-control': cacheControl })
    res.end()
    return
  }
  const accept = String(req.headers['accept-encoding'] ?? '')
  const compressed = /\bgzip\b/.test(accept)
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': cacheControl,
    etag: cached.etag,
    vary: 'Accept-Encoding',
    ...(compressed ? { 'content-encoding': 'gzip' } : {}),
  })
  res.end(compressed ? cached.gzip : cached.raw)
}

import { REMOTE_PAGE } from './remote-page.js'
import { renderGroupPage } from './group-page.js'

export function createRemoteServer({ getConfig, sendTargets, composeLine, sendMediaTargets, snapshot, api, qaEntries, groupPage, checkinImage, assets, accounts, resolveAccount, activeAccount, resolveGroupPageOwner, logger }) {
  let server = null
  let boundPort = null
  let lastError = ''
  let requestCount = 0

  /** 按请求头 x-qqf-account / 查询参数 account 选账号；默认主账号。 */
  function pickRuntime(req, url) {
    const requested = String(req.headers['x-qqf-account'] ?? url.searchParams.get('account') ?? '').trim() || 'main'
    const runtime = typeof resolveAccount === 'function' ? resolveAccount(requested) : null
    return runtime !== null && typeof runtime === 'object' ? runtime : null
  }

  /** 主网页要展示的状态：主账号的全量数据（所有账号共享同一份），叠加当前选中账号的运行状态。 */
  function accountState(runtime) {
    const base = pageState()
    const selected = runtime !== null && typeof runtime.snapshot === 'function' ? runtime.snapshot() : null
    if (selected !== null && selected.account && selected.account.id !== 'main') {
      base.account = selected.account
      base.credential = selected.credential
      base.chat = selected.chat
      base.napcat = selected.napcat
      base.oneBotStatus = selected.oneBotStatus
      base.dataDir = selected.dataDir
      if (base.remote && selected.remote) {
        base.remote = { ...base.remote, ...selected.remote, port: base.remote.port, token: base.remote.token, urls: base.remote.urls }
      }
    }
    base.accounts = typeof accounts === 'function' ? accounts() : []
    base.activeAccount = typeof activeAccount === 'function' ? activeAccount() : 'main'
    return base
  }

  /** 分群网页 token 归属（主账号优先，其次额外账号）。 */
  function groupPageOwner(token) {
    if (typeof resolveGroupPageOwner === 'function') {
      try {
        const owner = resolveGroupPageOwner(token)
        if (owner && owner.resolved) return owner
      } catch {
        // 回退到本账号
      }
    }
    const resolved = groupPage?.resolve ? groupPage.resolve(token) : { status: 'missing' }
    return { resolved, runtime: null }
  }

  function authorized(req) {
    const expected = String(getConfig().webToken || '')
    const header = String(req.headers.authorization || '')
    const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    const url = new URL(req.url ?? '/', 'http://localhost')
    const supplied = bearer || String(url.searchParams.get('token') ?? '')
    return tokenMatches(expected, supplied)
  }

  function fullState() {
    const state = snapshot()
    // 主网页 = 面板的全部功能：整份下发，字段和 `/qq-free/state` 完全一致，
    // 前端不用再猜「这个字段主网页有没有」。
    // qa 在面板里是统计；主网页问答库要条目列表，所以换成真正的条目数组，统计挪到 qaStats。
    // 必须走同步回调：api.qa() 是 async，直接 .list 会永远拿到 undefined。
    return {
      ...state,
      qa: typeof qaEntries === 'function' ? qaEntries() : [],
      qaStats: state.qa ?? null,
    }
  }

  // 主网页（remote-page.js）用不到的整块数据：成员 300 条、群屏蔽、违规事件、签到、OneBot 状态等，
  // 全量下发在手机走公网时白白多传 60KB+（压缩后也多近一半）。主网页只拿它真正渲染的字段；
  // DSH 面板仍走 /qq-free/state，拿完整快照，不受影响。
  const REMOTE_STATE_DROP = ['members', 'groupBlocks', 'featureBlocks', 'moderationEvents', 'checkins', 'oneBotStatus']
  function pageState() {
    const state = fullState()
    for (const key of REMOTE_STATE_DROP) delete state[key]
    return state
  }

  // OneBot 扫码登录卡片只关心 LLBot 自己的状态，不需要回传整份状态（那会让每次查询多传 150KB）。
  const LIGHT_API = new Set(['onebotLoginStatus', 'onebotQrcode', 'onebotQuickLogin', 'onebotCancelLogin'])

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      // 分群网页 token 也能直接拼在首页地址后面（?token=xxx），跳到对应分群网页，
      // 这样群友只要记住一个域名，输 token 就行，不用记 /g/ 路径。
      const queryToken = String(url.searchParams.get('token') ?? '').trim()
      if (queryToken.length > 0 && (typeof groupPage?.resolve === 'function' || typeof resolveGroupPageOwner === 'function')) {
        const resolved = groupPageOwner(queryToken).resolved
        if (resolved.status === 'ok') {
          res.writeHead(302, { location: `/g/${encodeURIComponent(queryToken)}`, 'cache-control': 'no-store' })
          res.end()
          return
        }
      }
      html(req, res, 200, REMOTE_PAGE)
      return
    }
    if (url.pathname.startsWith('/assets/')) {
      // 插件自带素材（赞助收款图等）：QQ 平台会来拉，不带 token，只放行白名单文件名
      const name = decodeURIComponent(url.pathname.slice('/assets/'.length))
      const file = typeof assets?.resolve === 'function' ? assets.resolve(name) : null
      if (file === null) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('not found')
        return
      }
      try {
        const buffer = readFileSync(file)
        const type = file.toLowerCase().endsWith('.png') ? 'image/png'
          : file.toLowerCase().endsWith('.svg') ? 'image/svg+xml'
            : file.toLowerCase().endsWith('.webp') ? 'image/webp'
              : file.toLowerCase().endsWith('.gif') ? 'image/gif' : 'image/jpeg'
        res.writeHead(200, {
          'content-type': type,
          'content-length': buffer.length,
          'cache-control': 'public, max-age=86400',
        })
        res.end(buffer)
      } catch {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('not found')
      }
      return
    }
    if (url.pathname.startsWith('/checkin/')) {
      // 签到配图：QQ 平台会来拉这张图，所以不带 token；只允许读 checkin 目录里存在的文件
      const name = decodeURIComponent(url.pathname.slice('/checkin/'.length))
      const file = typeof checkinImage?.resolve === 'function' ? checkinImage.resolve(name) : null
      if (file === null) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('not found')
        return
      }
      try {
        const buffer = readFileSync(file)
        const type = file.endsWith('.png') ? 'image/png'
          : file.endsWith('.webp') ? 'image/webp'
            : file.endsWith('.gif') ? 'image/gif' : 'image/jpeg'
        res.writeHead(200, {
          'content-type': type,
          'content-length': buffer.length,
          // 文件名是内容哈希，可以长期缓存
          'cache-control': 'public, max-age=31536000, immutable',
        })
        res.end(buffer)
      } catch {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('not found')
      }
      return
    }
    if (url.pathname.startsWith('/g/')) {
      const token = url.pathname.slice('/g/'.length)
      const resolved = groupPageOwner(token).resolved
      if (resolved.status !== 'ok') {
        const message = resolved.status === 'expired' ? '这个分群网页链接已过期。' : '分群网页不存在。'
        html(req, res, resolved.status === 'expired' ? 410 : 404, `<!doctype html><meta charset="utf-8"><title>分群网页</title><body style="font:16px system-ui;padding:40px">${message}</body>`, false)
        return
      }
      html(req, res, 200, renderGroupPage(token))
      return
    }
    if (url.pathname === '/gapi/state' || url.pathname === '/gapi/overview' || url.pathname === '/gapi/say' || url.pathname === '/gapi/action') {
      const token = String(url.searchParams.get('token') ?? '')
      const owner = groupPageOwner(token)
      const resolved = owner.resolved
      const pageApi = owner.runtime && owner.runtime.groupPage ? owner.runtime.groupPage : groupPage
      if (resolved.status !== 'ok') {
        json(res, resolved.status === 'expired' ? 410 : 401, { ok: false, error: resolved.status === 'expired' ? '链接已过期' : 'unauthorized' })
        return
      }
      if (url.pathname === '/gapi/state') {
        json(res, 200, {
          ok: true,
          group: resolved.page.group,
          permissions: resolved.page.permissions,
          expiresAt: resolved.page.expiresAt,
        })
        return
      }
      if (url.pathname === '/gapi/overview') {
        try {
          const overview = await pageApi.overview(token)
          json(res, 200, { ok: true, ...overview })
        } catch (error) {
          json(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
        return
      }
      if (req.method !== 'POST') {
        json(res, 405, { ok: false, error: 'method not allowed' })
        return
      }
      if (url.pathname === '/gapi/action') {
        const body = await readBody(req)
        try {
          const result = await pageApi.action(token, String(body.action ?? ''), body)
          json(res, 200, { ok: true, ...(result ?? {}) })
        } catch (error) {
          const status = Number(error?.statusCode) || 400
          json(res, status, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
        return
      }
      if (resolved.page.permissions?.say !== true) {
        json(res, 403, { ok: false, error: '你无权限' })
        return
      }
      const body = await readBody(req)
      const text = String(body.text ?? '')
      if (text.trim().length === 0) {
        json(res, 400, { ok: false, error: '消息不能为空' })
        return
      }
      const results = await pageApi.say(token, text, String(body.mention ?? '')).catch((error) => {
        logger.warn(`qq-free remote: 分群发言失败 ${error instanceof Error ? error.message : String(error)}`)
        json(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
        return null
      })
      if (results === null) return
      json(res, 200, { ok: true, results })
      return
    }
    if (!url.pathname.startsWith('/api/')) {
      json(res, 404, { ok: false, error: 'not found' })
      return
    }
    if (!authorized(req)) {
      json(res, 401, { ok: false, error: 'unauthorized' })
      return
    }
    requestCount += 1
    try {
      const runtime = pickRuntime(req, url)
      if (url.pathname === '/api/state' && req.method === 'GET') {
        // 主网页只拿它渲染需要的字段（页面精简版），面板走 /qq-free/state 拿完整快照。
        // 数据永远是主账号那一份（所有账号共享），只是运行状态换成当前选中的账号。
        json(res, 200, accountState(runtime))
        return
      }
      if (req.method !== 'POST') {
        json(res, 405, { ok: false, error: 'method not allowed' })
        return
      }
      const body = await readBody(req)
      const target = body.targetId || body.target || ''
      const sender = runtime !== null && typeof runtime.sendTargets === 'function' ? runtime : null
      if (url.pathname === '/api/send') {
        const text = String(body.text ?? '')
        if (text.trim().length === 0) throw new Error('消息不能为空')
        const results = await (sender ? sender.sendTargets(target, text, { kind: 'remote', mention: body.mention }) : sendTargets(target, text, { kind: 'remote', mention: body.mention }))
        json(res, 200, { ok: true, messageId: results[0]?.messageId ?? '', results })
        return
      }
      if (url.pathname === '/api/generate') {
        const generated = await (sender && typeof sender.composeLine === 'function' ? sender.composeLine(String(body.topic ?? '')) : composeLine(String(body.topic ?? '')))
        const results = await (sender ? sender.sendTargets(target, generated, { kind: 'remote-deepseek', mention: body.mention }) : sendTargets(target, generated, { kind: 'remote-deepseek', mention: body.mention }))
        json(res, 200, { ok: true, text: generated, messageId: results[0]?.messageId ?? '', results })
        return
      }
      if (url.pathname === '/api/media') {
        const options = { type: body.type, url: body.url, data: body.data, fileName: body.fileName }
        const caption = typeof body.caption === 'string' ? body.caption : ''
        const results = await (sender && typeof sender.sendMediaTargets === 'function'
          ? sender.sendMediaTargets(target, options, caption, body.mention)
          : sendMediaTargets(target, options, caption, body.mention))
        json(res, 200, { ok: true, messageId: results[0]?.messageId ?? '', results })
        return
      }
      const name = url.pathname.slice('/api/'.length)
      // 配置/群设置一律改主账号（共享配置，镜像到所有账号）；只有「立即自动发言」按当前选中账号发
      const actionApi = name === 'auto' && runtime !== null && runtime.remoteApi ? runtime.remoteApi : api
      if (actionApi && typeof actionApi[name] === 'function') {
        const result = await actionApi[name](body)
        // 轻量接口（OneBot 扫码登录等）不需要回传整份状态
        json(res, 200, LIGHT_API.has(name) ? { ok: true, ...(result ?? {}) } : { ok: true, ...(result ?? {}), state: accountState(runtime) })
        return
      }
      json(res, 404, { ok: false, error: 'not found' })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      lastError = message
      logger.warn(`qq-free remote: ${message}`)
      // 需要二次确认这类业务状态码要原样回给前端，不能一律 400
      const status = Number(error?.statusCode) || 400
      json(res, status, {
        ok: false,
        error: message,
        ...(error?.requiresConfirm === true ? { requiresConfirm: true } : {}),
      })
    }
  }

  return {
    start() {
      if (server !== null) return this.status()
      const config = getConfig()
      const port = Math.max(1024, Math.min(65535, Number(config.webPort) || 8788))
      lastError = ''
      server = createServer((req, res) => { void handle(req, res) })
      server.on('error', (error) => {
        lastError = error instanceof Error ? error.message : String(error)
        logger.warn(`qq-free remote: ${lastError}`)
        try { server?.close() } catch { /* ignore */ }
        server = null
        boundPort = null
      })
      server.listen(port, '0.0.0.0', () => {
        boundPort = port
        logger.info(`qq-free remote: http://0.0.0.0:${port}`)
      })
      return this.status()
    },
    stop() {
      if (server !== null) {
        try { server.close() } catch { /* ignore */ }
        try { server.closeAllConnections?.() } catch { /* ignore */ }
      }
      server = null
      boundPort = null
      return this.status()
    },
    status() {
      return {
        running: server !== null,
        port: boundPort,
        requests: requestCount,
        lastError,
      }
    },
  }
}

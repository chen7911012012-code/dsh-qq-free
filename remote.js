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
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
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

/** 读原始请求体（webhook 验签必须用原文，不能重新序列化 JSON）。 */
function readRawBody(req) {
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
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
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

// ── 外网实时日志页面（/logs?token=...）：轮询 /logs/data 增量拉取日志文件 ──────
const LOG_PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>QQ机器人实时日志</title>
<link rel="icon" href="data:,">
<style>
 :root{color-scheme:dark}
 *{box-sizing:border-box}
 body{margin:0;background:#0b0f15;color:#dbe4f0;font:14px/1.55 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
 header{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 12px;background:#111722ee;border-bottom:1px solid #232c3a;backdrop-filter:blur(6px)}
 h1{font-size:15px;margin:0;flex:1 1 auto}
 button{border:0;border-radius:8px;padding:7px 10px;background:#26324a;color:#dbe4f0;font:inherit;cursor:pointer}
 button.on{background:#2f6b46;color:#d1fae5}
 a{color:#8fb4ff;text-decoration:none;font-size:12px}
 #meta{width:100%;color:#7f8ba0;font-size:12px}
 pre{margin:0;padding:12px;font:12px/1.5 ui-monospace,Consolas,monospace;white-space:pre-wrap;word-break:break-word}
 #empty{color:#7f8ba0;padding:24px 12px}
</style></head>
<body>
<header>
  <h1>QQ群管机器人 · 实时日志</h1>
  <button id="follow" class="on">跟随最新</button>
  <button id="clear">清空显示</button>
  <a id="download" href="#">下载完整日志</a>
  <div id="meta">连接中…</div>
</header>
<pre id="log"></pre>
<div id="empty">暂无日志</div>
<script>
(function(){
  var q = new URLSearchParams(location.search)
  var token = q.get('token') || ''
  var logEl = document.getElementById('log')
  var emptyEl = document.getElementById('empty')
  var metaEl = document.getElementById('meta')
  var followBtn = document.getElementById('follow')
  var follow = true
  var offset = 0
  var timer = null
  document.getElementById('download').href = '/logs/download?token=' + encodeURIComponent(token)
  function setMeta(text){ metaEl.textContent = text }
  function append(text){
    if (!text) return
    logEl.textContent += text
    if (logEl.textContent.length > 400000) logEl.textContent = logEl.textContent.slice(-300000)
    emptyEl.style.display = logEl.textContent.length > 0 ? 'none' : 'block'
    if (follow) window.scrollTo(0, document.documentElement.scrollHeight)
  }
  function load(first){
    var url = '/logs/data?token=' + encodeURIComponent(token) + (first ? '&tail=300' : '&offset=' + offset)
    fetch(url, { cache: 'no-store' }).then(function(r){ return r.json() }).then(function(d){
      if (!d || d.ok !== true) { setMeta('读取失败：' + ((d && d.error) || '未知错误')); return }
      if (d.reset) { logEl.textContent = ''; offset = 0; load(true); return }
      offset = d.offset
      append(d.text || '')
      setMeta('文件 ' + (d.size || 0) + ' 字节 · ' + new Date().toLocaleTimeString('zh-CN', { hour12: false }) + ' 更新' + (d.updated ? ' · 最后写入 ' + d.updated : ''))
    }).catch(function(e){ setMeta('读取失败：' + (e && e.message ? e.message : e)) })
  }
  followBtn.onclick = function(){ follow = !follow; followBtn.className = follow ? 'on' : ''; if (follow) window.scrollTo(0, document.documentElement.scrollHeight) }
  document.getElementById('clear').onclick = function(){ logEl.textContent = ''; emptyEl.style.display = 'block' }
  window.addEventListener('scroll', function(){
    var nearBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 60
    if (!nearBottom) { follow = false; followBtn.className = '' }
  }, { passive: true })
  load(true)
  timer = setInterval(function(){ load(false) }, 1500)
  window.addEventListener('beforeunload', function(){ clearInterval(timer) })
})()
</script>
</body></html>`

export function createRemoteServer({ getConfig, sendTargets, composeLine, sendMediaTargets, snapshot, api, qaEntries, groupPage, checkinImage, assets, logger, webhook, logs }) {
  let server = null
  let boundPort = null
  let lastError = ''
  let requestCount = 0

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

  /** 读统一日志文件的尾部/增量（每次最多 512KB，避免一次读太大）。 */
  function readLogChunk({ offset = 0, tail = 0 } = {}) {
    const file = String(logs?.file ?? '')
    if (file.length === 0) return { ok: false, error: '日志文件未配置' }
    let stat
    try {
      stat = statSync(file)
    } catch {
      return { ok: true, size: 0, offset: 0, text: '', updated: '', reset: false }
    }
    const size = stat.size
    const maxBytes = 512 * 1024
    let start = 0
    let reset = false
    if (tail > 0) {
      start = Math.max(0, size - Math.min(maxBytes, tail * 200))
    } else if (offset > size) {
      // 日志被清空/轮转：从头重新读
      reset = true
      start = Math.max(0, size - Math.min(maxBytes, 64 * 1024))
    } else {
      start = Math.max(0, Number(offset) || 0)
      if (size - start > maxBytes) start = size - maxBytes
    }
    let text = ''
    try {
      const fd = openSync(file, 'r')
      try {
        const length = Math.max(0, Math.min(size - start, maxBytes))
        const buffer = Buffer.alloc(length)
        if (length > 0) readSync(fd, buffer, 0, length, start)
        text = buffer.toString('utf8')
      } finally {
        closeSync(fd)
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
    return {
      ok: true,
      size,
      offset: size,
      text,
      updated: stat.mtime ? new Date(stat.mtime).toLocaleString('zh-CN', { hour12: false }) : '',
      reset,
    }
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    // QQ 开放平台 Webhook 回调（不带 token）：平台验证回调地址用 op=13，事件推送要验签。
    // 公网 Funnel 的 /qqbot 前缀被独立应用占用（指向 18972），插件这边实际用 /webhook。
    if (req.method === 'POST' && (url.pathname === '/qqbot/webhook' || url.pathname === '/webhook')) {
      if (typeof webhook !== 'function') {
        json(res, 404, { ok: false, error: 'webhook not enabled' })
        return
      }
      try {
        const rawBody = await readRawBody(req)
        const result = await webhook(rawBody, req.headers)
        json(res, result.status, result.body)
      } catch (error) {
        logger.warn(`qq-free remote: webhook 处理失败 ${error instanceof Error ? error.message : String(error)}`)
        json(res, 500, { ok: false, error: 'webhook error' })
      }
      return
    }
    // 机器人实时日志（外网）：/logs 页面、/logs/data 增量数据、/logs/download 下载完整日志，都要 webToken
    if (url.pathname === '/logs' || url.pathname === '/logs/data' || url.pathname === '/logs/download') {
      const supplied = String(url.searchParams.get('token') ?? '')
      if (!tokenMatches(String(getConfig().webToken || ''), supplied)) {
        json(res, 401, { ok: false, error: 'unauthorized' })
        return
      }
      if (req.method !== 'GET') {
        json(res, 405, { ok: false, error: 'method not allowed' })
        return
      }
      if (url.pathname === '/logs') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        res.end(LOG_PAGE)
        return
      }
      if (url.pathname === '/logs/data') {
        const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0)
        const tail = Math.max(0, Math.min(2000, Number(url.searchParams.get('tail')) || 0))
        json(res, 200, readLogChunk({ offset, tail }))
        return
      }
      // 下载完整日志（最多最后 2MB）
      const file = String(logs?.file ?? '')
      try {
        const stat = statSync(file)
        const maxBytes = 2 * 1024 * 1024
        const start = Math.max(0, stat.size - maxBytes)
        const fd = openSync(file, 'r')
        let text = ''
        try {
          const length = Math.max(0, Math.min(stat.size - start, maxBytes))
          const buffer = Buffer.alloc(length)
          if (length > 0) readSync(fd, buffer, 0, length, start)
          text = buffer.toString('utf8')
        } finally {
          closeSync(fd)
        }
        res.writeHead(200, {
          'content-type': 'text/plain; charset=utf-8',
          'content-disposition': 'attachment; filename="qq-free.log"',
          'cache-control': 'no-store',
        })
        res.end(text)
      } catch (error) {
        json(res, 404, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
      return
    }
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      // 分群网页 token 也能直接拼在首页地址后面（?token=xxx），跳到对应分群网页，
      // 这样群友只要记住一个域名，输 token 就行，不用记 /g/ 路径。
      const queryToken = String(url.searchParams.get('token') ?? '').trim()
      if (queryToken.length > 0 && typeof groupPage?.resolve === 'function') {
        const resolved = groupPage.resolve(queryToken)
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
      const resolved = groupPage?.resolve ? groupPage.resolve(token) : { status: 'missing' }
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
      const resolved = groupPage?.resolve ? groupPage.resolve(token) : { status: 'missing' }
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
          const overview = await groupPage.overview(token)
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
          const result = await groupPage.action(token, String(body.action ?? ''), body)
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
      const results = await groupPage.say(token, text, String(body.mention ?? '')).catch((error) => {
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
      if (url.pathname === '/api/state' && req.method === 'GET') {
        // 主网页只拿它渲染需要的字段（页面精简版），面板走 /qq-free/state 拿完整快照。
        json(res, 200, pageState())
        return
      }
      if (req.method !== 'POST') {
        json(res, 405, { ok: false, error: 'method not allowed' })
        return
      }
      const body = await readBody(req)
      const target = body.targetId || body.target || ''
      if (url.pathname === '/api/send') {
        const text = String(body.text ?? '')
        if (text.trim().length === 0) throw new Error('消息不能为空')
        const results = await sendTargets(target, text, { kind: 'remote', mention: body.mention })
        json(res, 200, { ok: true, messageId: results[0]?.messageId ?? '', results })
        return
      }
      if (url.pathname === '/api/generate') {
        const generated = await composeLine(String(body.topic ?? ''))
        const results = await sendTargets(target, generated, { kind: 'remote-deepseek', mention: body.mention })
        json(res, 200, { ok: true, text: generated, messageId: results[0]?.messageId ?? '', results })
        return
      }
      if (url.pathname === '/api/media') {
        const results = await sendMediaTargets(
          target,
          { type: body.type, url: body.url, data: body.data, fileName: body.fileName },
          typeof body.caption === 'string' ? body.caption : '',
          body.mention,
        )
        json(res, 200, { ok: true, messageId: results[0]?.messageId ?? '', results })
        return
      }
      const name = url.pathname.slice('/api/'.length)
      if (api && typeof api[name] === 'function') {
        const result = await api[name](body)
        // 轻量接口（OneBot 扫码登录等）不需要回传整份状态
        json(res, 200, LIGHT_API.has(name) ? { ok: true, ...(result ?? {}) } : { ok: true, ...(result ?? {}), state: pageState() })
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

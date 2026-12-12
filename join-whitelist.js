/**
 * 名单链接自动同意入群：给一个链接，链接里放允许入群的 QQ 号（随时会更新）。
 *
 * 规则（每个群一份，互不影响）：
 *   - 链接内容里的 QQ 号 = 名单；申请人 QQ 号在名单里 → 自动同意入群；
 *   - 不在名单里 → 什么都不做，继续走原来的流程（问答 / 等级 / star / 转人工）；
 *   - 每次入群申请都拉一次最新名单（只做 2 秒合并），保证「链接改了马上生效」；
 *     另有后台定时预热，避免第一个申请人等太久；
 *   - 链接拉取失败时沿用上一次成功的名单，不会因为链接抽风把人挡在外面。
 *
 * 链接格式不挑：纯文本（每行一个 / 逗号空格分隔）、JSON 数组、JSON 对象、
 * HTML 页面都行，统一按「从文本里捞出 5–12 位数字」解析。
 *
 * 只依赖 node 内置 fetch。
 *
 * @module @local/dsh-qq-free/join-whitelist
 */

const FETCH_TIMEOUT_MS = 15_000
const MAX_BYTES = 2 * 1024 * 1024
/**
 * 同一个链接两次拉取之间的最小间隔。
 * 名单是「随时更新」的，所以每次入群申请都要拿最新的；
 * 但连续来一堆申请时不能把链接打成 ddos，2 秒内复用同一个结果。
 */
const MIN_REFRESH_GAP_MS = 2_000
/** 缓存里最多留多少个不同链接（群很多、链接又常改时防止无限增长） */
const MAX_CACHE_ENTRIES = 200

/**
 * 从任意文本里捞出 QQ 号。
 *
 * 严格规则（宁缺毋滥，绝不把别处的数字当 QQ 号）：
 *   1. QQ 号是 5–11 位数字（12 位已超出现行 QQ 号长度）。
 *   2. 前后不能紧挨数字或英文字母（避免从 20 位订单号 / 哈希里截一段）。
 *   3. 不能是「明显是别的编号」的数字：
 *      - 前后紧邻 . , 小数点、版本号（v1.2.3）、日期（2026-12-12）、时间（10:30）
 *      - 纯 13 位以上（手机号/身份证/时间戳）已被长度排除
 *      - 前面是 # / No. / 编号 / ID / 订单 等标注的编号
 *   4. 带前缀的（qq:123 / QQ号 123 / 用户123）是明确标注的 QQ 号，直接采纳。
 *   5. 如果文本里存在明确标注的 QQ 号，就只信标注过的那些，不再把裸数字当 QQ 号
 *      （例如一份表格里既有 QQ 又有工号，标了 QQ 的才认）。
 */
const QQ_MIN_LEN = 5
const QQ_MAX_LEN = 11
/** 明确标注 QQ 的写法：qq:123456 / QQ号：123456 / qq 123456 / 扣扣123456 */
const LABELED_QQ = /(?:qq|扣扣|企鹅号|腾讯qq)\s*(?:号|号码|是|为|[:：=#\-—\s])*\s*(\d{5,11})(?!\d)/gi
/** 明显不是 QQ 号的上下文：编号 / 订单 / 单号 / 工号 / 学号 / 手机 / 电话 */
const NOT_QQ_LABEL = /(?:编号|订单|单号|工号|学号|卡号|流水号|手机号?|电话|身份证)\s*[:：=#\-—]?\s*$/i

function isValidQQ(value) {
  const qq = String(value ?? '').trim()
  if (!/^\d+$/.test(qq)) return false
  if (qq.length < QQ_MIN_LEN || qq.length > QQ_MAX_LEN) return false
  // QQ 号不以 0 开头
  if (qq.startsWith('0')) return false
  return true
}

/** 判断某个数字在原文里的位置是否「像一个独立存在的 QQ 号」。 */
function looksLikeStandaloneNumber(text, start, end) {
  const before = text.slice(Math.max(0, start - 12), start)
  const after = text.slice(end, Math.min(text.length, end + 12))
  // 前后紧挨字母数字：是更长标识符的一部分
  if (/[A-Za-z0-9]/.test(text[start - 1] ?? '')) return false
  if (/[A-Za-z0-9]/.test(text[end] ?? '')) return false
  // 小数：前面或后面紧跟点（逗号是名单分隔符，不算）
  if (before.endsWith('.')) return false
  if (after.startsWith('.')) return false
  // 日期 2026-12-12 / 时间 10:30：前后都是 - 或 :
  if (/[-:：]$/.test(before) && /^[-:：]/.test(after)) return false
  // 连字符连接两个数字（2026-12-12 的片段）：排除
  if (/\d[-–—]$/.test(before) || /^[-–—]\d/.test(after)) return false
  // 前面是「编号/订单/工号/手机/电话」这类标注：不是 QQ 号
  if (NOT_QQ_LABEL.test(before)) return false
  // 前面是 # 或 No：通常是序号
  if (/(?:#|№)\s*$/.test(before)) return false
  return true
}

export function extractQQNumbers(input) {
  // 全角数字 / 全角标点先归一化，不然「１２３４５６７８９」这种会被漏掉
  const raw = String(input ?? '').normalize('NFKC')
  const found = new Set()

  // 先把 URL 的「路径段」标出来：路径里的数字是资源编号，不是 QQ 号
  // （查询串 ?qq=123456789 这种明确标了 qq 的仍然算）
  const urlRanges = []
  for (const hit of raw.matchAll(/https?:\/\/[^\s<>"'）)】\]]+/gi)) {
    const url = hit[0]
    const start = hit.index ?? 0
    const queryAt = url.search(/[?#]/)
    const pathEnd = queryAt === -1 ? url.length : queryAt
    // 域名本身（scheme://host）也不算
    const hostMatch = /^https?:\/\/[^/]*/i.exec(url)
    const hostEnd = hostMatch ? hostMatch[0].length : 0
    if (pathEnd > hostEnd) urlRanges.push([start + hostEnd, start + pathEnd])
  }
  const insideUrlPath = (index, length) => urlRanges.some(([from, to]) => index >= from && index + length <= to)

  const collectFromText = (value) => {
    const source = String(value ?? '')
    // 明确标注的 QQ 号：优先采纳
    for (const hit of source.matchAll(LABELED_QQ)) {
      if (isValidQQ(hit[1])) found.add(hit[1])
    }
    // 裸数字：要求上下文干净
    for (const hit of source.matchAll(/(?<![A-Za-z0-9])(\d{5,11})(?![A-Za-z0-9])/g)) {
      const qq = hit[1]
      if (!isValidQQ(qq)) continue
      const start = hit.index ?? 0
      if (insideUrlPath(start, qq.length)) continue
      if (!looksLikeStandaloneNumber(source, start, start + qq.length)) continue
      found.add(qq)
    }
  }

  // JSON（数组 / 对象 / 数组套对象）
  let parsed = null
  const text = raw.trim()
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
  }
  const collectFromValue = (node, depth) => {
    if (depth > 6 || node === null || node === undefined) return
    if (typeof node === 'number') {
      // 纯数字字段：只接受长度合法的整数（浮点数多半是别的数值）
      if (Number.isInteger(node) && isValidQQ(String(node))) found.add(String(node))
      return
    }
    if (typeof node === 'string') {
      const direct = node.trim()
      if (isValidQQ(direct)) { found.add(direct); return }
      collectFromText(direct)
      return
    }
    if (Array.isArray(node)) { for (const item of node) collectFromValue(item, depth + 1); return }
    if (typeof node === 'object') { for (const value of Object.values(node)) collectFromValue(value, depth + 1) }
  }

  if (parsed !== null) {
    collectFromValue(parsed, 0)
    // JSON 结构里没捞到就退回全文扫（有些名单是「JSON 里夹一段纯文本」）
    if (found.size === 0) collectFromText(raw)
  } else {
    collectFromText(raw)
  }
  return found
}

export function createJoinWhitelist({ getConfig, getRules, logger, fetchImpl }) {
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch
  /** 链接 → { numbers, fetchedAt, attemptedAt, ok, error }；按链接缓存，多个群共用同一个链接时不重复拉 */
  const cache = new Map()
  const inflight = new Map()
  let refreshCount = 0

  function intervalMinutes() {
    const value = typeof getConfig === 'function' ? getConfig() : {}
    return Math.max(1, Math.min(1440, Number(value?.joinWhitelistIntervalMinutes) || 5))
  }

  function rules() {
    const value = typeof getRules === 'function' ? getRules() : {}
    return value !== null && typeof value === 'object' ? value : {}
  }

  /** 某个群的白名单配置：没配 / 没开 / 没填链接都返回 null。 */
  function ruleFor(groupOpenid) {
    const rule = rules()[String(groupOpenid ?? '')]
    if (!rule || rule.enabled !== true) return null
    const url = String(rule.url ?? '').trim()
    if (url.length === 0) return null
    return { enabled: true, url }
  }

  function entryFor(url) {
    return cache.get(url) ?? { numbers: new Set(), fetchedAt: 0, attemptedAt: 0, ok: false, error: '' }
  }

  function trimCache() {
    if (cache.size <= MAX_CACHE_ENTRIES) return
    // 先丢最久没成功拉过的（Map 保持插入顺序，这里按 fetchedAt 排一下）
    const stale = [...cache.entries()]
      .sort((left, right) => (left[1].fetchedAt || 0) - (right[1].fetchedAt || 0))
      .slice(0, cache.size - MAX_CACHE_ENTRIES)
    for (const [url] of stale) cache.delete(url)
  }

  async function pull(url) {
    if (typeof doFetch !== 'function') throw new Error('当前运行时不支持 fetch')
    const response = await doFetch(url, {
      headers: {
        // 名单链接多半是静态文件 / 文档，带个 UA 和 no-cache 更稳
        'user-agent': 'dsh-qq-free-join-whitelist',
        accept: 'text/plain, application/json, text/html, */*',
        'cache-control': 'no-cache',
        pragma: 'no-cache',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const text = await response.text()
    if (text.length > MAX_BYTES) throw new Error('名单文件过大（超过 2MB）')
    return extractQQNumbers(text)
  }

  /** 强制刷新某个链接（主网页/面板「立即刷新」和定时器都走这里）。 */
  async function refresh(url) {
    const target = String(url ?? '').trim()
    if (target.length === 0) throw new Error('先填名单链接')
    if (inflight.has(target)) return inflight.get(target)
    const task = (async () => {
      try {
        const numbers = await pull(target)
        cache.set(target, { numbers, fetchedAt: Date.now(), attemptedAt: Date.now(), ok: true, error: '' })
        refreshCount += 1
        trimCache()
        logger.info(`qq-free whitelist: 名单已更新 ${numbers.size} 个 QQ 号（${target}）`)
        return { url: target, count: numbers.size, ok: true, error: '' }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        // 拉取失败保留上一次的名单：链接偶尔抽风不该让所有人都进不来
        const previous = entryFor(target)
        cache.set(target, { ...previous, attemptedAt: Date.now(), ok: false, error: message })
        logger.warn(`qq-free whitelist: 名单拉取失败 ${message}（${target}）`)
        throw new Error(`名单拉取失败：${message}`)
      } finally {
        inflight.delete(target)
      }
    })()
    inflight.set(target, task)
    return task
  }

  /** 刷新某个群的名单（群没开 / 没填链接时直接返回 null）。 */
  async function refreshGroup(groupOpenid) {
    const rule = ruleFor(groupOpenid)
    if (rule === null) throw new Error('这个群没开启名单链接自动同意，或还没填名单链接')
    await refresh(rule.url)
    return statusFor(groupOpenid)
  }

  /**
   * 每次判断前拿最新名单，只做 2 秒合并。
   * 刷新失败沿用上一次的名单。
   */
  async function ensureFresh(url) {
    const entry = entryFor(url)
    if (Date.now() - entry.attemptedAt < MIN_REFRESH_GAP_MS) return entry
    try {
      await refresh(url)
    } catch {
      // 刷新失败沿用旧名单（cache 里的 numbers 没被清空）
    }
    return entryFor(url)
  }

  /** 某个群的名单状态（界面展示用）。 */
  function statusFor(groupOpenid) {
    const openid = String(groupOpenid ?? '')
    const raw = rules()[openid]
    const rule = ruleFor(openid)
    const url = rule?.url ?? String(raw?.url ?? '').trim()
    const entry = url.length > 0 ? entryFor(url) : { numbers: new Set(), fetchedAt: 0, ok: false, error: '' }
    return {
      groupOpenid: openid,
      configured: raw !== undefined && raw !== null,
      enabled: rule !== null,
      url,
      count: entry.numbers.size,
      fetchedAt: entry.fetchedAt > 0 ? new Date(entry.fetchedAt).toISOString() : '',
      ok: entry.ok,
      error: entry.error,
    }
  }

  /** 全局状态：刷新间隔 + 每个群一行。 */
  function status() {
    return {
      intervalMinutes: intervalMinutes(),
      refreshes: refreshCount,
      groups: Object.keys(rules())
        .filter((openid) => ruleFor(openid) !== null)
        .map((openid) => statusFor(openid)),
    }
  }

  /** 判断某个 QQ 号是否在这个群的名单里；没开 / 没填 / 没 QQ 号都返回 false。 */
  async function match(groupOpenid, qq) {
    const rule = ruleFor(groupOpenid)
    if (rule === null) return { matched: false, reason: 'disabled', count: 0 }
    const value = String(qq ?? '').trim()
    if (!/^\d{5,12}$/.test(value)) {
      const entry = entryFor(rule.url)
      return { matched: false, reason: 'no-qq', count: entry.numbers.size }
    }
    const entry = await ensureFresh(rule.url)
    if (entry.numbers.has(value)) return { matched: true, reason: 'in-list', count: entry.numbers.size }
    return { matched: false, reason: 'not-in-list', count: entry.numbers.size }
  }

  /** 后台定时预热：按刷新间隔把开着的名单拉一遍，入群申请到来时还会再按需拉一次。 */
  function startTimer() {
    const timer = setInterval(() => {
      const gap = intervalMinutes() * 60_000
      const urls = new Set()
      for (const openid of Object.keys(rules())) {
        const rule = ruleFor(openid)
        if (rule !== null) urls.add(rule.url)
      }
      for (const url of urls) {
        const entry = entryFor(url)
        if (entry.fetchedAt > 0 && Date.now() - entry.fetchedAt < gap) continue
        void refresh(url).catch(() => {})
      }
    }, 30_000)
    timer.unref?.()
    return () => clearInterval(timer)
  }

  /** 规则改了 / 群删了：把那个链接的缓存丢掉，下一次判断立刻重新拉。 */
  function invalidate(url) {
    const target = String(url ?? '').trim()
    if (target.length === 0) cache.clear()
    else cache.delete(target)
  }

  return { status, statusFor, refresh, refreshGroup, ensureFresh, match, startTimer, invalidate, ruleFor }
}

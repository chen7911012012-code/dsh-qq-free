/**
 * 签到配图：每次签到挑一张**不一样**的二次元图片。
 *
 * 多图源依次尝试（顺序每次打乱）：
 *   1. nekos.best   —— 现成 API，直接给直链 + 尺寸
 *   2. safebooru    —— 图站 API，rating:safe 单人插画
 *   3. nekos.life   —— 备用 API
 *   4. Bing 图片搜索 —— 自己搜「二次元/插画」抓直链
 *
 * 每个候选都会**真的下载校验**（是图片、不超过 2.5MB、能读出宽高），
 * 校验通过的才拿去拼 Markdown —— 平台对拉不到的图会直接渲染失败。
 *
 * 只依赖 node 内置模块。
 *
 * @module @local/dsh-qq-free/checkin-image
 */

const PLUGIN_UA = 'dsh-qq-free/1.0 (+https://github.com/chen7911012012-code/dsh-qq-free)'
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** 平台素材库单张上限 10MB；太大的图手机端也卡，超过这个就不要。 */
const MAX_BYTES = 9_000_000
/** 太小的图（表情包、缩略图）不要。 */
const MIN_EDGE = 200
/** Markdown 里的显示尺寸上限（等比缩放后不超过这个框）。 */
const DISPLAY_MAX_WIDTH = 320
const DISPLAY_MAX_HEIGHT = 420

/** 带水印的图库站点，抓到也别用。 */
const STOCK_HOSTS = [
  '699pic', 'shutterstock', 'alamy', 'istockphoto', 'dreamstime', 'iconscout', 'vecteezy',
  'stock.adobe', '123rf', 'depositphotos', 'freepik', 'gettyimages', 'pixabay',
]

const BING_QUERIES = [
  '二次元 插画 高清',
  'anime girl illustration wallpaper',
  'pixiv 二次元 少女',
  'anime wallpaper 4k',
  '二次元 动漫 壁纸',
]

function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value ?? ''))
}

function shuffle(list) {
  const out = [...list]
  for (let index = out.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1))
    const temp = out[index]
    out[index] = out[swap]
    out[swap] = temp
  }
  return out
}

/**
 * 从图片字节里读宽高（PNG / JPEG / GIF / WebP / BMP）。读不出来返回 null。
 * @param {Buffer} buffer
 * @returns {{width: number, height: number}|null}
 */
export function readImageSize(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 20) return null
  // PNG：签名 + IHDR
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    if (buffer.length < 24) return null
    const width = buffer.readUInt32BE(16)
    const height = buffer.readUInt32BE(20)
    return width > 0 && height > 0 ? { width, height } : null
  }
  // GIF
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
    return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) }
  }
  // BMP
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    if (buffer.length < 26) return null
    return { width: Math.abs(buffer.readInt32LE(18)), height: Math.abs(buffer.readInt32LE(22)) }
  }
  // WebP
  if (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46
    && buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50) {
    const chunk = buffer.subarray(12, 16).toString('ascii')
    if (chunk === 'VP8X' && buffer.length >= 30) {
      const width = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16))
      const height = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16))
      return { width, height }
    }
    if (chunk === 'VP8L' && buffer.length >= 25) {
      const bits = buffer.readUInt32LE(21)
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
    }
    if (chunk === 'VP8 ' && buffer.length >= 30) {
      for (let index = 12; index < Math.min(buffer.length - 8, 4096); index += 1) {
        if (buffer[index] === 0x9d && buffer[index + 1] === 0x01 && buffer[index + 2] === 0x2a) {
          return { width: buffer.readUInt16LE(index + 3) & 0x3fff, height: buffer.readUInt16LE(index + 5) & 0x3fff }
        }
      }
    }
    return null
  }
  // JPEG：扫 SOFn 段
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let index = 2
    while (index < buffer.length - 9) {
      if (buffer[index] !== 0xff) {
        index += 1
        continue
      }
      const marker = buffer[index + 1]
      if (marker === 0xff) {
        index += 1
        continue
      }
      // 无长度的标记
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        index += 2
        continue
      }
      const length = buffer.readUInt16BE(index + 2)
      const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)
        || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)
      if (isSof && index + 9 <= buffer.length) {
        return { height: buffer.readUInt16BE(index + 5), width: buffer.readUInt16BE(index + 7) }
      }
      if (!Number.isFinite(length) || length < 2) return null
      index += 2 + length
    }
    return null
  }
  return null
}

/** 按比例把原图缩进 Markdown 显示框（不放大）。 */
export function imageDisplaySize(width, height, maxWidth = DISPLAY_MAX_WIDTH, maxHeight = DISPLAY_MAX_HEIGHT) {
  const sourceWidth = Math.round(Number(width) || 0)
  const sourceHeight = Math.round(Number(height) || 0)
  if (sourceWidth <= 0 || sourceHeight <= 0) return { width: maxWidth, height: Math.round(maxWidth * 0.75) }
  const scale = Math.min(1, maxWidth / sourceWidth, maxHeight / sourceHeight)
  return {
    width: Math.max(60, Math.round(sourceWidth * scale)),
    height: Math.max(60, Math.round(sourceHeight * scale)),
  }
}

/** 边读边卡大小，避免把几十 MB 的图整个读进内存。 */
async function readCapped(response, maxBytes) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const buffer = Buffer.from(await response.arrayBuffer())
    return buffer.length > maxBytes ? null : buffer
  }
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        try { await reader.cancel() } catch { /* ignore */ }
        return null
      }
      chunks.push(Buffer.from(value))
    }
  } catch {
    return null
  }
  return Buffer.concat(chunks)
}

/**
 * 下载并校验一张图：能下、是图片、不太大、能读出宽高。
 * @returns {Promise<{width: number, height: number}|null>}
 */
async function probeImage(url, timeoutMs) {
  if (!isHttpUrl(url)) return null
  // 图源的防盗链策略不一样：nekos.best 只认带域名的 UA，Bing 抓来的又只认浏览器 UA，两种都试
  for (const userAgent of [PLUGIN_UA, BROWSER_UA]) {
    const result = await probeImageWith(url, timeoutMs, userAgent)
    if (result !== null) return result
  }
  return null
}

async function probeImageWith(url, timeoutMs, userAgent) {
  let response
  try {
    response = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(Math.max(3000, Math.min(timeoutMs, 8_000))),
      headers: { 'user-agent': userAgent, accept: 'image/avif,image/webp,image/*,*/*;q=0.8' },
    })
  } catch {
    return null
  }
  if (!response.ok) return null
  const type = String(response.headers.get('content-type') ?? '').toLowerCase()
  if (type.length > 0 && !type.startsWith('image/')) return null
  // 先看声明的长度：明显超限的直接跳过，不必把几 MB 读下来
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (Number.isFinite(declared) && declared > MAX_BYTES) return null
  const buffer = await readCapped(response, MAX_BYTES)
  if (buffer === null || buffer.length === 0) return null
  const size = readImageSize(buffer)
  if (size === null || size.width <= 0 || size.height <= 0) return null
  if (Math.min(size.width, size.height) < MIN_EDGE) return null
  return { ...size, buffer, contentType: type || 'image/jpeg' }
}

// ── 图源 ────────────────────────────────────────────────────────────────────

async function fromNekosBest() {
  const response = await fetch('https://nekos.best/api/v2/neko?amount=20', {
    signal: AbortSignal.timeout(8000),
    headers: { 'user-agent': PLUGIN_UA },
  })
  if (!response.ok) return []
  const data = await response.json()
  const list = Array.isArray(data?.results) ? data.results : []
  return list
    .map((item) => ({ url: String(item?.url ?? ''), width: Number(item?.dimensions?.width) || 0, height: Number(item?.dimensions?.height) || 0 }))
    .filter((item) => isHttpUrl(item.url))
}

async function fromSafeBooru() {
  for (const page of [Math.floor(Math.random() * 1500), Math.floor(Math.random() * 260)]) {
    const tags = encodeURIComponent('rating:safe 1girl solo -text')
    const response = await fetch(`https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1&limit=40&tags=${tags}&pid=${page}`, {
      signal: AbortSignal.timeout(9000),
      headers: { 'user-agent': BROWSER_UA },
    }).catch(() => null)
    if (response === null || !response.ok) continue
    const data = await response.json().catch(() => null)
    const list = Array.isArray(data) ? data : []
    const items = list
      .map((item) => ({ url: String(item?.file_url ?? ''), width: Number(item?.width) || 0, height: Number(item?.height) || 0 }))
      .filter((item) => isHttpUrl(item.url))
    if (items.length > 0) return items
  }
  return []
}

async function fromNekosLife() {
  const response = await fetch('https://nekos.life/api/v2/img/neko', {
    signal: AbortSignal.timeout(8000),
    headers: { 'user-agent': PLUGIN_UA },
  })
  if (!response.ok) return []
  const data = await response.json()
  const url = String(data?.url ?? '')
  return isHttpUrl(url) ? [{ url, width: 0, height: 0 }] : []
}

async function fromBing() {
  const query = BING_QUERIES[Math.floor(Math.random() * BING_QUERIES.length)]
  const url = `https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=1&count=35&mkt=zh-CN&adlt=off&qft=+filterui:imagesize-large`
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10_000),
    headers: { 'user-agent': BROWSER_UA, 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' },
  })
  if (!response.ok) return []
  const html = await response.text()
  const found = new Set()
  for (const match of html.matchAll(/murl(?:&quot;|")\s*:\s*(?:&quot;|")([^"&]+)/g)) {
    const raw = match[1].replace(/\\\//g, '/').replace(/\\u0026/g, '&')
    if (!isHttpUrl(raw) || found.has(raw)) continue
    try {
      const host = new URL(raw).hostname.toLowerCase()
      if (STOCK_HOSTS.some((blocked) => host.includes(blocked))) continue
    } catch {
      continue
    }
    if (/\.svg(\?|$)/i.test(raw)) continue
    found.add(raw)
  }
  return [...found].map((item) => ({ url: item, width: 0, height: 0 }))
}

const SOURCES = [
  { name: 'nekos.best', fetch: fromNekosBest },
  { name: 'safebooru', fetch: fromSafeBooru },
  { name: 'nekos.life', fetch: fromNekosLife },
  { name: 'bing', fetch: fromBing },
]

/**
 * 挑一张没用过的二次元图片，并把字节一起带回来。
 * 带字节是为了让调用方能把图存在本地、用自己的域名发出去（远程图床在 QQ 那边经常拉不到）。
 * @param {{used?: Set<string>, logger?: object, timeoutMs?: number}} input used=已经用过的直链
 * @returns {Promise<{url: string, width: number, height: number, source: string, data: Buffer, contentType: string}|null>} 拿不到返回 null
 */
export async function pickCheckinImage(input = {}) {
  const used = input.used instanceof Set ? input.used : new Set(Array.isArray(input.used) ? input.used : [])
  const logger = input.logger
  const deadline = Date.now() + Math.max(5000, Number(input.timeoutMs) || 15_000)

  for (const source of shuffle(SOURCES)) {
    if (Date.now() > deadline) break
    let candidates = []
    try {
      candidates = await source.fetch()
    } catch {
      candidates = []
    }
    const fresh = shuffle(candidates.filter((item) => isHttpUrl(item.url) && !used.has(item.url)))
    let attempts = 0
    for (const candidate of fresh) {
      if (attempts >= 2 || Date.now() > deadline) break
      attempts += 1
      const image = await probeImage(candidate.url, deadline - Date.now())
      if (image === null) {
        logger?.warn?.(`qq-free 签到配图：${source.name} 的候选图不可用 ${candidate.url.slice(0, 120)}`)
        continue
      }
      return {
        url: candidate.url,
        width: image.width,
        height: image.height,
        source: source.name,
        data: image.buffer,
        contentType: image.contentType,
      }
    }
  }
  return null
}

export const CHECKIN_IMAGE_DISPLAY = { maxWidth: DISPLAY_MAX_WIDTH, maxHeight: DISPLAY_MAX_HEIGHT, maxBytes: MAX_BYTES }

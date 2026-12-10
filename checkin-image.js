/**
 * 签到配图：每次挑一张**好看**的二次元图片，并带上「出自哪个游戏 / 角色叫什么」。
 *
 * 主图源是 safebooru 的**角色检索**：按角色 tag 拉评分高的单人插画，
 * 顺便就拿到了角色名与作品名（不用再猜图里是谁）。
 * 备用图源（nekos.best / nekos.life / Bing）只在本命角色都拉不到时兜底，
 * 这种情况下不给角色信息。
 *
 * 每个候选都会**真的下载校验**（是图片、够大、不超过 10MB、能读出宽高），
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
/** 角色图要求更严：短边太小说明是缩略图/截图，看着不精致。 */
const MIN_EDGE_CHARACTER = 700
/** Markdown 里的显示尺寸上限（等比缩放后不超过这个框）。 */
const DISPLAY_MAX_WIDTH = 320
const DISPLAY_MAX_HEIGHT = 420

/** 带水印的图库站点，抓到也别用。 */
const STOCK_HOSTS = [
  '699pic', 'shutterstock', 'alamy', 'istockphoto', 'dreamstime', 'iconscout', 'vecteezy',
  'stock.adobe', '123rf', 'depositphotos', 'freepik', 'gettyimages', 'pixabay',
]

/** 不想发到群里的画面：泳装/内衣/擦边、纯线稿、带大段文字。 */
const EXCLUDE_TAGS = [
  '-bikini', '-swimsuit', '-swimwear', '-underwear', '-panties', '-lingerie', '-bra',
  '-nude', '-topless', '-nipples', '-cleavage', '-wet', '-see_through', '-leotard', '-bodysuit',
  '-monochrome', '-greyscale', '-sketch', '-comic', '-text', '-watermark', '-censored',
  // 补：容易擦边或观感差的构图/画风
  '-loli', '-child', '-shota', '-underage',
  '-ass', '-butt', '-thighs', '-thighhighs', '-garter', '-stockings',
  '-breasts', '-bare_shoulders', '-bare_back', '-bare_legs', '-midriff', '-navel',
  '-bunny', '-bed', '-shower', '-bath', '-poolside',
  '-chibi', '-lineart', '-4koma', '-manga',
]

/**
 * 擦边判定用「子串」而不是整词相等。
 *
 * 踩过的坑：safebooru 的 tag 大量是复合词 —— `frilled_swimsuit`、`bikini_top`、
 * `see_through_skirt`、`large_breasts`，只按整词比对会全部漏过，群里就会出现
 * 泳装/内衣/胸腰特写。这里改为「关键词包含」判定。
 */
const NSFW_KEYWORDS = [
  // 泳装 / 内衣 / 裸露
  'swimsuit', 'swimwear', 'bikini', 'underwear', 'panties', 'panty', 'lingerie',
  'corset', 'garter', 'nude', 'naked', 'topless', 'bottomless', 'nipple', 'areola',
  'cleavage', 'underboob', 'sideboob', 'cameltoe', 'pantyshot', 'upskirt', 'skirt_lift',
  'see_through', 'translucent', 'leotard', 'bodysuit', 'no_bra', 'undressing',
  // 身材特写：这类图在群里观感就是擦边
  'large_breast', 'huge_breast', 'medium_breast', 'small_breast', 'breasts', 'bust',
  'bare_shoulder', 'bare_back', 'bare_leg', 'bare_thigh', 'midriff', 'navel',
  // 大腿/腿部特写：thighs、thighhighs、hand_on_own_thigh 一律不发
  'thigh', 'thighhigh', 'zettai', 'garter', 'pantyhose', 'bare_arm',
  // 兔女郎/束缚类服装
  'bunny_', 'playboy', 'bondage', 'shibari',
  // 性暗示 / 场景
  'seductive', 'bedroom', 'aroused', 'orgasm', 'spread_legs', 'presenting',
  'all_fours', 'on_back', 'straddling', 'poolside',
  // 年龄相关：一律不发
  'loli', 'child', 'shota', 'underage', 'aged_down',
]

/** 必须能看出「穿着规整」的 tag；送进群里的图至少命中一个。 */
const CLOTHING_KEYWORDS = [
  'dress', 'shirt', 'blouse', 'sweater', 'hoodie', 'jacket', 'coat', 'cardigan', 'vest',
  'skirt', 'pants', 'shorts', 'jeans', 'trousers',
  'uniform', 'serafuku', 'sailor', 'blazer', 'necktie', 'bowtie', 'suit', 'tuxedo',
  'kimono', 'yukata', 'hakama', 'cheongsam', 'hanfu', 'maid', 'apron', 'robe', 'cape', 'cloak',
  'scarf', 'gloves', 'outfit', 'clothes', 'clothing', 'costume',
]

/** 画风加分：全身/站姿/自然光，比大头特写更适合当签到图。 */
const STYLE_BONUS_KEYWORDS = [
  'full_body', 'cowboy_shot', 'standing', 'looking_at_viewer', 'smile', 'outdoors',
  'scenery', 'sky', 'flowers', 'cherry_blossoms', 'sunlight', 'depth_of_field', 'detailed',
  'day', 'cloud', 'tree', 'street', 'window', 'sitting',
]
/** 画风扣分：擦边或奇怪构图。 */
const STYLE_PENALTY_KEYWORDS = [
  'close-up', 'portrait', 'upper_body', 'from_behind', 'pov', 'tentacle', 'ass', 'butt',
  'underwear', 'lingerie', 'bed', 'shower', 'spread', 'all_fours', 'lying', 'top-down',
]

/**
 * 双重保险的本地过滤（safebooru 的 -tag 语法对部分 tag 不生效）：
 * 必须有「穿了衣服」的 tag，同时不能出现擦边关键词。
 */
const CLOTHING_TAGS = [
  'dress', 'shirt', 'skirt', 'uniform', 'serafuku', 'jacket', 'coat', 'sweater', 'hoodie',
  'kimono', 'yukata', 'apron', 'robe', 'cape', 'scarf', 'pants', 'shorts', 'blouse', 'vest',
  'cardigan', 'necktie', 'suit', 'military_uniform', 'maid', 'outfit', 'clothes', 'school_uniform',
]
const NSFW_TAGS = [
  'bikini', 'swimsuit', 'swimwear', 'underwear', 'panties', 'bra', 'lingerie', 'nude', 'topless',
  'nipples', 'areolae', 'cleavage', 'leotard', 'bodysuit', 'bare_shoulders', 'midriff', 'see-through',
  'see_through', 'wet', 'cameltoe', 'pantyshot', 'upskirt', 'underboob', 'sideboob', 'bare_back',
  'bare_legs', 'no_bra', 'covered_nipples', 'large_breasts', 'huge_breasts', 'cleavage_cutout',
]

const BING_QUERIES = [
  '二次元 插画 高清',
  'anime girl illustration wallpaper',
  'pixiv 二次元 少女',
  'anime wallpaper 4k',
]

/**
 * 角色表：safebooru 的 tag + 中文角色名 + 作品名。
 * `min` 是该角色评分门槛（人多的大角色可以要求更高分，冷门角色放宽一点）。
 */
const CHARACTERS = [
  // 原神
  { tag: 'ganyu_(genshin_impact)', name: '甘雨', work: '原神', min: 5 },
  { tag: 'mona_(genshin_impact)', name: '莫娜', work: '原神', min: 5 },
  { tag: 'hu_tao_(genshin_impact)', name: '胡桃', work: '原神', min: 5 },
  { tag: 'raiden_shogun', name: '雷电将军', work: '原神', min: 5 },
  { tag: 'fischl_(genshin_impact)', name: '菲谢尔', work: '原神', min: 5 },
  { tag: 'kamisato_ayaka', name: '神里绫华', work: '原神', min: 3 },
  { tag: 'yae_miko', name: '八重神子', work: '原神', min: 3 },
  { tag: 'furina_(genshin_impact)', name: '芙宁娜', work: '原神', min: 1 },
  { tag: 'kokomi_(genshin_impact)', name: '珊瑚宫心海', work: '原神', min: 1 },
  // 崩坏：星穹铁道 / 崩坏3
  { tag: 'bronya_zaychik', name: '布洛妮娅', work: '崩坏：星穹铁道', min: 1 },
  { tag: 'kiana_kaslana', name: '琪亚娜', work: '崩坏3', min: 3 },
  { tag: 'raiden_mei', name: '雷电芽衣', work: '崩坏3', min: 3 },
  // 蔚蓝档案
  { tag: 'shiroko_(blue_archive)', name: '砂狼白子', work: '蔚蓝档案', min: 3 },
  { tag: 'yuuka_(blue_archive)', name: '早濑优香', work: '蔚蓝档案', min: 3 },
  { tag: 'asuna_(blue_archive)', name: '一之濑明日奈', work: '蔚蓝档案', min: 2 },
  { tag: 'hina_(blue_archive)', name: '空崎日奈', work: '蔚蓝档案', min: 2 },
  { tag: 'hoshino_(blue_archive)', name: '小鸟游星野', work: '蔚蓝档案', min: 1 },
  { tag: 'azusa_(blue_archive)', name: '白洲梓', work: '蔚蓝档案', min: 1 },
  { tag: 'mika_(blue_archive)', name: '圣园未花', work: '蔚蓝档案', min: 1 },
  // 明日方舟
  { tag: 'amiya_(arknights)', name: '阿米娅', work: '明日方舟', min: 2 },
  { tag: 'surtr_(arknights)', name: '史尔特尔', work: '明日方舟', min: 2 },
  // 碧蓝航线
  { tag: 'belfast_(azur_lane)', name: '贝尔法斯特', work: '碧蓝航线', min: 5 },
  { tag: 'sirius_(azur_lane)', name: '天狼星', work: '碧蓝航线', min: 3 },
  { tag: 'enterprise_(azur_lane)', name: '企业', work: '碧蓝航线', min: 2 },
  // 其他常见二次元角色
  { tag: 'hatsune_miku', name: '初音未来', work: 'VOCALOID', min: 8 },
  { tag: 'rem_(re:zero)', name: '雷姆', work: 'Re:从零开始的异世界生活', min: 5 },
  { tag: 'megumin', name: '惠惠', work: '为美好的世界献上祝福！', min: 5 },
  { tag: 'sakurajima_mai', name: '樱岛麻衣', work: '青春猪头少年不会梦到兔女郎学姐', min: 3 },
  { tag: 'kafuu_chino', name: '香风智乃', work: '请问您今天要来点兔子吗？', min: 2 },
  { tag: 'ahri', name: '阿狸', work: '英雄联盟', min: 5 },
  { tag: 'asuna_(sword_art_online)', name: '亚丝娜', work: '刀剑神域', min: 1 },
  { tag: 'frieren', name: '芙莉莲', work: '葬送的芙莉莲', min: 1 },
  { tag: 'yamada_anna', name: '山田杏奈', work: '我心里危险的东西', min: 1 },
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

async function probeImage(url, timeoutMs, minEdge = MIN_EDGE) {
  if (!isHttpUrl(url)) return null
  // 图源的防盗链策略不一样：nekos.best 只认带域名的 UA，Bing 抓来的又只认浏览器 UA，两种都试
  for (const userAgent of [PLUGIN_UA, BROWSER_UA]) {
    const result = await probeImageWith(url, timeoutMs, userAgent, minEdge)
    if (result !== null) return result
  }
  return null
}

async function probeImageWith(url, timeoutMs, userAgent, minEdge) {
  let response
  try {
    response = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(Math.max(3000, Math.min(timeoutMs, 8000))),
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
  if (Math.min(size.width, size.height) < minEdge) return null
  return { ...size, buffer, contentType: type || 'image/jpeg' }
}

// ── 图源 ────────────────────────────────────────────────────────────────────

/** safebooru 角色检索：返回带评分、带角色信息的候选。 */
async function searchSafeBooru(tags, limit = 40) {
  const url = `https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1&limit=${limit}&tags=${encodeURIComponent(tags)}`
  const response = await fetch(url, {
    signal: AbortSignal.timeout(9000),
    headers: { 'user-agent': BROWSER_UA },
  }).catch(() => null)
  if (response === null || !response.ok) return []
  const data = await response.json().catch(() => null)
  return Array.isArray(data) ? data : []
}

/**
 * tag 里是否命中某个关键词。
 *
 * 关键：不能简单 `tag.includes(keyword)` —— `ass` 会命中 `classroom`/`butterfly`，
 * `bra` 会命中 `bracelet`/`brand`。这里按「下划线分段」比对：
 * 关键词可以是完整一段，也可以是某段的前缀/后缀（覆盖 frilled_swimsuit 这类复合 tag）。
 */
function tagHits(list, keywords) {
  return list.some((tag) => {
    const parts = tag.split('_')
    return keywords.some((keyword) => {
      if (tag === keyword) return true
      // 多段关键词：直接看整串里是否作为完整片段出现
      if (keyword.includes('_')) return parts.join('_').includes(keyword)
      return parts.includes(keyword) || parts.some((part) => part === keyword)
    })
  })
}

/** 擦边判定：按段精确 + 常见复合形式的白名单前缀。 */
const NSFW_SEGMENTS = new Set([
  'swimsuit', 'swimwear', 'bikini', 'underwear', 'panties', 'panty', 'lingerie', 'corset',
  'nude', 'naked', 'topless', 'bottomless', 'nipple', 'nipples', 'areola', 'areolae',
  'cleavage', 'underboob', 'sideboob', 'cameltoe', 'pantyshot', 'upskirt', 'leotard',
  'bodysuit', 'breasts', 'bust', 'midriff', 'navel', 'thighs', 'thigh', 'thighhighs',
  'garter', 'pantyhose', 'loli', 'shota', 'underage', 'ass', 'butt', 'seductive',
])
/** 只在这些复合形式里算擦边（避免 unbuttoned 这类正常词误判）。 */
const NSFW_PREFIXES = [
  'see_through', 'skirt_lift', 'spread_legs', 'all_fours', 'bare_shoulder', 'bare_back',
  'bare_leg', 'bare_thigh', 'bare_arm', 'large_breast', 'huge_breast', 'medium_breast',
  'small_breast', 'no_bra', 'partially_unbutton', 'undressing', 'aged_down', 'bunny_',
  'playboy', 'bondage', 'shibari',
]

/**
 * 画面是否适合发到群里：穿得规整、没有擦边关键词。
 * @returns {{ok: boolean, reason?: string}}
 */
function checkPresentable(tags) {
  const list = String(tags ?? '').toLowerCase().split(/\s+/).filter((tag) => tag.length > 0)
  if (list.length === 0) return { ok: false, reason: '没有 tag' }
  const hitNsfw = list.filter((tag) => {
    // 归一化：thigh-highs / thigh-high 这类连字符写法统一成下划线再比对
    const normalized = tag.replace(/-/g, '_')
    const parts = normalized.split('_')
    if (parts.some((part) => NSFW_SEGMENTS.has(part))) return true
    return NSFW_PREFIXES.some((prefix) => normalized.includes(prefix))
  })
  if (hitNsfw.length > 0) return { ok: false, reason: `擦边 tag：${hitNsfw.slice(0, 3).join(',')}` }
  const hasClothing = tagHits(list, CLOTHING_KEYWORDS)
  if (!hasClothing) return { ok: false, reason: '看不出穿了什么' }
  return { ok: true }
}

/** 兼容旧调用：只问「是否适合」。 */
function isPresentable(tags) {
  return checkPresentable(tags).ok
}

/** 画面观感评分：加分（全身/站姿/自然光）减分（特写/擦边构图）。 */
function styleScore(tags) {
  const list = String(tags ?? '').toLowerCase().split(/\s+/).filter((tag) => tag.length > 0)
  let score = 0
  for (const tag of list) {
    if (STYLE_BONUS_KEYWORDS.some((keyword) => tag.includes(keyword))) score += 1
    if (STYLE_PENALTY_KEYWORDS.some((keyword) => tag.includes(keyword))) score -= 2
  }
  return score
}

/** 按角色找图：先把不适合发群的剔掉，再按「评分 + 画风」排序。 */
async function fromCharacter(character) {
  const excluded = EXCLUDE_TAGS.join(' ')
  const attempts = [
    `1girl solo rating:safe ${character.tag} score:>${character.min} ${excluded}`,
    `1girl solo rating:safe ${character.tag} score:>1 ${excluded}`,
    // 最后兜底也不放宽擦边：只是去掉评分门槛，排除 tag 仍然保留
    `1girl solo rating:safe ${character.tag} ${excluded}`,
  ]
  for (const tags of attempts) {
    const list = await searchSafeBooru(tags)
    const items = list
      .map((item) => ({
        url: String(item?.file_url ?? ''),
        width: Number(item?.width) || 0,
        height: Number(item?.height) || 0,
        score: Number(item?.score) || 0,
        tags: String(item?.tags ?? ''),
      }))
      .filter((item) => isHttpUrl(item.url))
    // 穿得规整的优先；一个都没有时坚决不发（宁可换角色），避免发出擦边图
    const presentable = items.filter((item) => {
      const verdict = checkPresentable(item.tags)
      if (!verdict.ok) return false
      return true
    })
    if (presentable.length === 0) continue
    // 清晰度：短边 ≥700（看着不糊）；再按「评分 + 画风分」排序
    const scored = presentable.map((item) => ({
      ...item,
      clarity: Math.min(item.width, item.height),
      style: styleScore(item.tags),
    }))
    const sharp = scored.filter((item) => item.clarity >= MIN_EDGE_CHARACTER)
    const pool0 = sharp.length > 0 ? sharp : scored
    pool0.sort((left, right) => (right.score + right.style * 2) - (left.score + left.style * 2))
    // 只在最优的一批里随机，保证「每次不一样」但不发明显差的
    const pool = pool0.slice(0, 6)
    return shuffle(pool).map((item) => ({
      ...item,
      minEdge: sharp.length > 0 ? MIN_EDGE_CHARACTER : MIN_EDGE,
      character: character.name,
      work: character.work,
    }))
  }
  return []
}

async function fromNekosBest() {
  const response = await fetch('https://nekos.best/api/v2/neko?amount=20', {
    signal: AbortSignal.timeout(8000),
    headers: { 'user-agent': PLUGIN_UA },
  }).catch(() => null)
  if (response === null || !response.ok) return []
  const data = await response.json().catch(() => null)
  const list = Array.isArray(data?.results) ? data.results : []
  return list
    .map((item) => ({ url: String(item?.url ?? ''), width: Number(item?.dimensions?.width) || 0, height: Number(item?.dimensions?.height) || 0 }))
    .filter((item) => isHttpUrl(item.url))
}

async function fromNekosLife() {
  const response = await fetch('https://nekos.life/api/v2/img/neko', {
    signal: AbortSignal.timeout(8000),
    headers: { 'user-agent': PLUGIN_UA },
  }).catch(() => null)
  if (response === null || !response.ok) return []
  const data = await response.json().catch(() => null)
  const url = String(data?.url ?? '')
  return isHttpUrl(url) ? [{ url, width: 0, height: 0 }] : []
}

async function fromBing() {
  const query = BING_QUERIES[Math.floor(Math.random() * BING_QUERIES.length)]
  const url = `https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=1&count=35&mkt=zh-CN&adlt=off&qft=+filterui:imagesize-large`
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10_000),
    headers: { 'user-agent': BROWSER_UA, 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' },
  }).catch(() => null)
  if (response === null || !response.ok) return []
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

/**
 * 挑一张没用过的二次元图片，并把字节一起带回来。
 *
 * 先按角色表找（这样能带上角色名和作品名），角色图都拿不到时才退到通用图源。
 * @param {{used?: Set<string>, logger?: object, timeoutMs?: number, character?: object}} input
 *   used=已经用过的直链；character=指定角色（不传就随机挑）
 * @returns {Promise<{url: string, width: number, height: number, source: string, data: Buffer, contentType: string, character: string, work: string}|null>}
 */
export async function pickCheckinImage(input = {}) {
  const used = input.used instanceof Set ? input.used : new Set(Array.isArray(input.used) ? input.used : [])
  const logger = input.logger
  const deadline = Date.now() + Math.max(6000, Number(input.timeoutMs) || 20_000)

  async function tryCandidates(candidates, source, minEdgeDefault) {
    let attempts = 0
    for (const candidate of candidates) {
      if (attempts >= 2 || Date.now() > deadline) break
      attempts += 1
      const image = await probeImage(candidate.url, deadline - Date.now(), candidate.minEdge ?? minEdgeDefault)
      if (image === null) {
        logger?.warn?.(`qq-free 签到配图：${source} 的候选图不可用 ${candidate.url.slice(0, 120)}`)
        continue
      }
      return {
        url: candidate.url,
        width: image.width,
        height: image.height,
        source,
        data: image.buffer,
        contentType: image.contentType,
        character: String(candidate.character ?? ''),
        work: String(candidate.work ?? ''),
      }
    }
    return null
  }

  // 1) 角色图优先：随机挑几个角色，命中就带角色信息
  const wanted = input.character !== null && typeof input.character === 'object' ? [input.character] : shuffle(CHARACTERS).slice(0, 4)
  for (const character of wanted) {
    if (Date.now() > deadline) break
    let candidates = []
    try {
      candidates = await fromCharacter(character)
    } catch {
      candidates = []
    }
    const fresh = candidates.filter((item) => isHttpUrl(item.url) && !used.has(item.url))
    const found = await tryCandidates(fresh, `safebooru/${character.tag}`, MIN_EDGE_CHARACTER)
    if (found !== null) return found
  }

  // 2) 通用图源兜底（没有角色信息）
  for (const source of shuffle([fromNekosBest, fromNekosLife, fromBing])) {
    if (Date.now() > deadline) break
    let candidates = []
    try {
      candidates = await source()
    } catch {
      candidates = []
    }
    const fresh = shuffle(candidates.filter((item) => isHttpUrl(item.url) && !used.has(item.url)))
    const found = await tryCandidates(fresh, source.name, MIN_EDGE)
    if (found !== null) return found
  }
  return null
}

export const CHECKIN_IMAGE_DISPLAY = { maxWidth: DISPLAY_MAX_WIDTH, maxHeight: DISPLAY_MAX_HEIGHT, maxBytes: MAX_BYTES }
export const CHECKIN_CHARACTERS = CHARACTERS
/** 导出给测试/排查用：判断一张图的 tag 适不适合发群。 */
export { checkPresentable, styleScore }

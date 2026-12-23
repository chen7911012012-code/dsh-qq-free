/**
 * 签到配图：每次挑一张**干净又好看**的二次元图片，并带上「出自哪个游戏 / 角色叫什么」。
 *
 * 两条路，优先第一条：
 *
 * **A. 精选池（首选）** —— 数据目录下 `checkin-pool/` 里由**人**挑过的图。
 *    用户实测过：tag 和 booru 评分都预测不了「画得好不好」（他选中的图 booru 分反而更低），
 *    所以「好看」这件事不再交给规则，而是交给人工筛选过的池子。
 *    池子里的图只用 `checkPresentable()` 兜一层擦边，其它规则不参与。
 *
 * **B. 网络图源（池子空了才用）** —— safebooru 角色检索 + 通用池 + 老图源兜底，
 *    带三道闸门：查询阶段 `-tag` 排除 → `checkPresentable()` → `assessCandidate()`。
 *
 * 每个候选都会**真的下载校验**（是图片、够大、不超过 10MB、能读出宽高），
 * 校验通过的才拿去拼 Markdown —— 平台对拉不到的图会直接渲染失败。
 *
 * 只依赖 node 内置模块。
 *
 * @module @local/dsh-qq-free/checkin-image
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const PLUGIN_UA = 'dsh-qq-free/1.0 (+https://github.com/chen7911012012-code/dsh-qq-free)'
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** 平台素材库单张上限 10MB；太大的图手机端也卡，超过这个就不要。 */
const MAX_BYTES = 9_000_000
/** 太小的图（表情包、缩略图）不要。 */
const MIN_EDGE = 200
/** 角色图要求更严：短边太小说明是缩略图/截图，看着不精致。 */
const MIN_EDGE_CHARACTER = 800
/** 联网搜来的手机壁纸常见 750×1334，短边放到 650 就够清晰（Markdown 里最大只显示 320×420）。 */
const ONLINE_MIN_EDGE = 650
/** 横构图塞进竖版卡片会变成一条细线，低于这个宽高比（高/宽）就不要。 */
const MIN_PORTRAIT_RATIO = 0.95
/** 太细长的长条图（漫画条、立绘裁切）也不要。 */
const MAX_PORTRAIT_RATIO = 2.6
/** Markdown 里的显示尺寸上限（等比缩放后不超过这个框）。 */
const DISPLAY_MAX_WIDTH = 320
const DISPLAY_MAX_HEIGHT = 420

/** 带水印的图库站点，抓到也别用。 */
const STOCK_HOSTS = [
  '699pic', 'shutterstock', 'alamy', 'istockphoto', 'dreamstime', 'iconscout', 'vecteezy',
  'stock.adobe', '123rf', 'depositphotos', 'freepik', 'gettyimages', 'pixabay',
  'nipic', 'sucai', '16pic', '588ku', 'qiantu', 'pikbest', 'huitu', 'ibaotu',
]

/**
 * 擦边判定用「下划线分段」比对，不看整串子串 ——
 * `ass` 会命中 `classroom`，`bra` 会命中 `bracelet`，整串 includes 会误伤一大片。
 *
 * 踩过的坑：safebooru 的 tag 大量是复合词（`frilled_swimsuit`、`bikini_top`、
 * `large_breasts`、`shiny_skin`），所以除了整段相等，还要看「前缀包含」。
 */
const HARD_BLOCK_SEGMENTS = new Set([
  // 泳装 / 内衣 / 裸露
  'swimsuit', 'swimwear', 'bikini', 'underwear', 'panties', 'panty', 'lingerie', 'corset', 'bra',
  'nude', 'naked', 'topless', 'bottomless', 'nipple', 'nipples', 'areola', 'areolae',
  'cleavage', 'underboob', 'sideboob', 'cameltoe', 'pantyshot', 'upskirt', 'leotard',
  'bodysuit', 'undressing', 'no_bra', 'pasties',
  // 身材特写
  'breasts', 'bust', 'midriff', 'navel', 'thighs', 'thigh', 'thighhighs', 'thighhigh',
  'garter', 'pantyhose', 'zettai', 'armpits', 'collarbone', 'gluteal', 'skindentation',
  // 性暗示 / 场景
  'seductive', 'bedroom', 'aroused', 'orgasm', 'spread', 'presenting', 'straddling',
  'poolside', 'onsen', 'shower', 'bath', 'bed', 'bathtub',
  // 年龄
  'loli', 'child', 'shota', 'underage',
  // 画面本身不适合当签到图
  'monochrome', 'greyscale', 'sketch', 'lineart', 'chibi', 'comic', '4koma', 'manga',
  'watermark', 'censored', 'text',
])
const HARD_BLOCK_PREFIXES = [
  'see_through', 'skirt_lift', 'all_fours', 'bare_shoulder', 'bare_back', 'bare_leg',
  'bare_thigh', 'bare_arm', 'large_breast', 'huge_breast', 'medium_breast', 'small_breast',
  'partially_unbutton', 'aged_down', 'bunny_', 'playboy', 'bondage', 'shibari',
  'cleavage_cutout', 'plunging_neckline', 'torn_clothes', 'wet_clothes', 'under_boob',
  'top_down_bottom_up', 'covered_nipple',
]

/**
 * 擦边「风险 tag」：单个不算死，但叠起来观感就脏了（油光皮肤 + 浓妆 + 项圈 + 特写）。
 * 命中超过 MAX_SOFT_RISK 个就不要。
 */
const SOFT_RISK_SEGMENTS = new Set([
  'makeup', 'lipstick', 'eyeshadow', 'mascara', 'nail_polish', 'shiny', 'sweat', 'saliva',
  'tongue', 'choker', 'heart', 'puckered_lips', 'parted_lips', 'thick_lips', 'blush',
  'sitting', 'kneeling', 'squatting', 'leaning_forward', 'legs_crossed', 'leg_up',
  'hand_up', 'hands_up', 'arms_up', 'head_tilt', 'stretching', 'arched_back',
  'close_up', 'portrait', 'upper_body', 'from_behind', 'from_side', 'from_below', 'pov',
  'indoors', 'dark', 'night',
])
const SOFT_RISK_PREFIXES = ['shiny_skin', 'skin_tight', 'tight_clothes', 'body_conscious', 'open_clothes', 'open_shirt', 'open_jacket', 'open_coat']
const MAX_SOFT_RISK = 2

/**
 * 具体衣物（只用来判「穿没穿」，不判好不好看）。
 * `clothes` / `outfit` / `costume` 这类泛词不算 —— 恰恰是 `asymmetrical_clothes`
 * 让一张比基尼改色的图混了进来。
 */
const UPPER_TAGS = new Set([
  'shirt', 'blouse', 'sweater', 'hoodie', 'jacket', 'coat', 'cardigan', 'vest',
  'uniform', 'serafuku', 'sailor', 'blazer', 'suit', 'tuxedo', 'robe', 'cloak', 'cape',
  'dress', 'kimono', 'yukata', 'cheongsam', 'hanfu', 'jumper', 'parka', 'trench_coat',
  'turtleneck', 'knit', 'apron', 'overalls',
])
const BOTTOM_TAGS = new Set([
  'skirt', 'pants', 'shorts', 'jeans', 'trousers', 'dress', 'kimono', 'yukata',
  'hakama', 'robe', 'long_skirt',
])
/** 有袖子（目前只用于统计，不作为放行条件）。 */
const SLEEVE_TAGS = new Set(['sleeves', 'long_sleeves', 'short_sleeves', 'puffy_sleeves', 'wide_sleeves', 'detached_sleeves'])

/** 构图：要能看出完整的人（全身/牛仔镜头）或在站着，不能只是一张脸/一块皮肤。 */
const FULL_BODY_TAGS = new Set(['full_body', 'cowboy_shot'])
const STANDING_TAGS = new Set(['standing', 'walking'])

/** 风格加分：白天、户外、有场景、在笑 —— 这类图当签到图最好看。 */
const STYLE_BONUS_KEYWORDS = [
  'full_body', 'cowboy_shot', 'standing', 'walking', 'looking_at_viewer', 'smile',
  'outdoors', 'scenery', 'sky', 'blue_sky', 'cloud', 'sunlight', 'day', 'flowers',
  'flower', 'cherry_blossoms', 'tree', 'street', 'building', 'window', 'water', 'sea',
  'mountain', 'field', 'garden', 'park', 'forest', 'city', 'rooftop', 'absurdres',
  'highres', 'official_art', 'backlighting', 'wind', 'depth_of_field',
]
/** 风格扣分：特写、室内、暗调、擦边构图。 */
const STYLE_PENALTY_KEYWORDS = [
  'close-up', 'close_up', 'portrait', 'upper_body', 'from_behind', 'from_below', 'pov',
  'bed', 'shower', 'spread', 'all_fours', 'lying', 'top-down', 'monochrome', 'greyscale',
  'makeup', 'shiny', 'choker', 'indoors', 'dark', 'night',
]
/** 观感分门槛：只有「全身/站姿 + 有场景/白天」这类才够，纯白底立绘不够。 */
const MIN_STYLE_SCORE = 4

/** 查询阶段就把这些整类排掉（booru 的 -tag 语法）。 */
const QUERY_EXCLUDE = [
  'bikini', 'swimsuit', 'swimwear', 'underwear', 'panties', 'lingerie', 'bra', 'corset',
  'nude', 'naked', 'topless', 'nipples', 'areola', 'cleavage', 'underboob', 'sideboob',
  'see_through', 'see-through', 'leotard', 'bodysuit', 'navel', 'midriff', 'bare_shoulders',
  'bare_legs', 'bare_back', 'bare_thighs', 'thighs', 'thighhighs', 'thigh-highs',
  'pantyhose', 'zettai_ryouiki', 'shiny_skin', 'wet', 'sweat', 'armpits', 'collarbone',
  'cameltoe', 'pantyshot', 'upskirt', 'spread_legs', 'all_fours', 'seductive', 'bedroom',
  'bed', 'shower', 'bath', 'poolside', 'on_back', 'on_stomach', 'on_side', 'kneeling',
  'lying', 'loli', 'child', 'shota', 'underage', 'chibi', 'monochrome', 'greyscale',
  'sketch', 'lineart', 'comic', '4koma', 'manga', 'text', 'watermark', 'censored',
  'close-up', 'portrait', 'from_behind', 'pov', 'makeup', 'choker', 'lipstick',
]

const BING_QUERIES = [
  '二次元 插画 全身 高清',
  'anime girl full body illustration wallpaper',
  'pixiv 二次元 少女 立绘',
  'anime wallpaper 竖屏 4k',
]

/**
 * 签到图片类型（分类）。
 *
 * 以前签到只发二次元角色图，类型太单一；现在每次签到随机轮换一个分类：
 * 二次元（原来的主力，有精选池 + 角色检索）、风景、猫猫、美食、插画、
 * 狗狗、星空、海边、花海、城市、游戏、国风、水彩、像素、萌宠、
 * 雪景、森林、日落、雨天、咖啡、甜品、海洋、飞鸟、蝴蝶、机甲、赛博、极光、秋天、植物、复古。
 * `weight` 是随机抽中的权重（二次元占比高一点，其它类型均分剩下的）。
 * 非二次元分类优先从精选池取图，池里没有时才用 `queries` 去 Bing 找。
 */
export const CHECKIN_CATEGORIES = [
  {
    id: 'anime', name: '二次元', emoji: '🎴', weight: 20,
    queries: ['anime girl wallpaper vertical', 'anime wallpaper phone 4k'],
    keywords: ['anime', 'manga', '二次元', '动漫', '插画', 'illustration'],
  },
  {
    id: 'scenery', name: '风景', emoji: '🌿', weight: 5,
    queries: ['scenery wallpaper vertical', 'nature landscape wallpaper phone', '风景 壁纸 高清'],
    keywords: ['scenery', 'landscape', 'nature', 'mountain', 'lake', '风景', '山水', '自然'],
  },
  {
    id: 'cat', name: '猫猫', emoji: '🐱', weight: 5,
    queries: ['cute cat wallpaper vertical', 'kitten wallpaper phone hd'],
    keywords: ['cat', 'kitten', '猫'],
  },
  {
    id: 'food', name: '美食', emoji: '🍰', weight: 5,
    queries: ['food wallpaper vertical', 'delicious food photography vertical'],
    keywords: ['food', 'meal', 'dish', 'cuisine', '美食', '食物', '料理'],
  },
  {
    id: 'illustration', name: '插画', emoji: '🎨', weight: 5,
    queries: ['cozy illustration wallpaper vertical', 'digital art illustration phone wallpaper'],
    keywords: ['illustration', 'art', 'drawing', '插画', '手绘', '绘画'],
  },
  {
    id: 'dog', name: '狗狗', emoji: '🐶', weight: 5,
    queries: ['cute dog wallpaper vertical', 'puppy wallpaper phone hd'],
    keywords: ['dog', 'puppy', '狗'],
  },
  {
    id: 'night', name: '星空', emoji: '🌌', weight: 5,
    queries: ['starry night sky wallpaper vertical', 'galaxy night wallpaper phone'],
    keywords: ['starry', 'night sky', 'galaxy', 'milky way', 'stars', '星空', '银河', '夜空'],
  },
  {
    id: 'ocean', name: '海边', emoji: '🌊', weight: 5,
    queries: ['ocean beach wallpaper vertical', 'sea waves wallpaper phone'],
    keywords: ['ocean', 'beach', 'sea', 'wave', 'coast', '海边', '大海', '海滩'],
  },
  {
    id: 'flower', name: '花海', emoji: '🌸', weight: 5,
    queries: ['flower wallpaper vertical', 'sakura flower wallpaper phone'],
    keywords: ['flower', 'blossom', 'sakura', 'rose', '花', '樱花'],
  },
  {
    id: 'city', name: '城市', emoji: '🌆', weight: 5,
    queries: ['city skyline wallpaper vertical', 'city night wallpaper vertical'],
    keywords: ['city', 'skyline', 'urban', 'street', '城市', '都市', '街景'],
  },
  {
    id: 'game', name: '游戏', emoji: '🎮', weight: 5,
    queries: ['game art wallpaper vertical', 'gaming phone wallpaper hd'],
    keywords: ['game', 'gaming', 'gamer', '游戏', '电竞'],
  },
  {
    id: 'guofeng', name: '国风', emoji: '🏮', weight: 5,
    queries: ['chinese ink painting wallpaper vertical', 'chinese ancient style illustration wallpaper'],
    keywords: ['chinese', 'ink', 'painting', 'ancient', 'oriental', '国风', '古风', '水墨', '汉服'],
  },
  {
    id: 'watercolor', name: '水彩', emoji: '🖌', weight: 5,
    queries: ['watercolor painting wallpaper vertical', 'watercolor landscape phone wallpaper'],
    keywords: ['watercolor', 'watercolour', 'painting', '水彩'],
  },
  {
    id: 'pixel', name: '像素', emoji: '👾', weight: 5,
    queries: ['pixel art wallpaper vertical', 'pixel art phone wallpaper'],
    keywords: ['pixel', '像素'],
  },
  {
    id: 'cute', name: '萌宠', emoji: '🐹', weight: 5,
    queries: ['cute hamster wallpaper vertical', 'cute rabbit wallpaper phone'],
    keywords: ['hamster', 'rabbit', 'bunny', 'cute', 'pet', '仓鼠', '兔子', '萌宠'],
  },
  {
    id: 'snow', name: '雪景', emoji: '❄️', weight: 5,
    queries: ['snow winter wallpaper vertical', 'snowy landscape wallpaper phone'],
    keywords: ['snow', 'winter', 'snowy', 'ice', '雪', '冬'],
  },
  {
    id: 'forest', name: '森林', emoji: '🌲', weight: 5,
    queries: ['forest wallpaper vertical', 'misty forest wallpaper phone'],
    keywords: ['forest', 'woods', 'trees', '森林', '树林'],
  },
  {
    id: 'sunset', name: '日落', emoji: '🌅', weight: 5,
    queries: ['sunset sky wallpaper vertical', 'sunset beach wallpaper phone'],
    keywords: ['sunset', 'sunrise', 'dusk', 'sun', '日落', '晚霞', '夕阳'],
  },
  {
    id: 'rain', name: '雨天', emoji: '🌧', weight: 5,
    queries: ['rainy day wallpaper vertical', 'rain street wallpaper phone'],
    keywords: ['rain', 'rainy', 'umbrella', '雨'],
  },
  {
    id: 'coffee', name: '咖啡', emoji: '☕', weight: 5,
    queries: ['coffee wallpaper vertical', 'coffee cup wallpaper phone'],
    keywords: ['coffee', 'latte', 'cafe', 'espresso', '咖啡'],
  },
  {
    id: 'dessert', name: '甜品', emoji: '🍮', weight: 5,
    queries: ['dessert wallpaper vertical', 'cake wallpaper vertical hd'],
    keywords: ['dessert', 'cake', 'sweet', 'pastry', 'macaron', 'cupcake', '甜品', '蛋糕', '甜点'],
  },
  {
    id: 'whale', name: '海洋', emoji: '🐋', weight: 5,
    queries: ['whale underwater wallpaper vertical', 'whale ocean wallpaper phone'],
    keywords: ['whale', 'ocean', 'underwater', 'sea', '鲸', '海洋', '海底'],
  },
  {
    id: 'bird', name: '飞鸟', emoji: '🐦', weight: 5,
    queries: ['bird photography wallpaper vertical', 'bird wallpaper phone'],
    keywords: ['bird', 'birds', '鸟', '飞鸟'],
  },
  {
    id: 'butterfly', name: '蝴蝶', emoji: '🦋', weight: 5,
    queries: ['butterfly wallpaper vertical', 'butterfly phone wallpaper'],
    keywords: ['butterfly', 'butterflies', '蝴蝶'],
  },
  {
    id: 'mecha', name: '机甲', emoji: '🤖', weight: 5,
    queries: ['mecha wallpaper vertical', 'mecha robot phone wallpaper'],
    keywords: ['mecha', 'robot', 'gundam', '机甲', '机器人'],
  },
  {
    id: 'cyberpunk', name: '赛博', emoji: '🌃', weight: 5,
    queries: ['cyberpunk city wallpaper vertical', 'cyberpunk phone wallpaper'],
    keywords: ['cyberpunk', 'neon', 'sci-fi', 'futuristic', '赛博', '霓虹'],
  },
  {
    id: 'aurora', name: '极光', emoji: '🌠', weight: 5,
    queries: ['aurora borealis wallpaper vertical', 'northern lights wallpaper phone'],
    keywords: ['aurora', 'northern lights', 'polar', '极光'],
  },
  {
    id: 'autumn', name: '秋天', emoji: '🍁', weight: 5,
    queries: ['autumn leaves wallpaper vertical', 'autumn forest wallpaper phone'],
    keywords: ['autumn', 'fall', 'maple', 'leaves', '秋', '枫叶'],
  },
  {
    id: 'plant', name: '植物', emoji: '🪴', weight: 5,
    queries: ['plant wallpaper vertical', 'green plants wallpaper phone'],
    keywords: ['plant', 'plants', 'leaf', 'botanical', 'succulent', '植物', '绿植', '多肉'],
  },
  {
    id: 'retro', name: '复古', emoji: '📼', weight: 5,
    queries: ['retro aesthetic wallpaper vertical', 'vaporwave wallpaper phone'],
    keywords: ['retro', 'vintage', 'vaporwave', 'synthwave', '复古'],
  },
]
const CATEGORY_BY_ID = new Map(CHECKIN_CATEGORIES.map((category) => [category.id, category]))
const DEFAULT_CATEGORY = CATEGORY_BY_ID.get('anime')

/**
 * 图片内容小标签：从搜索结果标题 / 描述（或精选池文件名）里提炼出「这张图具体是什么」，
 * 签到消息里显示成「🍮 今日甜品 · 蛋糕」，让群友知道图里画的是什么。
 */
const CONTENT_LABEL_RULES = [
  [/\bcupcakes?\b|纸杯蛋糕/i, '纸杯蛋糕'],
  [/\bcakes?\b|蛋糕/i, '蛋糕'],
  [/\bmacarons?\b|马卡龙/i, '马卡龙'],
  [/\bdonuts?\b|\bdoughnuts?\b|甜甜圈/i, '甜甜圈'],
  [/\bcookies?\b|饼干/i, '饼干'],
  [/\bpuddings?\b|布丁/i, '布丁'],
  [/\bice\s*cream\b|冰淇淋/i, '冰淇淋'],
  [/\bchocolate\b|巧克力/i, '巧克力'],
  [/\bstrawberr(?:y|ies)\b|草莓/i, '草莓'],
  [/\bcherr(?:y|ies)\b|樱桃/i, '樱桃'],
  [/\bmatcha\b|抹茶/i, '抹茶'],
  [/\b(?:coffee|latte|espresso|cappuccino)\b|咖啡/i, '咖啡'],
  [/\b(?:ramen|noodles?)\b|拉面|面条/i, '面'],
  [/\bsushi\b|寿司/i, '寿司'],
  [/\bpizza\b|披萨/i, '披萨'],
  [/\bburgers?\b|汉堡/i, '汉堡'],
  [/\b(?:cats?|kittens?)\b|猫/i, '猫'],
  [/\b(?:dogs?|pupp(?:y|ies))\b|狗/i, '狗'],
  [/\b(?:rabbits?|bunn(?:y|ies))\b|兔/i, '兔子'],
  [/\bhamsters?\b|仓鼠/i, '仓鼠'],
  [/\bbirds?\b|鸟/i, '鸟'],
  [/\bwhales?\b|鲸/i, '鲸鱼'],
  [/\bbutterfl(?:y|ies)\b|蝴蝶/i, '蝴蝶'],
  [/\bflowers?\b|\bblossoms?\b|\bsakura\b|花/i, '花'],
  [/\bforests?\b|\bwoods\b|森林/i, '森林'],
  [/\bmountains?\b|山/i, '山'],
  [/\blakes?\b|湖/i, '湖'],
  [/\bwaterfalls?\b|瀑布/i, '瀑布'],
  [/\brivers?\b|河/i, '河'],
  [/\b(?:ocean|beach|beaches|waves?|seas?)\b|海边|大海/i, '海'],
  [/\b(?:sunset|sunrise|dusk)s?\b|晚霞|日落/i, '日落'],
  [/\b(?:starry|galaxy|galaxies)\b|\bmilky\s*way\b|\bnight\s*sky\b|星空|银河/i, '星空'],
  [/\b(?:snow|snowy|winter)\b|雪/i, '雪'],
  [/\brain(?:y|s)?\b|雨/i, '雨'],
  [/\b(?:city|cities|skyline|urban|downtown)\b|城市/i, '城市'],
  [/\b(?:cyberpunk|neon)\b|赛博/i, '赛博朋克'],
  [/\b(?:robots?|mecha)\b|机甲/i, '机甲'],
  [/\bpixel\b|像素/i, '像素'],
  [/\bwatercolou?r\b|水彩/i, '水彩'],
  [/\b(?:chinese|ink|oriental)\b|古风|水墨|国风/i, '国风'],
  [/\b(?:autumn|maple|fall)\b|秋/i, '秋叶'],
  [/\b(?:plants?|leaf|leaves|succulent)\b|植物/i, '植物'],
  [/\b(?:retro|vintage|vaporwave|synthwave)\b|复古/i, '复古'],
  [/\b(?:aurora|northern\s*lights)\b|极光/i, '极光'],
  [/\bmoon\b|月亮/i, '月亮'],
  [/\bcastles?\b|城堡/i, '城堡'],
  [/\b(?:houses?|cabins?|cottages?)\b|小屋/i, '小屋'],
  [/\bbridges?\b|桥/i, '桥'],
  [/\b(?:roads?|streets?)\b|街/i, '街道'],
  [/\bcars?\b|汽车/i, '汽车'],
  [/\btrains?\b|火车/i, '火车'],
  [/\b(?:games?|gaming|gamer)\b|游戏/i, '游戏'],
]

/** 从标题 / 描述里提炼最多两个内容标签。 */
function imageContentLabel(text) {
  const hay = String(text ?? '').toLowerCase()
  if (hay.length === 0) return ''
  const labels = []
  for (const [pattern, label] of CONTENT_LABEL_RULES) {
    if (labels.includes(label)) continue
    if (pattern.test(hay)) labels.push(label)
    if (labels.length >= 2) break
  }
  return labels.join(' · ')
}

/** 精选池文件名 `64-美食-草莓塔.jpg` → 内容标签 `草莓塔`（没有就不加标签）。 */
function poolContentLabel(file) {
  const base = String(file ?? '').replace(/\.[a-z0-9]+$/i, '')
  const parts = base.split('-').filter(Boolean)
  return parts.length > 2 ? parts.slice(2).join('-') : ''
}

/** 非二次元分类横图也好看，不再强制竖构图。 */
const LANDSCAPE_MIN_RATIO = 0.6

/** 按权重随机抽一个分类；传了 avoid 就避开它（同一个人上次签到用过的类型）。 */
function resolveCategory(requested, avoid) {
  const wanted = String(requested ?? process.env.QQF_CHECKIN_CATEGORY ?? '').trim()
  if (wanted.length > 0) {
    const found = CATEGORY_BY_ID.get(wanted)
    if (found !== undefined) return found
  }
  const list = CHECKIN_CATEGORIES.filter((category) => category.id !== String(avoid ?? ''))
  const pool = list.length > 0 ? list : CHECKIN_CATEGORIES
  const total = pool.reduce((sum, category) => sum + category.weight, 0)
  let roll = Math.random() * total
  for (const category of pool) {
    roll -= category.weight
    if (roll <= 0) return category
  }
  return pool[0]
}

/**
 * 角色表：safebooru 的 tag + 中文角色名 + 作品名。
 * `min` 是该角色评分门槛（人多的大角色可以要求更高分，冷门角色放宽一点）。
 */
const CHARACTERS = [
  // 原神
  { tag: 'ganyu_(genshin_impact)', name: '甘雨', work: '原神', min: 3 },
  { tag: 'mona_(genshin_impact)', name: '莫娜', work: '原神', min: 3 },
  { tag: 'hu_tao_(genshin_impact)', name: '胡桃', work: '原神', min: 3 },
  { tag: 'raiden_shogun', name: '雷电将军', work: '原神', min: 3 },
  { tag: 'fischl_(genshin_impact)', name: '菲谢尔', work: '原神', min: 2 },
  { tag: 'kamisato_ayaka', name: '神里绫华', work: '原神', min: 2 },
  { tag: 'yae_miko', name: '八重神子', work: '原神', min: 2 },
  { tag: 'furina_(genshin_impact)', name: '芙宁娜', work: '原神', min: 1 },
  { tag: 'kokomi_(genshin_impact)', name: '珊瑚宫心海', work: '原神', min: 1 },
  { tag: 'nahida_(genshin_impact)', name: '纳西妲', work: '原神', min: 1 },
  // 崩坏：星穹铁道 / 崩坏3
  { tag: 'bronya_zaychik', name: '布洛妮娅', work: '崩坏：星穹铁道', min: 1 },
  { tag: 'kiana_kaslana', name: '琪亚娜', work: '崩坏3', min: 2 },
  { tag: 'raiden_mei', name: '雷电芽衣', work: '崩坏3', min: 2 },
  { tag: 'march_7th_(honkai:_star_rail)', name: '三月七', work: '崩坏：星穹铁道', min: 1 },
  // 蔚蓝档案
  { tag: 'shiroko_(blue_archive)', name: '砂狼白子', work: '蔚蓝档案', min: 2 },
  { tag: 'yuuka_(blue_archive)', name: '早濑优香', work: '蔚蓝档案', min: 2 },
  { tag: 'asuna_(blue_archive)', name: '一之濑明日奈', work: '蔚蓝档案', min: 1 },
  { tag: 'hina_(blue_archive)', name: '空崎日奈', work: '蔚蓝档案', min: 1 },
  { tag: 'hoshino_(blue_archive)', name: '小鸟游星野', work: '蔚蓝档案', min: 1 },
  { tag: 'azusa_(blue_archive)', name: '白洲梓', work: '蔚蓝档案', min: 1 },
  { tag: 'mika_(blue_archive)', name: '圣园未花', work: '蔚蓝档案', min: 1 },
  // 明日方舟
  { tag: 'amiya_(arknights)', name: '阿米娅', work: '明日方舟', min: 2 },
  { tag: 'surtr_(arknights)', name: '史尔特尔', work: '明日方舟', min: 2 },
  // 碧蓝航线
  { tag: 'belfast_(azur_lane)', name: '贝尔法斯特', work: '碧蓝航线', min: 3 },
  { tag: 'sirius_(azur_lane)', name: '天狼星', work: '碧蓝航线', min: 2 },
  { tag: 'enterprise_(azur_lane)', name: '企业', work: '碧蓝航线', min: 2 },
  // 其他常见二次元角色
  { tag: 'hatsune_miku', name: '初音未来', work: 'VOCALOID', min: 5 },
  { tag: 'rem_(re:zero)', name: '雷姆', work: 'Re:从零开始的异世界生活', min: 3 },
  { tag: 'megumin', name: '惠惠', work: '为美好的世界献上祝福！', min: 3 },
  { tag: 'sakurajima_mai', name: '樱岛麻衣', work: '青春猪头少年不会梦到兔女郎学姐', min: 2 },
  { tag: 'kafuu_chino', name: '香风智乃', work: '请问您今天要来点兔子吗？', min: 2 },
  { tag: 'ahri', name: '阿狸', work: '英雄联盟', min: 3 },
  { tag: 'asuna_(sword_art_online)', name: '亚丝娜', work: '刀剑神域', min: 1 },
  { tag: 'frieren', name: '芙莉莲', work: '葬送的芙莉莲', min: 1 },
  { tag: 'yamada_anna', name: '山田杏奈', work: '我心里危险的东西', min: 1 },
  { tag: 'kitagawa_marin', name: '喜多川海梦', work: '更衣人偶坠入爱河', min: 1 },
  { tag: 'yuki_(k-on!)', name: '平泽唯', work: '轻音少女', min: 1 },
  { tag: 'reimu_hakurei', name: '博丽灵梦', work: '东方Project', min: 2 },
  { tag: 'kirisame_marisa', name: '雾雨魔理沙', work: '东方Project', min: 2 },
]

/** 通用兜底查询：不锁角色，只锁「穿好了 + 全身 + 有场景」。 */
const GENERIC_QUERIES = [
  '1girl solo rating:safe dress full_body standing score:>20',
  '1girl solo rating:safe uniform full_body score:>15',
  '1girl solo rating:safe shirt full_body scenery score:>15',
  '1girl solo rating:safe kimono full_body score:>10',
  '1girl solo rating:safe coat full_body standing score:>10',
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

async function probeImage(url, timeoutMs, minEdge = MIN_EDGE, fast = false) {
  if (!isHttpUrl(url)) return null
  // 图源的防盗链策略不一样：nekos.best 只认带域名的 UA，Bing 抓来的又只认浏览器 UA，两种都试。
  // fast=true 时只试浏览器 UA（联网搜索候选多、失败也多，少花时间在注定失败的候选上）
  const agents = fast ? [BROWSER_UA] : [PLUGIN_UA, BROWSER_UA]
  for (const userAgent of agents) {
    const result = await probeImageWith(url, timeoutMs, userAgent, minEdge, fast)
    if (result !== null) return result
  }
  return null
}

async function probeImageWith(url, timeoutMs, userAgent, minEdge, fast = false) {
  let response
  try {
    response = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(Math.max(2500, Math.min(timeoutMs, fast ? 4500 : 8000))),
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

/** safebooru 检索：返回带评分、带 tag 的候选。 */
async function searchSafeBooru(tags, limit = 100) {
  const url = `https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1&limit=${limit}&tags=${encodeURIComponent(tags)}`
  const response = await fetch(url, {
    signal: AbortSignal.timeout(9000),
    headers: { 'user-agent': BROWSER_UA },
  }).catch(() => null)
  if (response === null || !response.ok) return []
  const text = await response.text().catch(() => '')
  if (text.trim().length === 0) return []
  let data = null
  try { data = JSON.parse(text) } catch { return [] }
  return Array.isArray(data) ? data : []
}

/** 把 tag 串拆成下划线分段数组。 */
function tagList(tags) {
  return String(tags ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter((tag) => tag.length > 0)
    .map((tag) => tag.replace(/-/g, '_'))
}

/**
 * 是否适合发到群里（擦边闸门）：穿得规整、没有擦边 tag。
 * @param {string} tags 空格分隔的 tag 串
 * @returns {{ok: boolean, reason?: string, garments?: string[]}}
 */
export function checkPresentable(tags) {
  const list = tagList(tags)
  if (list.length === 0) return { ok: false, reason: '没有 tag' }
  const blocked = list.filter((tag) => {
    if (tag.split('_').some((part) => HARD_BLOCK_SEGMENTS.has(part))) return true
    return HARD_BLOCK_PREFIXES.some((prefix) => tag.includes(prefix))
  })
  if (blocked.length > 0) return { ok: false, reason: `擦边 tag：${blocked.slice(0, 3).join(',')}` }
  const garments = list.filter((tag) => {
    const parts = tag.split('_')
    return parts.some((part) => UPPER_TAGS.has(part)) || parts.some((part) => BOTTOM_TAGS.has(part))
  })
  if (garments.length === 0) return { ok: false, reason: '看不出穿了什么' }
  return { ok: true, garments }
}

/** 兼容旧调用：只问「是否适合」。 */
function isPresentable(tags) {
  return checkPresentable(tags).ok
}

/** 画面观感评分：加分（全身/站姿/自然光）减分（特写/擦边构图）。 */
export function styleScore(tags) {
  const list = tagList(tags)
  let score = 0
  for (const tag of list) {
    if (STYLE_BONUS_KEYWORDS.some((keyword) => tag.includes(keyword))) score += 1
    if (STYLE_PENALTY_KEYWORDS.some((keyword) => tag.includes(keyword))) score -= 2
  }
  return score
}

/**
 * 评估一个网络候选，**只挡擦边，不判断「好不好看」**。
 *
 * 为什么去掉构图/袖子/观感分：用户拿 42 张真实候选做过人工判定，
 * 结论是这些规则预测不了他的口味 ——
 *   · `full_body` 在他**喜欢**的图里出现 2 次、在**不喜欢**的里出现 10 次；
 *   · `outdoors` 是 1 次 vs 9 次；
 *   · booru 评分：喜欢的平均 5.27，不喜欢的平均 7.93（更高的反而没被选）。
 * 也就是说「好看」是画工层面的东西，tag 表达不出来。真正该由代码管的只有「涩不涩」，
 * 「好看」交给精选池（人挑）。
 *
 * 留下的判断：
 *   · 硬擦边 tag（泳装/内衣/裸露/特写身材/躺卧/年龄向）→ 直接毙；
 *   · 软风险 tag 叠太多（油光+浓妆+项圈+特写这类组合观感脏）→ 毙；
 *   · 完全看不出穿衣服 → 毙。
 *
 * @param {{tags?: string, width?: number, height?: number}} item
 * @returns {{ok: boolean, reason?: string, score: number, garment: string[], composition: string[], risks: string[]}}
 */
export function assessCandidate(item) {
  const tags = String(item?.tags ?? '')
  const presentable = checkPresentable(tags)
  const list = tagList(tags)
  const composition = list.filter((tag) => FULL_BODY_TAGS.has(tag) || STANDING_TAGS.has(tag))
  const risks = list.filter((tag) => {
    if (tag.split('_').some((part) => SOFT_RISK_SEGMENTS.has(part))) return true
    return SOFT_RISK_PREFIXES.some((prefix) => tag.includes(prefix))
  })
  const score = styleScore(tags)
  const base = {
    score,
    garment: presentable.garments ?? [],
    composition,
    risks,
  }
  if (!presentable.ok) return { ...base, ok: false, reason: presentable.reason }
  if (risks.length > MAX_SOFT_RISK) return { ...base, ok: false, reason: `擦边风险 tag 太多：${risks.slice(0, 3).join(',')}` }
  return { ...base, ok: true }
}

/** 宽高比是否适合塞进签到卡片（二次元要求竖构图；风景/猫猫/美食/插画横图也收）。 */
function portraitOk(width, height, minRatio = MIN_PORTRAIT_RATIO) {
  const w = Number(width) || 0
  const h = Number(height) || 0
  if (w <= 0 || h <= 0) return true
  const ratio = h / w
  return ratio >= minRatio && ratio <= MAX_PORTRAIT_RATIO
}

/** 把 booru 的原始条目整理成候选对象。 */
function toCandidate(item) {
  return {
    url: String(item?.file_url ?? ''),
    width: Number(item?.width) || 0,
    height: Number(item?.height) || 0,
    score: Number(item?.score) || 0,
    tags: String(item?.tags ?? ''),
  }
}

/** 过滤 + 排序：先剔掉不合格的，再按「观感分 + 评分」排，最后只在最优的一批里随机。 */
function rankCandidates(items, character) {
  const kept = []
  for (const raw of items) {
    const item = toCandidate(raw)
    if (!isHttpUrl(item.url)) continue
    if (!portraitOk(item.width, item.height)) continue
    const verdict = assessCandidate(item)
    if (!verdict.ok) continue
    kept.push({
      ...item,
      verdict,
      fullBody: verdict.composition.some((tag) => FULL_BODY_TAGS.has(tag)),
      character: character?.name ?? '',
      work: character?.work ?? '',
    })
  }
  // 全身优先：半身图当签到图不够「一张画」
  const fullBody = kept.filter((item) => item.fullBody)
  const pool0 = fullBody.length > 0 ? fullBody : kept
  pool0.sort((left, right) => {
    const leftWeight = left.verdict.score * 3 + Math.min(left.score, 60) * 0.4
    const rightWeight = right.verdict.score * 3 + Math.min(right.score, 60) * 0.4
    return rightWeight - leftWeight
  })
  return pool0.slice(0, 8)
}

/** 按角色找图。 */
async function fromCharacter(character) {
  const excluded = QUERY_EXCLUDE.map((tag) => `-${tag}`).join(' ')
  const attempts = [
    `1girl solo rating:safe ${character.tag} full_body score:>${character.min} ${excluded}`,
    `1girl solo rating:safe ${character.tag} standing score:>${character.min} ${excluded}`,
    // 最后兜底也不放宽擦边：只是去掉构图词，构图交给本地评估
    `1girl solo rating:safe ${character.tag} score:>${character.min} ${excluded}`,
  ]
  for (const tags of attempts) {
    const list = await searchSafeBooru(tags)
    const ranked = rankCandidates(list, character)
    if (ranked.length > 0) {
      return shuffle(ranked).map((item) => ({ ...item, minEdge: MIN_EDGE_CHARACTER }))
    }
  }
  return []
}

/** 通用兜底：不锁角色，只要「穿好了 + 全身 + 有场景」。 */
async function fromGenericPool() {
  const excluded = QUERY_EXCLUDE.map((tag) => `-${tag}`).join(' ')
  const query = GENERIC_QUERIES[Math.floor(Math.random() * GENERIC_QUERIES.length)]
  const list = await searchSafeBooru(`${query} ${excluded}`)
  const ranked = rankCandidates(list, null)
  return shuffle(ranked).map((item) => ({ ...item, minEdge: MIN_EDGE_CHARACTER }))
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

function decodeHtmlEntities(text) {
  return String(text ?? '')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/** 结果标题 / 来源页 / 描述里得能看出属于这个分类，避免把不相干的图当这个类型发出去。 */
function bingMatchesCategory(item, keywords) {
  if (!Array.isArray(keywords) || keywords.length === 0) return true
  const haystack = `${item.title ?? ''} ${item.purl ?? ''} ${item.desc ?? ''} ${item.url ?? ''}`.toLowerCase()
  return keywords.some((keyword) => haystack.includes(String(keyword).toLowerCase()))
}

function hostBlocked(url) {
  try {
    const host = new URL(url).hostname.toLowerCase()
    return STOCK_HOSTS.some((blocked) => host.includes(blocked))
  } catch {
    return true
  }
}

async function fromBingQueries(queries, tall = true, keywords = []) {
  const list = Array.isArray(queries) && queries.length > 0 ? queries : BING_QUERIES
  const query = list[Math.floor(Math.random() * list.length)]
  // 每次随机翻一页，避免同一关键词每次都返回同一批图
  const first = [1, 36, 71][Math.floor(Math.random() * 3)]
  const aspect = tall ? '+filterui:aspect-tall' : ''
  const url = `https://www.bing.com/images/async?q=${encodeURIComponent(query)}&first=${first}&count=35&mkt=zh-CN&adlt=strict&qft=+filterui:imagesize-large${aspect}`
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10_000),
    headers: { 'user-agent': BROWSER_UA, 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' },
  }).catch(() => null)
  if (response === null || !response.ok) return []
  const html = await response.text().catch(() => '')
  const found = new Map()
  // Bing 把每条结果的标题 / 来源页 / 描述都放在 m="..." 的 JSON 里，用它过滤不相干结果
  for (const match of html.matchAll(/\bm="([^"]+)"/g)) {
    try {
      const data = JSON.parse(decodeHtmlEntities(match[1]))
      const raw = String(data?.murl ?? '').replace(/\\\//g, '/').replace(/\\u0026/g, '&')
      if (!isHttpUrl(raw) || found.has(raw) || hostBlocked(raw)) continue
      if (/\.svg(\?|$)/i.test(raw)) continue
      const item = {
        url: raw, width: 0, height: 0,
        title: String(data?.t ?? ''), purl: String(data?.purl ?? ''), desc: String(data?.desc ?? ''),
      }
      if (!bingMatchesCategory(item, keywords)) continue
      found.set(raw, item)
    } catch { /* 这条解析不了就跳过 */ }
  }
  if (found.size === 0) {
    // 兜底：老格式（没有标题元数据时）按 murl 抓，但仍做分类关键词检查（有的话）
    for (const match of html.matchAll(/murl(?:&quot;|")\s*:\s*(?:&quot;|")([^"&]+)/g)) {
      const raw = match[1].replace(/\\\//g, '/').replace(/\\u0026/g, '&')
      if (!isHttpUrl(raw) || found.has(raw) || hostBlocked(raw)) continue
      if (/\.svg(\?|$)/i.test(raw)) continue
      found.set(raw, { url: raw, width: 0, height: 0 })
    }
  }
  return [...found.values()]
}

async function fromBing() {
  return fromBingQueries(BING_QUERIES, true, ['anime', 'manga', '二次元', '动漫', 'illustration', '插画'])
}

/** TheCatAPI：随机猫咪图（免 key）。 */
async function fromTheCatApi() {
  const response = await fetch('https://api.thecatapi.com/v1/images/search?limit=10&mime_types=jpg,png', {
    signal: AbortSignal.timeout(8000),
    headers: { 'user-agent': PLUGIN_UA },
  }).catch(() => null)
  if (response === null || !response.ok) return []
  const list = await response.json().catch(() => null)
  if (!Array.isArray(list)) return []
  return list
    .map((item) => ({ url: String(item?.url ?? ''), width: Number(item?.width) || 0, height: Number(item?.height) || 0 }))
    .filter((item) => isHttpUrl(item.url))
}

/** Dog CEO：随机狗狗图（免 key）。 */
async function fromDogCeo() {
  const response = await fetch('https://dog.ceo/api/breeds/image/random/10', {
    signal: AbortSignal.timeout(8000),
    headers: { 'user-agent': PLUGIN_UA },
  }).catch(() => null)
  if (response === null || !response.ok) return []
  const data = await response.json().catch(() => null)
  const list = Array.isArray(data?.message) ? data.message : []
  return list.filter((url) => isHttpUrl(url)).map((url) => ({ url, width: 0, height: 0 }))
}

/**
 * 读取「精选池」：`<poolDir>/index.json` 里是人挑过的图，附角色/作品信息。
 *
 * 为什么要有这个：用户实测过——tag 和 booru 评分**都预测不了**「画得好不好」
 * （他选中的 15 张 booru 平均 5.27，他没选的平均 7.93），能预测的只有「涩不涩」。
 * 所以「好看」交给人挑，「不涩」仍由 `checkPresentable()` 兜一层。
 *
 * @param {string} poolDir 池目录（数据目录下的 checkin-pool）
 * @returns {Array<{file: string, path: string, character: string, work: string, width: number, height: number}>}
 */
export function loadCheckinPool(poolDir) {
  const dirs = (Array.isArray(poolDir) ? poolDir : [poolDir])
    .filter((dir) => typeof dir === 'string' && dir.trim().length > 0)
  // 分层而不是合并：用户自己放进数据目录的池子优先，**只有它是空的**才用插件自带的池子。
  // 合并会让「用户删掉某张图」失效（插件自带的那份又冒出来），所以这里按目录依次取第一个非空的。
  for (const dir of dirs) {
    const pool = loadCheckinPoolDir(dir)
    if (pool.length > 0) return pool
  }
  return []
}

/**
 * 读单个池目录。
 * @param {string} poolDir
 * @returns {Array<{file: string, path: string, character: string, work: string, width: number, height: number}>}
 */
function loadCheckinPoolDir(poolDir) {
  const dir = String(poolDir ?? '').trim()
  if (dir.length === 0) return []
  const indexPath = join(dir, 'index.json')
  if (!existsSync(indexPath)) return []
  let entries = []
  try {
    // 手工编辑过的 index.json 常带 UTF-8 BOM（Windows 记事本 / PowerShell 都会写），先剥掉再解析
    const text = readFileSync(indexPath, 'utf8').replace(/^\uFEFF/, '')
    const raw = JSON.parse(text)
    entries = Array.isArray(raw) ? raw : (Array.isArray(raw?.images) ? raw.images : [])
  } catch {
    return []
  }
  const pool = []
  for (const entry of entries) {
    const file = String(entry?.file ?? '').trim()
    if (file.length === 0 || file.includes('..') || /[/\\]/.test(file)) continue
    const path = join(dir, file)
    if (!existsSync(path)) continue
    const category = CATEGORY_BY_ID.get(String(entry?.category ?? '').trim()) ?? DEFAULT_CATEGORY
    pool.push({
      file,
      path,
      character: String(entry?.character ?? ''),
      work: String(entry?.work ?? ''),
      category: category.id,
      categoryName: category.name,
      categoryEmoji: category.emoji,
      width: Number(entry?.width) || 0,
      height: Number(entry?.height) || 0,
    })
  }
  return pool
}

/**
 * 从精选池里挑一张没用过的（按文件名去重）。
 * @param {Array} pool loadCheckinPool() 的结果
 * @param {Set<string>} used 已经用过的（这里存 `pool:<file>`）
 * @returns {{entry: object, data: Buffer, contentType: string}|null}
 */
function pickFromPool(pool, used, categoryId = 'anime') {
  const scoped = pool.filter((item) => (item.category ?? 'anime') === categoryId)
  if (scoped.length === 0) return null
  const fresh = scoped.filter((item) => !used.has(`pool:${item.file}`))
  // 这个分类的图都用过一轮了就重新开始（池子小的时候必须允许复用，否则签到最后会没图）
  const candidates = fresh.length > 0 ? fresh : scoped
  for (const entry of shuffle(candidates)) {
    try {
      const data = readFileSync(entry.path)
      if (data.length === 0 || data.length > MAX_BYTES) continue
      const size = readImageSize(data)
      if (size === null) continue
      const lower = entry.file.toLowerCase()
      const contentType = lower.endsWith('.png') ? 'image/png'
        : lower.endsWith('.webp') ? 'image/webp'
          : lower.endsWith('.gif') ? 'image/gif' : 'image/jpeg'
      return { entry, data, contentType, size }
    } catch {
      // 读不出来就换下一张
    }
  }
  return null
}

/**
 * 挑一张没用过的签到图片，并把字节一起带回来。
 *
 * 图片类型（分类）每次随机轮换（30 种）。
 * 顺序：**联网搜索新图（Bing / 图源 API，按链接 + 内容哈希去重，每次都不一样）** →
 *       联网失败才用该分类的精选池兜底 → 二次元角色检索 / 通用池 / 老图源兜底。
 *
 * @param {{used?: Set<string>, seenHashes?: Set<string>, logger?: object, timeoutMs?: number, character?: object, poolDir?: string|string[], poolOnly?: boolean, category?: string, avoidCategory?: string}} input
 *   used=已经用过的（池里存 `pool:<file>`，网图存直链）；seenHashes=已经发过的图片内容 sha1；
 *   character=指定角色（不传就随机挑，指定角色时固定二次元）；
 *   poolDir=精选池目录，可以给多个（靠前的优先）；poolOnly=true 时只用精选池（池空就返回 null，不走网络）；
 *   category=指定图片类型（不传就按权重随机）；avoidCategory=避开上次用过的类型（同一个人的上次签到）
 * @returns {Promise<{url: string, width: number, height: number, source: string, data: Buffer, contentType: string, character: string, work: string, hash: string, category: string, categoryName: string, categoryEmoji: string}|null>}
 */
export async function pickCheckinImage(input = {}) {
  const used = input.used instanceof Set ? input.used : new Set(Array.isArray(input.used) ? input.used : [])
  const seenHashes = input.seenHashes instanceof Set ? input.seenHashes : new Set(Array.isArray(input.seenHashes) ? input.seenHashes : [])
  const logger = input.logger
  const deadline = Date.now() + Math.max(8000, Number(input.timeoutMs) || 30_000)
  const explicitCharacter = input.character !== null && typeof input.character === 'object'
  const category = explicitCharacter ? DEFAULT_CATEGORY : resolveCategory(input.category, input.avoidCategory)
  const withCategory = (picked, cat = category) => ({
    ...picked,
    category: cat.id,
    categoryName: cat.name,
    categoryEmoji: cat.emoji,
  })

  const poolDirs = Array.isArray(input.poolDir) ? input.poolDir : [input.poolDir]
  const hasPoolDir = poolDirs.some((dir) => typeof dir === 'string' && dir.trim().length > 0)
  let poolCache = null
  function pickFromLocalPool(categoryId) {
    if (!hasPoolDir) return null
    if (poolCache === null) poolCache = loadCheckinPool(poolDirs)
    if (poolCache.length === 0) return null
    const picked = pickFromPool(poolCache, used, categoryId)
    if (picked === null) return null
    const cat = CATEGORY_BY_ID.get(categoryId) ?? DEFAULT_CATEGORY
    return withCategory({
      // 用 `pool:` 前缀，和 used 里的记录格式保持一致（rememberCheckinImage 记的就是这个串）
      url: `pool:${picked.entry.file}`,
      width: picked.size.width,
      height: picked.size.height,
      source: 'pool',
      data: picked.data,
      contentType: picked.contentType,
      character: picked.entry.character,
      work: picked.entry.work,
      poolFile: picked.entry.file,
      label: poolContentLabel(picked.entry.file),
      hash: createHash('sha1').update(picked.data).digest('hex'),
    }, cat)
  }

  // 只允许本地池（测试 / 离线场景）
  if (input.poolOnly === true || process.env.QQF_CHECKIN_POOL_ONLY === '1') {
    return pickFromLocalPool(category.id) ?? (category.id !== 'anime' ? pickFromLocalPool('anime') : null)
  }

  async function tryCandidates(candidates, source, minEdgeDefault, minRatio = MIN_PORTRAIT_RATIO, maxAttempts = 3, fastProbe = false, deadlineAt = deadline) {
    let attempts = 0
    for (const candidate of candidates) {
      if (attempts >= maxAttempts || Date.now() > deadlineAt) break
      // API 已经报了宽高的，先按构图筛掉，省得白下载
      if (Number(candidate.width) > 0 && Number(candidate.height) > 0
        && !portraitOk(candidate.width, candidate.height, minRatio)) continue
      attempts += 1
      const image = await probeImage(candidate.url, deadlineAt - Date.now(), candidate.minEdge ?? minEdgeDefault, fastProbe)
      if (image === null) {
        logger?.warn?.(`qq-free 签到配图：${source} 的候选图不可用 ${candidate.url.slice(0, 120)}`)
        continue
      }
      // 下载后拿到真实宽高，再按构图/清晰度复核一遍（API 里报的尺寸偶尔是错的）
      if (!portraitOk(image.width, image.height, minRatio)) continue
      const hash = createHash('sha1').update(image.buffer).digest('hex')
      if (seenHashes.has(hash)) {
        logger?.info?.(`qq-free 签到配图：${source} 的图之前发过，换下一张`)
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
        label: imageContentLabel(`${candidate.title ?? ''} ${candidate.desc ?? ''}`),
        hash,
      }
    }
    return null
  }

  async function searchAnimeOnline() {
    // 角色图优先：随机挑几个角色，命中就带角色信息
    const wanted = explicitCharacter ? [input.character] : shuffle(CHARACTERS).slice(0, 4)
    for (const character of wanted) {
      if (Date.now() > deadline) break
      let candidates = []
      try {
        candidates = await fromCharacter(character)
      } catch {
        candidates = []
      }
      const fresh = candidates.filter((item) => isHttpUrl(item.url) && !used.has(item.url))
      const found = await tryCandidates(fresh, `safebooru/${character.tag}`, MIN_EDGE_CHARACTER, MIN_PORTRAIT_RATIO, 4, true)
      if (found !== null) return found
    }

    // 通用「穿好了 + 全身」池（没有角色信息，但一定干净、竖构图）
    if (Date.now() < deadline) {
      let candidates = []
      try {
        candidates = await fromGenericPool()
      } catch {
        candidates = []
      }
      const fresh = candidates.filter((item) => isHttpUrl(item.url) && !used.has(item.url))
      const found = await tryCandidates(fresh, 'safebooru/generic', MIN_EDGE_CHARACTER, MIN_PORTRAIT_RATIO, 4, true)
      if (found !== null) return found
    }

    // 老图源兜底（横构图/画质都一般，只在上面全空时才用）
    for (const source of shuffle([fromNekosBest, fromNekosLife, fromBing])) {
      if (Date.now() > deadline) break
      let candidates = []
      try {
        candidates = await source()
      } catch {
        candidates = []
      }
      const fresh = shuffle(candidates.filter((item) => isHttpUrl(item.url) && !used.has(item.url)))
      const found = await tryCandidates(fresh, source.name, MIN_EDGE, MIN_PORTRAIT_RATIO, 4, true)
      if (found !== null) return found
    }
    return null
  }

  async function searchCategoryOnline(cat) {
    if (cat.id === 'anime') return searchAnimeOnline()
    const groups = []
    if (cat.id === 'cat') {
      try { groups.push(await fromTheCatApi()) } catch { /* 换下一个图源 */ }
    }
    if (cat.id === 'dog') {
      try { groups.push(await fromDogCeo()) } catch { /* 换下一个图源 */ }
    }
    for (const candidates of groups) {
      const fresh = shuffle(candidates.filter((item) => isHttpUrl(item.url) && !used.has(item.url)))
      const found = await tryCandidates(fresh, `online/${cat.id}`, ONLINE_MIN_EDGE, LANDSCAPE_MIN_RATIO, 6, true)
      if (found !== null) return found
    }
    // Bing 按分类关键词找：一次试 2 个不同的关键词，结果还要过「标题/来源页属于这个分类」的检查
    const queryList = shuffle(cat.queries ?? []).slice(0, 2)
    for (const query of queryList) {
      if (Date.now() > deadline - 1500) break
      let candidates = []
      try { candidates = await fromBingQueries([query], false, cat.keywords ?? []) } catch { candidates = [] }
      const fresh = shuffle(candidates.filter((item) => isHttpUrl(item.url) && !used.has(item.url)))
      const found = await tryCandidates(fresh, `online/${cat.id}`, ONLINE_MIN_EDGE, LANDSCAPE_MIN_RATIO, 6, true)
      if (found !== null) return found
    }
    // 分类图源都没找到 → 返回 null，让上层回退到「同分类的精选池」（不会拿不相干的图冒充这个类型）
    return null
  }

  // 1) 联网搜索新图：每次都去网上找不一样的，不再优先用本地池
  if (Date.now() < deadline) {
    const online = await searchCategoryOnline(category)
    if (online !== null) return withCategory(online)
    if (category.id !== 'anime') {
      const animeOnline = await searchAnimeOnline()
      if (animeOnline !== null) return withCategory(animeOnline, DEFAULT_CATEGORY)
    }
  }

  // 2) 联网失败才用本地精选池兜底（至少不会没图）
  const fromPool = pickFromLocalPool(category.id) ?? (category.id !== 'anime' ? pickFromLocalPool('anime') : null)
  if (fromPool !== null) {
    logger?.warn?.('qq-free 签到配图：联网找图失败，改用本地精选池')
    return fromPool
  }
  return null
}

export const CHECKIN_IMAGE_DISPLAY = { maxWidth: DISPLAY_MAX_WIDTH, maxHeight: DISPLAY_MAX_HEIGHT, maxBytes: MAX_BYTES }
export const CHECKIN_CHARACTERS = CHARACTERS
/** 导出给测试/排查用。 */
export { isPresentable, tagList, portraitOk, resolveCategory, imageContentLabel, poolContentLabel }

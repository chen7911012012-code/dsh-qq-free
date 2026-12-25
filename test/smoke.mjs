/**
 * 本地冒烟测试：用假的 ctx / webServer / fetch / WebSocket 跑一遍插件逻辑。
 * 运行：node test/smoke.mjs
 */

import { createHash, createPrivateKey, createPublicKey, sign as edSign, verify as edVerify } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { qqAvatarUrl } from '../napcat.js'
import { extractQQNumbers } from '../join-whitelist.js'
import { assessCandidate, checkPresentable, imageContentLabel, pickCheckinImage, poolContentLabel, portraitOk, styleScore } from '../checkin-image.js'

const dataRoot = mkdtempSync(join(tmpdir(), 'qq-free-test-'))
process.env.DSH_PROFILE_DIR = dataRoot
// 测试必须用临时目录：新版本默认把真实数据放 D 盘，这里强制指回临时目录
process.env.QQ_FREE_DATA_DIR = join(dataRoot, '.qq-free')
// 冒烟测试不跑定时成员巡检（会并发调 bot_state 干扰 sent 断言），成员状态由事件用例单独验证
process.env.QQF_DISABLE_MEMBERSHIP_SWEEP = '1'
/** 签到精选池目录（人工挑过的图放这里；签到优先从池里抽） */
const poolDir = join(dataRoot, '.qq-free', 'checkin-pool')

let failures = 0
function check(name, condition, detail = '') {
  if (condition) console.log(`  ok   ${name}`)
  else {
    failures += 1
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const GROUP = 'GROUPOPENID1234'

check('QQ 头像直链按 QQ 号生成，非法 QQ 号返回空', qqAvatarUrl(123456) === 'https://q1.qlogo.cn/g?b=qq&nk=123456&s=640'
  && qqAvatarUrl(123456, 100) === 'https://q1.qlogo.cn/g?b=qq&nk=123456&s=100'
  && qqAvatarUrl('') === ''
  && qqAvatarUrl('abc') === '', qqAvatarUrl(123456))

// 名单链接解析：纯文本 / 逗号 / JSON / HTML 都要能捞到 QQ 号，且不能把长数字串切断
check('名单解析：纯文本每行一个', extractQQNumbers('123456789\n987654321').size === 2)
check('名单解析：逗号空格混排', extractQQNumbers('123456789, 987654321；555555').size === 3)
check('名单解析：JSON 数组/对象', extractQQNumbers('{"list":[{"qq":"123456789"},{"uin":987654321}]}').size === 2
  && extractQQNumbers('[123456789,"987654321"]').size === 2)
check('名单解析：HTML 页面里夹着 QQ 号', extractQQNumbers('<tr><td>123456789</td><td>nick</td></tr>').size === 1)
check('名单解析：13 位以上的长数字不算 QQ 号（避免时间戳误判）',
  extractQQNumbers('1734567890123').size === 0 && extractQQNumbers('qq: 1234567890').size === 1)
check('名单解析：空内容返回空集合', extractQQNumbers('').size === 0 && extractQQNumbers('没有号码').size === 0)
// 严格识别：不能把订单号 / 手机号 / 日期 / 版本号 / 哈希 / URL 路径段当成 QQ 号
check('名单解析：订单号不当 QQ 号', extractQQNumbers('订单号：1234567890123 编号 55555').size === 0)
check('名单解析：手机号不当 QQ 号', extractQQNumbers('手机号 13812345678').size === 0)
check('名单解析：日期时间不当 QQ 号', extractQQNumbers('2026-12-12 10:30').size === 0)
check('名单解析：版本号不当 QQ 号', extractQQNumbers('v1.2.34567').size === 0)
check('名单解析：哈希里的数字不当 QQ 号', extractQQNumbers('abc123456789def').size === 0)
check('名单解析：URL 路径段不当 QQ 号', extractQQNumbers('https://example.com/2026/123456789').size === 0
  && extractQQNumbers('https://a.com/?qq=123456789').size === 1)
check('名单解析：0 开头不当 QQ 号', extractQQNumbers('0123456').size === 0)
check('名单解析：11 位 QQ 号能认', extractQQNumbers('QQ 12345678901').size === 1)
check('名单解析：全角数字能认', extractQQNumbers('１２３４５６７８９').size === 1)
check('名单解析：CSV / 表格 / 竖线都能认',
  extractQQNumbers('name,qq\n张三,123456789\n李四,987654321').size === 2
  && extractQQNumbers('| 张三 | 123456789 |\n| 李四 | 987654321 |').size === 2)
check('名单解析：中文句子里两个 QQ 都认',
  extractQQNumbers('我的QQ是123456789，他的是987654321。').size === 2)
check('名单解析：混合名单里工号不被误认', extractQQNumbers('QQ:123456789 工号:55555555').size === 1)

// 签到配图筛选：用户反馈「图片有点色」——擦边必须拦住，正常穿着要放行
check('签到配图：泳装/内衣类复合 tag 一律拦下（frilled_swimsuit 这类漏网就靠这里）',
  !checkPresentable('1girl sailor_uniform frilled_swimsuit').ok
  && !checkPresentable('1girl school_uniform bikini_top').ok
  && !checkPresentable('1girl dress see_through_skirt').ok
  && !checkPresentable('1girl large_breasts dress').ok
  && !checkPresentable('1girl thighs skirt').ok
  && !checkPresentable('1girl underwear').ok, '擦边 tag 应被拦下')
check('签到配图：看不出穿着的一律拦下',
  !checkPresentable('1girl solo smile').ok
  && !checkPresentable('').ok)
check('签到配图：正常穿着放行（不能被关键词误伤）',
  checkPresentable('1girl school_uniform serafuku long_hair').ok
  && checkPresentable('1girl dress classroom butterfly glasses').ok
  && checkPresentable('1girl sweater skirt outdoors').ok, '正常服装应放行')
check('签到配图：ass/bra 这类短词不误伤 classroom / bracelet',
  checkPresentable('1girl dress bracelet').ok
  && checkPresentable('1girl dress classroom').ok)
check('签到配图：全身/站姿加分，特写扣分',
  styleScore('1girl full_body standing smile outdoors') > styleScore('1girl close-up portrait'))

// 用户第二次反馈「还是不好看，有一点点涩」—— 这张是真实发出去过的图，必须被拦下
check('签到配图：油光皮肤 + 浓妆 + 项圈这类「观感擦边」要拦下',
  !assessCandidate({ tags: '1girl ahri animal_ears blonde_hair choker crystal fox_ears makeup multicolored_hair shiny shiny_skin sitting solo looking_at_viewer' }).ok,
  JSON.stringify(assessCandidate({ tags: '1girl ahri blonde_hair choker makeup shiny shiny_skin sitting solo' })))
// 「好看」不再由代码判断：用户人工判定过，构图/场景/评分都预测不了他的口味。
// 这里只保证「不涩」的图不会被误杀 —— 包括特写、横构图、只穿裙子这些他明确选中的类型。
check('签到配图：只挡擦边，不替用户判断「好看」（特写/横构图/裙装都要放行）',
  assessCandidate({ tags: '1girl solo dress upper_body portrait indoors' }).ok
  && assessCandidate({ tags: '1girl solo sleeveless_shirt skirt black_skirt' }).ok
  && assessCandidate({ tags: '1girl solo kimono white_kimono obi' }).ok,
  JSON.stringify(assessCandidate({ tags: '1girl solo dress upper_body portrait indoors' })))
check('签到配图：泛化的 clothes/outfit tag 不算「穿好了」',
  !checkPresentable('1girl solo asymmetrical_clothes looking_at_viewer').ok
  && checkPresentable('1girl solo school_uniform serafuku').ok)
check('签到配图：横构图不要（塞进竖版卡片会变成一条细线）',
  portraitOk(1920, 934) === false && portraitOk(1000, 1400) === true)
check('签到配图内容标签：从标题能看出图里是什么（蛋糕 / 海和日落 / 花，不被 WallpaperDog 误伤）',
  imageContentLabel('Cake Wallpapers - 4k, HD Cake Backgrounds') === '蛋糕'
  && imageContentLabel('Sunset over the sea') === '海 · 日落'
  && imageContentLabel('Vertical Flower Wallpapers on WallpaperDog') === '花')
check('签到配图内容标签：精选池文件名能拆出内容', poolContentLabel('64-美食-草莓塔.jpg') === '草莓塔'
  && poolContentLabel('23-早濑优香.png') === '')

const routes = new Map()
const tools = []
const cleanups = []
const sections = []
let llmFail = false
let llmEmpty = false
let membersDenied = false
let groupMuted = false
/** 覆盖官方 GET restrict_chat_setting 的 global_rule（定时/周期禁言测试用） */
let muteRuleOverride = null
/** 模拟平台拒绝「一条消息里同时有文字和图片」的图文混排 */
let richRejected = false
/** 模拟官方撤回接口失败，验证 NapCat 兜底 */
let deleteFails = false
/** 模拟禁言接口对 op=add 报错（该成员已有禁言记录），验证会退一步用 op=update */
let muteAddFails = false
/** 模拟禁言接口彻底失败，验证失败原因写进日志与群消息 */
let muteAllFails = false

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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

const webServer = {
  register({ path, handler }) {
    routes.set(path, handler)
    return () => routes.delete(path)
  },
}

const llm = {
  listProviders: () => [{ id: 'deepseek-account', name: 'DeepSeek' }],
  stream(options) {
    return (async function* () {
      if (llmFail) {
        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: '模拟鉴权失败' } } }
        return
      }
      if (llmEmpty) {
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      const promptText = (options?.messages ?? [])
        .flatMap((message) => message.content ?? [])
        .map((part) => part.text ?? '')
        .join('\n')
      const isClassifier = String(options?.system ?? '').includes('意图分类器')
      const isContentClassifier = String(options?.system ?? '').includes('违规内容分类器')
      const pieces = isContentClassifier
        ? [/(usdt|支付通道|机场节点|招嫖)/i.test(promptText) ? '{"type":"ad"}' : '{"type":"none"}']
        : isClassifier
          ? [promptText.includes('你好') ? 'QUESTION' : 'CHAT']
          : ['今天', '也是', '摸鱼的一天']
      for (const piece of pieces) yield { type: 'text-delta', index: 0, text: piece }
      yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 3 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  },
}

const ctx = {
  logger: {
    info: (msg) => console.log(`  [log] ${msg}`),
    warn: (msg) => console.log(`  [warn] ${msg}`),
    error: (msg) => console.log(`  [err] ${msg}`),
    debug: () => {},
  },
  get(name) {
    if (name === 'llm') return llm
    if (name === 'tools') return { register(definition) { tools.push(definition) } }
    if (name === 'systemPrompt') return { section(section) { sections.push(section); return () => {} } }
    return undefined
  },
  inject(deps, callback) {
    if (deps.includes('webServer')) callback({ webServer })
  },
  effect(fn) {
    const dispose = fn()
    cleanups.push(dispose)
  },
}

const sent = []
const githubCalls = []
/** 名单链接的模拟：内容随时能改，模拟「链接里的 QQ 号会随时更新」 */
const whitelistFetches = []
let whitelistText = '3998645939\n111111111'
let whitelistBroken = false
/** 签到配图的假图源：每次请求返回一批不同的直链，图片是能被 readImageSize 解析的假 PNG 头 */
/** 模拟平台素材库上传失败（配额满 / 网络问题），验证本机托管兜底 */
let mediaUploadBroken = false
let imageSeq = 0
let uploadSeq = 0
function fakePng(width, height) {
  const buffer = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0)
  buffer.writeUInt32BE(13, 8)
  buffer.write('IHDR', 12, 'ascii')
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  return buffer
}
globalThis.fetch = async (url, init = {}) => {
  const target = String(url)
  // 名单链接（QQ 号随时更新）：测试里用一个可变的内容模拟远程名单
  if (target.startsWith('https://list.example.com/')) {
    whitelistFetches.push(target)
    if (whitelistBroken) return new Response('boom', { status: 500 })
    return new Response(whitelistText, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  }
  // 签到图源：一次给 6 张新图，模拟「每次都能找到没用过的图」
  if (target.startsWith('https://www.bing.com/images/async')) {
    // 联网搜索：返回一张能被下载校验的假图直链，验证「默认联网找新图」这条路
    imageSeq += 1
    const link = `https://img.example.com/online/${imageSeq}.png`
    return new Response(`<a class="iusc" m='{"murl":"${link}"}'></a>`, { status: 200, headers: { 'content-type': 'text/html' } })
  }
  if (target.startsWith('https://img.example.com/online/')) {
    const hit = /online\/(\d+)\.png$/.exec(target)
    const batch = Number(hit?.[1] ?? 1)
    return new Response(fakePng(900 + batch, 1400 + batch), { status: 200, headers: { 'content-type': 'image/png', 'content-length': '33' } })
  }
  if (target.startsWith('https://nekos.best/api/v2/neko?amount=')) {
    imageSeq += 1
    const results = Array.from({ length: 6 }, (_, index) => ({
      url: `https://img.example.com/checkin/${imageSeq}-${index}.png`,
      dimensions: { width: 800 + index, height: 1200 + index },
    }))
    return new Response(JSON.stringify({ results }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (target.startsWith('https://img.example.com/checkin/')) {
    // 每张图字节都不一样（把批次号也编进宽高），这样内容哈希不同、平台素材引用也不同
    const hit = /checkin\/(\d+)-(\d+)\.png$/.exec(target)
    const batch = Number(hit?.[1] ?? 1)
    const index = Number(hit?.[2] ?? 0)
    return new Response(fakePng(400 + batch * 10 + index, 600 + batch * 10 + index), { status: 200, headers: { 'content-type': 'image/png', 'content-length': '33' } })
  }
  // safebooru 角色检索：返回带角色 tag 的帖子，验证「出自哪个游戏 / 角色名」能写进消息
  if (target.startsWith('https://safebooru.org/index.php')) {
    const query = new URL(target).searchParams.get('tags') ?? ''
    const hit = /([a-z0-9_()]+)\s+score:>/.exec(query) ?? /([a-z0-9_()]+)\s*$/.exec(query)
    const tag = hit?.[1] ?? 'unknown'
    if (/score:>(\d+)/.test(query) && Number(/score:>(\d+)/.exec(query)[1]) > 3) {
      // 高分档故意返回空，逼它走第二档，顺便验证兜底链
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const posts = [{
      file_url: `https://img.example.com/char/${tag}-1.png`,
      width: 1000,
      height: 1400,
      score: 7,
      // 穿着 + 构图 + 场景 tag 都要有（模块会过滤掉没穿衣服、特写、横构图的图）
      tags: `${tag} 1girl solo dress school_uniform full_body standing outdoors smile sky rating:safe`,
    }]
    return new Response(JSON.stringify(posts), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (target.startsWith('https://img.example.com/char/')) {
    const name = /char\/([^-]+)-/.exec(target)?.[1] ?? 'unknown'
    const seed = name.split('').reduce((sum, ch) => sum + ch.charCodeAt(0), 0)
    // 短边必须够大：角色图现在要求 ≥800px（太小的图当签到图看着糊）
    return new Response(fakePng(1000 + (seed % 300), 1400 + (seed % 200)), { status: 200, headers: { 'content-type': 'image/png', 'content-length': '33' } })
  }
  if (target.includes('getAppAccessToken')) {
    return new Response(JSON.stringify({ access_token: 'TOKEN', expires_in: 7200 }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  // 平台素材库（Markdown 图片必须先传上去，拿 qqbot-media:// 引用）
  if (target.endsWith('/v2/media-images/prepare')) {
    sent.push({ target, method: 'POST', body: JSON.parse(init.body), authorization: init.headers.authorization })
    if (mediaUploadBroken) {
      return new Response(JSON.stringify({ code: 40035007, err_code: 40035007, message: '图片数量超过上限' }), { status: 400, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({ upload_id: 'UPLOAD1', presigned_url: 'https://cos.example.com/put/UPLOAD1', expires_in: 3600 }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (target.startsWith('https://cos.example.com/put/')) {
    sent.push({ target, method: 'PUT', body: undefined, authorization: '' })
    const md5 = createHash('md5').update(init.body).digest('hex')
    return new Response('', { status: 200, headers: { etag: `"${md5}"` } })
  }
  if (target.endsWith('/v2/media-images/complete')) {
    sent.push({ target, method: 'POST', body: JSON.parse(init.body), authorization: init.headers.authorization })
    uploadSeq += 1
    return new Response(JSON.stringify({
      image_id: `1906597479_media${uploadSeq}`,
      url: `qqbot-media://image/v1/TOKEN${uploadSeq}`,
      ttl: 7776000,
      preview_url: 'https://cos.example.com/preview',
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (target.endsWith('/v2/media-images')) {
    return new Response(JSON.stringify({ total: '0', images: [], next_cursor: '' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (target.endsWith('/gateway')) {
    return new Response(JSON.stringify({ url: 'ws://mock-gateway' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (target.startsWith('https://api.sgroup.qq.com/')) {
    const method = String(init.method ?? 'GET').toUpperCase()
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    sent.push({ target, method, body, authorization: init.headers.authorization })
    if (method === 'GET' && /\/v2\/users\/[^/]+\/info$/.test(target)) {
      return new Response(JSON.stringify({ username: '申请人', avatar: 'https://example.com/avatar.png', allow_proactive_msg: true }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'GET' && target.includes('/restrict_chat_setting')) {
      return new Response(JSON.stringify({
        global_rule: muteRuleOverride ?? { mode: groupMuted ? 'always' : 'none', schedule_rules: [], recurring_rules: [] },
        members: [],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'DELETE' && /\/messages\//.test(target) && deleteFails) {
      return new Response(JSON.stringify({ code: 500, message: '模拟撤回失败' }), { status: 500, headers: { 'content-type': 'application/json' } })
    }
    // 官方撤回「不认识的 id」会明确报错（不像 NapCat 静默忽略）：
    // REFIDX_… 是索引、MSGIDX-SELF 缺前缀——都不是真实消息 id，官方一律拒
    if (method === 'DELETE' && /\/messages\//.test(target) && /(REFIDX_|MSGIDX-SELF)/.test(target)) {
      return new Response(JSON.stringify({ code: 40034100, message: 'message_id 不合法' }), { status: 400, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'POST' && /\/messages$/.test(target) && richRejected
      && body && body.msg_type === 2 && String(body.markdown?.content ?? '').includes('![头像')) {
      return new Response(JSON.stringify({ code: 40034124, message: 'markdown消息参数错误' }), { status: 400, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'POST' && target.endsWith('/files')) {
      return new Response(JSON.stringify({ file_uuid: 'f1', file_info: 'F1', ttl: 300, id: 'IMG-1' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'GET' && /\/v2\/groups\/[^/]+\/members(\?|$)/.test(target)) {
      if (membersDenied) {
        return new Response(JSON.stringify({ code: 11253, message: '应用无接口访问权限' }), { status: 400, headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        members: [
          { member_openid: 'ASKER1', username: '提问者', member_role: 'member', joined_at: '2026-11-20T09:00:00+08:00' },
          { member_openid: 'TARGET123456', username: '目标', member_role: 'member', joined_at: '2026-11-20T09:00:00+08:00' },
          { member_openid: 'NEWSYNC01', username: '同步新人', member_role: 'member', joined_at: '2026-11-28T09:00:00+08:00' },
        ],
        next_cursor: '',
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'GET' && target.includes('/join_request_list')) {
      return new Response(JSON.stringify({
        list: [{ join_request_id: 'J2', member_openid: 'REQ2', username: '另一个人', apply_at: '2026-11-20T09:00:00+08:00', risk_tips: '' }],
        next_cursor: '',
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'GET' && target.includes('/restrict_chat_setting')) {
      return new Response(JSON.stringify({ global_rule: { mode: 'none' }, members: [] }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'POST' && target.includes('/batch_remove_members')) {
      return new Response(JSON.stringify({ remove_members_result: 'success' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'POST' && target.includes('/restrict_chat_setting')) {
      const op = body?.members?.[0]?.op
      if (muteAllFails === true) {
        return new Response(JSON.stringify({ code: 40034105, message: '操作失败，成员状态异常' }), { status: 400, headers: { 'content-type': 'application/json' } })
      }
      // 该成员已有禁言记录时平台对 op=add 报错，正确做法是退一步用 op=update
      if (muteAddFails === true && op === 'add') {
        return new Response(JSON.stringify({ code: 40034106, message: '成员已在禁言中' }), { status: 400, headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } })
    }    if (body && typeof body.content === 'string' && body.content.includes('触发配额')) {
      return new Response(JSON.stringify({ code: 11244, message: '主动消息数量已达上限' }), { status: 400, headers: { 'content-type': 'application/json' } })
    }
    const sentId = `MSG-${sent.length}`
    // 真实平台发消息的响应都带 ext_info.ref_idx（REFIDX_…）：引用机器人自己发的消息要用它，
    // 不是 id。模拟返回里也带上，测试才能验证「引用用的是索引」。
    return new Response(JSON.stringify({ id: sentId, ext_info: { ref_idx: `REFIDX-${sentId}==` } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  // GitHub star 核对：可切换的模拟状态（octocat 对 owner/proj 已 star，ghost-user 查无此人）
  if (target.startsWith('https://api.github.com/')) {
    githubCalls.push(target)
    if (target.includes('/users/ghost-user')) return new Response('{}', { status: 404 })
    // 新版 hasStarred 走 /users/{user}/starred，octocat 对 owner/proj 已 star
    if (target.includes('/users/octocat/starred')) {
      return new Response(JSON.stringify([{ full_name: 'owner/proj' }]), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (target.includes('/users/')) return new Response(JSON.stringify({ login: 'octocat', html_url: 'https://github.com/octocat' }), { status: 200, headers: { 'content-type': 'application/json' } })
    return new Response('{}', { status: 404 })
  }
  return new Response('not found', { status: 404 })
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

const module = await import('../index.js')
check('模块导出 apply', typeof module.apply === 'function')
await module.apply(ctx, {
  appId: '',
  appSecret: '',
  provider: 'deepseek-account',
  model: 'deepseek-flash',
  dailyLimit: 2,
  quietHoursStart: '23:00',
  quietHoursEnd: '08:00',
})
check('注册了 45 条 exact 路由', routes.size === 45, [...routes.keys()].join(', '))
check('包含权限自检路由', routes.has('/qq-free/permission-check'))
check('注册了 3 个工具', tools.length === 3)
const qaGuidance = sections.find((section) => section.name === 'qq-free:qa-guidance')
const qaLibrary = sections.find((section) => section.name === 'qq-free:qa-library')
check('注册了问答提示词', typeof qaGuidance?.text === 'string' && qaGuidance.text.includes('qq_qa_lookup'))
check('注册了动态问答库提示', typeof qaLibrary?.text === 'function' && qaLibrary.text({}) === '')

let result = await call('/qq-free/state')
check('初始状态可读', result.status === 200 && result.body.ok === true)
check('初始凭据未配置', result.body.credential.configured === false)

result = await call('/qq-free/config', 'POST', {
  appId: '102757755',
  appSecret: 'secret-for-test',
  persona: '测试人设',
  provider: 'deepseek-account',
  model: 'deepseek-flash',
})
check('保存配置成功', result.status === 200 && result.body.ok === true)
check('配置已写入 config.json', existsSync(join(dataRoot, '.qq-free', 'config.json')))
check('config.json 含 appSecret', readFileSync(join(dataRoot, '.qq-free', 'config.json'), 'utf8').includes('secret-for-test'))

result = await call('/qq-free/config', 'POST', { replyLogFile: join(dataRoot, 'qq-replies.md') })
check('设置回复日志路径', result.status === 200)

result = await call('/qq-free/cloud', 'POST', {
  action: 'save', enabled: false, url: 'https://example.com/dav', user: 'tester', password: 'secret', auto: true,
})
check('保存 WebDAV 云端同步配置', result.status === 200 && result.body.state.cloud.user === 'tester' && result.body.state.cloud.hasPassword === true)

result = await call('/qq-free/github', 'POST', {
  action: 'save', enabled: false, owner: 'chen7911012012-code', repo: 'dsh-qq-free', token: 'test12', auto: true,
})
check('保存 GitHub 直连配置', result.status === 200 && result.body.state.github.owner === 'chen7911012012-code' && result.body.state.github.hasToken === true)

result = await call('/qq-free/targets', 'POST', { action: 'add', scope: 'group', openid: 'TESTGROUPOPENID12345', name: '测试群' })
check('添加目标成功', result.status === 200)
const targetId = result.body.target.id
result = await call('/qq-free/targets', 'POST', { action: 'add', scope: 'group', openid: 'TESTGROUPOPENID22222', name: '测试群2' })
const target2Id = result.body.target.id
check('添加第二个目标', result.status === 200)

result = await call('/qq-free/generate', 'POST', { topic: '周末', send: true })
check('DeepSeek 生成并发送', result.status === 200 && result.body.sent === true)
check('发送请求带鉴权', sent[0]?.authorization === 'QQBot TOKEN')
check('主动消息不带 msg_id', sent[0] && !('msg_id' in sent[0].body))

result = await call('/qq-free/send', 'POST', { targetId, text: '第二条' })
check('第二条发送成功', result.status === 200)
result = await call('/qq-free/send', 'POST', { targetId, text: '第三条' })
check('每日配额生效', result.status === 400 && /上限/.test(result.body.error))

result = await call('/qq-free/config', 'POST', { dailyLimit: 10 })
check('调高每日配额', result.status === 200 && result.body.state.limits.dailyLimit === 10)

result = await call('/qq-free/boards', 'POST', { action: 'add', name: '测试板块', targetIds: [targetId, target2Id] })
check('添加群板块', result.status === 200 && result.body.board.targetIds.length === 2)
const boardId = result.body.board.id
result = await call('/qq-free/send', 'POST', { targetId: boardId, text: '板块群发测试' })
check('板块一次发到多个群', result.status === 200 && Array.isArray(result.body.results) && result.body.results.length === 2)
result = await call('/qq-free/send', 'POST', { targetId, text: '带@的发言', mention: 'MENTION123456' })
const mentionCall = sent.filter((item) => item.target.endsWith('/messages')).at(-1)
check('自由发言可 @ 群成员', result.status === 200 && mentionCall?.body?.msg_type === 2 && mentionCall?.body?.markdown?.content.includes('<qqbot-at-user id="MENTION123456"/>'), JSON.stringify(mentionCall?.body))

// 超过平台单条上限（1500 字）自动分段发送，不报错、不丢内容
// 用第二个目标发，避免把这轮配额算到主目标头上影响后面的测试
{
  const longTarget = target2Id
  const beforeLong = sent.length
  const longText = '这是一段很长的内容，用来验证自动分段。'.repeat(120) // 约 2400 字
  const longResult = await call('/qq-free/send', 'POST', { targetId: longTarget, text: longText })
  const longCalls = sent.slice(beforeLong).filter((item) => item.target.endsWith('/messages'))
  check('超长消息自动分段发送（不报错）', longResult.status === 200 && longCalls.length >= 2,
    JSON.stringify({ status: longResult.status, calls: longCalls.length, error: longResult.body?.error }))
  const joined = longCalls.map((item) => String(item.body?.content ?? '')).join('')
  check('分段后内容完整不丢字', joined.replace(/\s/g, '') === longText.replace(/\s/g, ''),
    JSON.stringify({ expected: longText.length, got: joined.length }))
  check('每段都不超过 1500 字', longCalls.every((item) => String(item.body?.content ?? '').length <= 1500),
    JSON.stringify(longCalls.map((item) => String(item.body?.content ?? '').length)))
  // 分段时 @ 只挂在第一段，避免重复提醒
  const beforeLongMention = sent.length
  await call('/qq-free/send', 'POST', { targetId: longTarget, text: '分段@测试。'.repeat(400), mention: 'MENTION123456' })
  const longMentionCalls = sent.slice(beforeLongMention).filter((item) => item.target.endsWith('/messages'))
  const mentionCount = longMentionCalls.filter((item) => JSON.stringify(item.body).includes('MENTION123456')).length
  check('分段发送时 @ 只出现在第一段', longMentionCalls.length >= 2 && mentionCount === 1,
    JSON.stringify({ calls: longMentionCalls.length, mentionCount }))
}

const mediaUploadsBefore = sent.length
result = await call('/qq-free/send-media', 'POST', { targetId, type: 1, url: 'https://example.com/sticker.gif' })
const mediaUpload = sent.slice(mediaUploadsBefore).find((item) => item.target.endsWith('/files'))
const mediaMessage = sent.slice(mediaUploadsBefore).find((item) => item.target.endsWith('/messages') && item.body?.msg_type === 7)
check('发送媒体（图片/表情包）', result.status === 200 && mediaUpload?.body?.url === 'https://example.com/sticker.gif' && Boolean(mediaMessage?.body?.media?.file_info), result.body.error)

result = await call('/qq-free/send-media', 'POST', {
  targetId, type: 1, fileName: 'local.png', data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
})
const localUpload = sent.filter((item) => item.target.endsWith('/files')).at(-1)
check('发送本地选取的图片', result.status === 200 && localUpload?.body?.file_name === 'local.png' && typeof localUpload?.body?.file_data === 'string' && localUpload.body.file_data.length > 20, JSON.stringify(result.body.error))

result = await call('/qq-free/send-media', 'POST', {
  targetId, type: 4, fileName: 'big.bin', data: 'data:application/octet-stream;base64,' + 'A'.repeat(200000),
})
check('大文件请求体可上传（>64KB）', result.status === 200, result.body.error)

result = await call('/qq-free/qa', 'POST', { action: 'add', question: '群规是什么', answer: '不许发广告', keywords: '群规' })
check('添加问答成功', result.status === 200)
result = await call('/qq-free/qa', 'POST', { action: 'add', question: '群规是什么', answer: '不许发广告（更新）', keywords: '群规' })
check('重复问题只更新不新增', result.status === 200 && result.body.updated === true && (await call('/qq-free/qa')).body.entries.filter((entry) => entry.question === '群规是什么').length === 1)
check('问答库进入系统提示', qaLibrary.text({}).includes('群规是什么'))
const qaId = result.body.entry.id
result = await call('/qq-free/qa/lookup', 'POST', { question: '这个群的群规是什么' })
check('问答库命中', result.status === 200 && result.body.matched === true)
result = await call('/qq-free/qa/lookup', 'POST', { question: '今天晚饭吃什么', fallback: true })
check('未命中回退 DeepSeek', result.status === 200 && result.body.source === 'deepseek')
result = await call('/qq-free/qa', 'POST', { action: 'remove', id: qaId })
check('删除问答成功', result.status === 200 && result.body.stats.count === 0)

// ── AI 对话通道 ──
result = await call('/qq-free/channel', 'POST', { enabled: true })
check('启用前要求确认', result.status === 409 && result.body.requiresConfirm === true)
result = await call('/qq-free/channel', 'POST', { enabled: true, confirm: true })
check('启用通道', result.status === 200 && result.body.state.chat.enabled === true)
await sleep(120)
const ws = MockWebSocket.instances.at(-1)
check('建立网关连接', Boolean(ws) && ws.url === 'ws://mock-gateway')

if (ws) {
  ws.emit({ op: 10, d: { heartbeat_interval: 45000 } })
  await sleep(10)
  const identify = ws.sent.find((frame) => frame.op === 2)
  check('发送 Identify', identify?.d?.token === 'QQBot TOKEN')
  check('订阅群成员、消息与按钮互动事件', identify?.d?.intents === ((1 << 24) | (1 << 25) | (1 << 26)), String(identify?.d?.intents))
  ws.emit({ op: 0, s: 1, t: 'READY', d: { session_id: 'S1' } })
  check('READY 后已连接', (await call('/qq-free/state')).body.chat.state === 'connected')

  const beforeC2C = sent.length
  ws.emit({ op: 0, s: 2, t: 'C2C_MESSAGE_CREATE', d: { id: 'EV-1', content: '你好', author: { user_openid: 'USER1' } } })
  await sleep(150)
  check('私聊自动回复', sent.slice(beforeC2C).some((item) => item.target.endsWith('/v2/users/USER1/messages') && item.body?.msg_id === 'EV-1'))

  const beforeDup = sent.length
  ws.emit({ op: 0, s: 3, t: 'C2C_MESSAGE_CREATE', d: { id: 'EV-1', content: '你好', author: { user_openid: 'USER1' } } })
  await sleep(80)
  check('重复事件去重', sent.length === beforeDup)

  result = await call('/qq-free/qa', 'POST', { action: 'add', question: '你好', answer: '库答案不应出现' })
  check('加入同名问答用于验证强制 DeepSeek', result.status === 200)
  const beforeGroup = sent.length
  ws.emit({
    op: 0, s: 4, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-2', content: '<@BOT> 你好', group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      message_scene: { source: 'default', ext: ['msg_idx=REFIDX_EV2_SELF==', 'auth_token=t'] },
      author: { member_openid: 'ASKER1', member_role: 'member' },
    },
  })
  await sleep(150)
  const groupReply = sent.slice(beforeGroup).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-2')
  check('群 @ 自动回复', Boolean(groupReply))
  // 回答必须引用提问的那条消息：msg_id 只是被动回复，
  // 真正画出引用气泡的是 message_reference.message_id = 事件 msg_idx 里的 REFIDX 索引
  check('群回复引用提问消息（message_reference 用 REFIDX 索引，不是 message.id）',
    groupReply?.body?.msg_id === 'EV-2'
    && groupReply?.body?.message_reference?.message_id === 'REFIDX_EV2_SELF==',
    JSON.stringify(groupReply?.body))
  check('引用索引不会被误用成消息 id', groupReply?.body?.message_reference?.message_id !== 'EV-2', JSON.stringify(groupReply?.body?.message_reference))
  check('问答库命中时优先使用库答案', Boolean(groupReply) && String(groupReply.body.content ?? '').includes('库答案') && !String(groupReply.body.content ?? '').includes('摸鱼'), JSON.stringify(groupReply?.body))
  check('问答库命中记录 source=library', (await call('/qq-free/state')).body.chatLog.some((entry) => entry.question === '你好' && entry.source === 'library'))

  ws.emit({ op: 0, s: 6, t: 'GROUP_ADD_ROBOT', d: { group_openid: 'NEWGROUPOPENID99999', group_name: '新群' } })
  await sleep(300)
  check('机器人被拉进新群后自动出现在目标里', (await call('/qq-free/state')).body.targets.some((target) => target.openid === 'NEWGROUPOPENID99999'))
  check('新群默认屏蔽全部功能', (await call('/qq-free/state')).body.groupBlocks.some((entry) => entry.groupOpenid === 'NEWGROUPOPENID99999' && entry.all === true))
  // 新群是「全部屏蔽」状态，但开功能提示必须照样发得出去（否则群主不知道要找主人）
  const joinBannerMsg = sent.find((item) => item.target.endsWith('/v2/groups/NEWGROUPOPENID99999/messages') && item.body?.content === '请加主人3645411938开启功能')
  check('机器人进新群先发「请加主人3645411938开启功能」', Boolean(joinBannerMsg), JSON.stringify(sent.filter((item) => String(item.target).includes('NEWGROUPOPENID99999')).map((i) => i.body)))
  check('开功能提示不受「全部屏蔽」限制', Boolean(joinBannerMsg) && joinBannerMsg.body?.msg_type === 0)
  // 同一个群不重复刷：再来一次入群事件也只发一条
  const beforeBannerAgain = sent.length
  ws.emit({ op: 0, s: 6, t: 'GROUP_ADD_ROBOT', d: { group_openid: 'NEWGROUPOPENID99999', group_name: '新群' } })
  await sleep(250)
  check('同一个群只提示一次，不重复刷',
    sent.slice(beforeBannerAgain).filter((item) => String(item.target).includes('NEWGROUPOPENID99999')).length === 0,
    JSON.stringify(sent.slice(beforeBannerAgain).map((item) => item.target)))
  // 机器人被移出群后再次进群：要重新发提示；移出期间后台不再显示这个群（链接保留）
  ws.emit({ op: 0, s: 7, t: 'GROUP_DEL_ROBOT', d: { group_openid: 'NEWGROUPOPENID99999' } })
  await sleep(150)
  const hiddenState = (await call('/qq-free/state')).body
  const hiddenRaw = JSON.parse(readFileSync(join(dataRoot, '.qq-free', 'state.json'), 'utf8'))
  check('机器人被移出群：后台目标列表不再显示该群',
    !hiddenState.targets.some((target) => target.openid === 'NEWGROUPOPENID99999'))
  check('机器人被移出群：state 仍保留该群记录（可恢复，分群链接不丢）',
    hiddenRaw.targets.some((target) => target.openid === 'NEWGROUPOPENID99999' && target.notMember === true),
    JSON.stringify({ targets: hiddenRaw.targets.filter((t) => t.openid === 'NEWGROUPOPENID99999') }))
  ws.emit({ op: 0, s: 8, t: 'GROUP_ADD_ROBOT', d: { group_openid: 'NEWGROUPOPENID99999', group_name: '新群' } })
  await sleep(250)
  check('重新进群后后台恢复显示该群',
    (await call('/qq-free/state')).body.targets.some((target) => target.openid === 'NEWGROUPOPENID99999'))
  check('被移出群后再次进群会重发提示',
    sent.some((item) => item.target.endsWith('/v2/groups/NEWGROUPOPENID99999/messages') && item.body?.content === '请加主人3645411938开启功能'
      && sent.filter((entry) => entry.target.endsWith('/v2/groups/NEWGROUPOPENID99999/messages') && entry.body?.content === '请加主人3645411938开启功能').length === 2))
  // 文案可在配置里改
  await call('/qq-free/config', 'POST', { joinBannerText: '请联系主人开启功能 3645411938' })
  ws.emit({ op: 0, s: 6, t: 'GROUP_ADD_ROBOT', d: { group_openid: 'NEWGROUPOPENID88888', group_name: '新群2' } })
  await sleep(250)
  check('开功能提示文案可自定义',
    sent.some((item) => item.target.endsWith('/v2/groups/NEWGROUPOPENID88888/messages') && item.body?.content === '请联系主人开启功能 3645411938'))
  await call('/qq-free/config', 'POST', { joinBannerText: '请加主人3645411938开启功能' })

  const beforeChat = sent.length
  ws.emit({ op: 0, s: 5, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CHAT', content: '<@BOT> 今天好累', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(180)
  const chatReply = sent.slice(beforeChat).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHAT')
  check('闲聊用智能体人设回复', Boolean(chatReply) && (await call('/qq-free/state')).body.chatLog.some((entry) => entry.question === '今天好累' && entry.source === 'agent'))
  check('记录群成员目录', (await call('/qq-free/state')).body.members.some((member) => member.openid === 'ASKER1'))

  // 闲聊里出现问答库问题时也要用库答案（不被分类器误判成纯闲聊）
  await call('/qq-free/qa', 'POST', { action: 'add', question: '摸鱼怎么摸', answer: '库里的摸鱼答案', keywords: '摸鱼' })
  const beforeChatQa = sent.length
  ws.emit({ op: 0, s: 44, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CHAT-QA', content: '<@BOT> 今天摸鱼吗', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(200)
  const chatQaReply = sent.slice(beforeChatQa).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHAT-QA')
  check('闲聊语气的问题也优先用问答库答案', Boolean(chatQaReply) && JSON.stringify(chatQaReply.body).includes('库里的摸鱼答案'), JSON.stringify(chatQaReply?.body))

  // 问答库三种触发方式
  // 1) 只认关键词：闲聊里提到关键词不触发，整句命中才触发
  await call('/qq-free/qa', 'POST', { action: 'trigger-mode', mode: 'keyword' })
  const beforeModeKeyword = sent.length
  ws.emit({ op: 0, s: 60, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-QA-MIX', content: '<@BOT> 今天摸鱼吗', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(200)
  const mixedReply = sent.slice(beforeModeKeyword).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QA-MIX')
  check('只认关键词：闲聊里带关键词不用库答案', !JSON.stringify(mixedReply?.body ?? {}).includes('库里的摸鱼答案'), JSON.stringify(mixedReply?.body))
  const beforeModeKeywordHit = sent.length
  ws.emit({ op: 0, s: 61, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-QA-EXACT', content: '<@BOT> 摸鱼', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(200)
  const exactReply = sent.slice(beforeModeKeywordHit).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QA-EXACT')
  check('只认关键词：整句命中关键词用库答案', JSON.stringify(exactReply?.body ?? {}).includes('库里的摸鱼答案'), JSON.stringify(exactReply?.body))

  // 2) 只认 @机器人：未 @ 时用宽松匹配也不触发
  await call('/qq-free/qa', 'POST', { action: 'trigger-mode', mode: 'at' })
  const beforeModeAt = sent.length
  ws.emit({ op: 0, s: 62, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-QA-NOAT', content: '摸鱼', group_openid: GROUP, mentions: [], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(200)
  check('只认 @机器人：未 @ 不回复', sent.slice(beforeModeAt).length === 0, JSON.stringify(sent.slice(beforeModeAt).map((i) => i.body)))

  // 3) 两者都认：@ 时宽松匹配生效
  await call('/qq-free/qa', 'POST', { action: 'trigger-mode', mode: 'both' })
  const beforeModeBoth = sent.length
  ws.emit({ op: 0, s: 63, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-QA-BOTH', content: '<@BOT> 今天摸鱼吗', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(200)
  const bothReply = sent.slice(beforeModeBoth).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QA-BOTH')
  check('两者都认：@ 时宽松匹配用库答案', JSON.stringify(bothReply?.body ?? {}).includes('库里的摸鱼答案'), JSON.stringify(bothReply?.body))
  check('问答触发方式存进配置', (await call('/qq-free/state')).body.qaTriggerMode === 'both')

  // 模型返回空文本时要有兜底提示，不能静默不回复
  llmEmpty = true
  const beforeEmpty = sent.length
  ws.emit({ op: 0, s: 43, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-EMPTY', content: '<@BOT> 空回复测试', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(400)
  llmEmpty = false
  const emptyReply = sent.slice(beforeEmpty).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-EMPTY')
  check('模型空回复时发送兜底提示', Boolean(emptyReply) && JSON.stringify(emptyReply.body).includes('走神'), JSON.stringify(emptyReply?.body))

  // 昵称里带不可见字符时，状态接口要给出能显示的成员名（不能空白名 / bidi 乱码）
  ws.emit({ op: 0, s: 40, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-NAME1', content: '路过', group_openid: GROUP, mentions: [], author: { member_openid: 'BLANKNAME000123', member_nickname: '\u3164', member_role: 'member' } } })
  ws.emit({ op: 0, s: 41, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-NAME2', content: '路过', group_openid: GROUP, mentions: [], author: { member_openid: 'BIDIMEMBER01', member_nickname: '上传-Komorebi\u1160\u2067~喵\u2067\u202D', member_role: 'member' } } })
  await sleep(120)
  const nameState = (await call('/qq-free/state')).body
  const blankMember = nameState.members.find((member) => member.openid === 'BLANKNAME000123')
  const bidiMember = nameState.members.find((member) => member.openid === 'BIDIMEMBER01')
  check('空白昵称不会显示成空白名', Boolean(blankMember) && blankMember.name.trim().length > 0, JSON.stringify(blankMember))
  check('空白昵称回退到 openid 尾号', blankMember?.name === '成员000123', JSON.stringify(blankMember))
  check('昵称里的双向/零宽字符被清掉', bidiMember?.name === '上传-Komorebi~喵', JSON.stringify(bidiMember))
  // 昵称缺失时不把 32 位 openid 当名字；之后被 @ 到（mention 带昵称）时补全名字
  const blankRaw = JSON.parse(readFileSync(join(dataRoot, '.qq-free', 'state.json'), 'utf8'))
    .members.find((member) => member.openid === 'BLANKNAME000123')
  check('缺昵称时不把 openid 存成名字', Boolean(blankRaw) && blankRaw.name !== blankRaw.openid, JSON.stringify(blankRaw))
  ws.emit({ op: 0, s: 42, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-MENTION-NAME', content: '<@BLANKNAME000123> 你好', group_openid: GROUP, mentions: [{ member_openid: 'BLANKNAME000123', member_nickname: '被补全的名字' }], author: { member_openid: 'NORMALUSER1', member_nickname: '路人甲', member_role: 'member' } } })
  await sleep(120)
  const namedAfterMention = (await call('/qq-free/state')).body.members.find((member) => member.openid === 'BLANKNAME000123')
  check('被 @ 到时用 mention 里的昵称补全名字', namedAfterMention?.name === '被补全的名字', JSON.stringify(namedAfterMention))
  // 后续事件没带昵称时，不能把已经知道的名字覆盖成空
  ws.emit({ op: 0, s: 45, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-NAME3', content: '随便说一句', group_openid: GROUP, mentions: [], author: { member_openid: 'BLANKNAME000123', member_nickname: '', member_role: 'member' } } })
  await sleep(120)
  const keptName = (await call('/qq-free/state')).body.members.find((member) => member.openid === 'BLANKNAME000123')
  check('没带昵称的事件不会清掉已知名字', keptName?.name === '被补全的名字', JSON.stringify(keptName))
  // 成员进/退群日志用名字，不用 32 位 openid
  ws.emit({ op: 0, s: 43, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'LOGNAME0000000001', username: '日志新人', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(150)
  ws.emit({ op: 0, s: 44, t: 'GROUP_MEMBER_REMOVE', d: { group_openid: GROUP, member_openid: 'LOGNAME0000000001' } })
  await sleep(120)
  const memberLogs = (await call('/qq-free/state')).body.log.filter((entry) => entry.kind === 'member-add' || entry.kind === 'member-remove')
  check('成员变动日志显示名字而不是 openid', memberLogs.some((entry) => entry.text.includes('日志新人') && !entry.text.includes('LOGNAME0000000001'))
    && memberLogs.some((entry) => entry.kind === 'member-remove' && entry.text.includes('日志新人')), JSON.stringify(memberLogs.slice(-3)))

  const chatState = (await call('/qq-free/state')).body
  check('问答写入对话记录', chatState.chatLog.some((entry) => entry.question.includes('你好') && entry.answer.length > 0))
  check('对话写入工作区文件', existsSync(join(dataRoot, 'qq-replies.md')) && readFileSync(join(dataRoot, 'qq-replies.md'), 'utf8').includes('你好'))

  const beforePlain = sent.length
  ws.emit({ op: 0, s: 5, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-3', content: '路人消息', group_openid: GROUP, mentions: [] } })
  await sleep(80)
  check('普通群消息不回复', sent.length === beforePlain)

  const beforeBot = sent.length
  ws.emit({ op: 0, s: 6, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-BOT', content: 'Q群管家提醒', group_openid: GROUP, mentions: [], author: { member_openid: 'QGROUPBOT1', bot: true, member_role: 'member' } } })
  ws.emit({ op: 0, s: 7, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-ATALL', content: '<@all> 全体通知', group_openid: GROUP, mentions: [{ scope: 'all' }], author: { member_openid: 'NORMALUSER1', member_role: 'member' } } })
  await sleep(150)
  check('屏蔽其他机器人和 @所有人 消息', sent.length === beforeBot)

  const beforeOtherBot = sent.length
  ws.emit({ op: 0, s: 8, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-OTHERBOT', content: '<@OTHERBOT> 你好', group_openid: GROUP, mentions: [{ member_openid: 'OTHERBOT1', bot: true, is_you: false }], author: { member_openid: 'NORMALUSER1', member_role: 'member' } } })
  await sleep(150)
  check('@其他机器人不回复', sent.length === beforeOtherBot)

  result = await call('/qq-free/config', 'POST', { welcomeEnabled: true, welcomeText: '欢迎 {member_openid}', welcomeGroups: [GROUP] })
  check('保存入群欢迎', result.status === 200 && result.body.state.welcome.enabled === true)
  const beforeWelcome = sent.length
  ws.emit({ op: 0, s: 6, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'NEW1' } })
  await sleep(150)
  const welcome = sent.slice(beforeWelcome).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const welcomeContent = String(welcome?.body?.content ?? welcome?.body?.markdown?.content ?? '')
  check('入群欢迎已发送', welcomeContent.includes('欢迎 NEW1')
    && welcomeContent.includes('QQ号：')
    && welcomeContent.includes('QQ等级：')
    && welcomeContent.includes('入群时间：')
    && !('msg_id' in welcome.body), JSON.stringify({ len: sent.slice(beforeWelcome).length, text: welcomeContent.slice(0, 100) }))

  const beforeJoin = sent.length
  ws.emit({
    op: 0, s: 7, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'MEMBERREQ1',
      union_openid: 'UNIONREQ1',
      join_request_id: 'JOINREQ123456',
      username: '申请人',
      apply_at: '2026-11-20T09:00:00+08:00',
      verify_info: { method: 'admin_review_qa', review_qa_list: [{ question: '你为什么加群', answer: '想交流' }] },
    },
  })
  await sleep(200)
  const joinCalls = sent.slice(beforeJoin)
  const joinNotices = joinCalls.filter((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const joinNotice = joinNotices[0]
  const joinMarkdown = String(joinNotice?.body?.markdown?.content ?? '')
  check('入群申请通知和头像合并成同一条消息', joinNotices.length === 1
    && joinNotice?.body?.msg_type === 2
    && joinMarkdown.includes('![头像 #100px #100px](https://example.com/avatar.png)')
    && joinMarkdown.includes('申请人'), JSON.stringify(joinNotices.map((item) => item.body)))
  check('合并后不再单独上传/发送一张头像图片', !joinCalls.some((item) => item.target.endsWith(`/v2/groups/${GROUP}/files`)),
    JSON.stringify(joinCalls.map((item) => item.target)))
  check('通知含申请时间与验证答案', joinMarkdown.includes('申请时间') && joinMarkdown.includes('回答：想交流'), joinMarkdown)
  check('入群申请通知显示 QQ等级/本群等级/QQ号，不显示 openid', joinMarkdown.includes('QQ等级：') && joinMarkdown.includes('本群等级：') && joinMarkdown.includes('QQ号：') && !joinMarkdown.includes('成员 openid：') && !joinMarkdown.includes('群 openid：'), joinMarkdown)
  check('通知不再出现 <@...> 或申请号', !joinMarkdown.includes('<@') && !joinMarkdown.includes('申请号'), joinMarkdown)
  const joinButtons = (joinNotice?.body?.keyboard?.content?.rows || []).flatMap((row) => row.buttons || [])
  check('入群申请通知按钮：还没走 Webhook 时退回指令按钮（不依赖互动回调）',
    joinButtons.length === 3
    && joinButtons.every((button) => button.action?.type === 2 && button.action?.enter === true
      && /^(同意|拒绝|拉黑) \S+$/.test(String(button.action?.data ?? ''))),
    JSON.stringify(joinButtons.map((button) => button.action)))
  check('入群申请已记录', (await call('/qq-free/state')).body.pendingJoins.length === 1)

  // 平台不支持图文合并时：文字、头像只能分开，但头像必须引用那条文字
  richRejected = true
  const beforeSplit = sent.length
  ws.emit({
    op: 0, s: 7, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'MEMBERREQ2',
      join_request_id: 'JOINREQ222222',
      username: '拆开发送',
      apply_at: '2026-11-22T10:00:00+08:00',
    },
  })
  await sleep(250)
  richRejected = false
  const splitCalls = sent.slice(beforeSplit).filter((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const splitText = splitCalls.find((item) => item.body?.msg_type === 0 && item.body?.content?.includes('拆开发送'))
  const splitUpload = sent.slice(beforeSplit).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/files`))
  const splitImage = splitCalls.find((item) => item.body?.msg_type === 7 && item.body?.media?.file_info === 'F1')
  check('图文合并被拒时文字照常发出', Boolean(splitText) && Boolean(splitUpload), JSON.stringify(splitCalls.map((item) => item.body)))
  check('分开的头像消息引用了前面那条文字（用 REFIDX 索引）', Boolean(splitImage)
    && /^REFIDX-/.test(String(splitImage?.body?.message_reference?.message_id ?? '')), JSON.stringify(splitImage?.body))

  ws.emit({
    op: 0, s: 7, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'MEMBERREQ1',
      union_openid: 'UNIONREQ1',
      join_request_id: 'JOINREQ999999',
      username: '申请人（再次申请）',
      apply_at: '2026-11-21T00:00:00+08:00',
      verify_info: { verify_message: '想交流', review_qa_list: [{ question: '问题', answer: '想交流' }] },
    },
  })
  await sleep(120)
  const dedupedJoin = (await call('/qq-free/state')).body.pendingJoins
  check('同一个 QQ 的入群申请只保留一条', dedupedJoin.filter((entry) => entry.memberOpenid === 'MEMBERREQ1').length === 1
    && dedupedJoin.find((entry) => entry.memberOpenid === 'MEMBERREQ1')?.joinRequestId === 'JOINREQ999999')

  result = await call('/qq-free/group-admin', 'POST', { action: 'list', groupOpenid: GROUP })
  check('拉取入群申请列表', result.status === 200 && result.body.list.length === 1 && result.body.list[0].member_openid === 'REQ2')
  check('未同意的申请不被自动删除', (await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'MEMBERREQ1'))

  const beforeDeny = sent.length
  ws.emit({
    op: 0, s: 8, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-CMD0', content: '同意 申请人', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_role: 'member' } },
  })
  await sleep(100)
  check('非管理员命令被拒绝', sent.slice(beforeDeny).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CMD0' && item.body?.content?.includes('只有群主、管理员或代管')))

  result = await call('/qq-free/group-managers', 'POST', { action: 'save', groupOpenid: GROUP, memberOpenid: 'DELEGATE1', name: '代管' })
  check('添加代管', result.status === 200 && result.body.state.groupManagers.some((entry) => entry.memberOpenid === 'DELEGATE1'))
  const beforeDelegate = sent.length
  ws.emit({
    op: 0, s: 8, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-DELEGATE', content: '群信息', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'DELEGATE1', member_role: 'member' } },
  })
  await sleep(150)
  const delegateReply = sent.slice(beforeDelegate).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-DELEGATE')
  check('代管可获取群信息', Boolean(delegateReply) && delegateReply.body.content.includes('群 openid：') && delegateReply.body.content.includes(GROUP)
    && delegateReply.body.content.includes('群名称：')
    && delegateReply.body.content.includes('建群时间：')
    && delegateReply.body.content.includes('群成员：'), JSON.stringify(delegateReply?.body))
  await call('/qq-free/group-managers', 'POST', { action: 'remove', groupOpenid: GROUP, memberOpenid: 'DELEGATE1' })

  const beforeCommand = sent.length
  ws.emit({
    op: 0, s: 9, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-CMD1', content: '同意 申请人', group_openid: GROUP, mentions: [], author: { member_role: 'admin', member_nickname: '测试管理员' } },
  })
  await sleep(150)
  const commandReply = sent.slice(beforeCommand).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  check('群内管理员「同意」生效', sent.some((item) => item.target.includes('/approval_join_request/MEMBERREQ1') && item.body?.op === 'approve')
    && commandReply?.body?.msg_id === 'EV-CMD1' && commandReply?.body?.content.includes('已由 测试管理员 通过'), JSON.stringify(commandReply?.body))

  // 群管理指令：不需要 /，也不需要 @机器人；@ 目标成员用官方 <qqbot-at-user/> 形式
  const beforeMute = sent.length
  ws.emit({
    op: 0, s: 70, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-MUTE-NOSLASH', content: '禁 <qqbot-at-user id="MUTETARGET1"/> 30', group_openid: GROUP,
      mentions: [{ member_openid: 'MUTETARGET1', username: '被禁言' }],
      author: { member_openid: 'ADMIN1', member_role: 'admin', member_nickname: '管理' },
    },
  })
  await sleep(180)
  const muteCallNoSlash = sent.slice(beforeMute).find((item) => item.target.includes('/restrict_chat_setting') && JSON.stringify(item.body || {}).includes('MUTETARGET1'))
  const muteReplyNoSlash = sent.slice(beforeMute).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-MUTE-NOSLASH')
  check('群管理指令不需要 / 也不需要 @机器人（禁 @x 30）', Boolean(muteCallNoSlash) && Boolean(muteReplyNoSlash), JSON.stringify(muteReplyNoSlash?.body))

  const beforeMuteSlash = sent.length
  ws.emit({
    op: 0, s: 71, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-MUTE-SLASH', content: '/禁 <qqbot-at-user id="MUTETARGET2"/> 30', group_openid: GROUP,
      mentions: [{ member_openid: 'MUTETARGET2', username: '被禁言2' }],
      author: { member_openid: 'ADMIN1', member_role: 'admin', member_nickname: '管理' },
    },
  })
  await sleep(180)
  const muteCallSlash = sent.slice(beforeMuteSlash).find((item) => item.target.includes('/restrict_chat_setting') && JSON.stringify(item.body || {}).includes('MUTETARGET2'))
  check('群管理指令加 / 也能识别', Boolean(muteCallSlash), JSON.stringify(muteCallSlash?.body))
  check('命令处理后申请已移除', !(await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'MEMBERREQ1'))

  result = await call('/qq-free/group-admin', 'POST', {
    action: 'approve', groupOpenid: GROUP, memberOpenid: 'MEMBERREQ1', joinRequestId: 'JOINREQ123456', operator: '测试管理员',
  })
  check('通过入群申请', result.status === 200 && sent.find((item) => item.target.includes('/approval_join_request/MEMBERREQ1'))?.body?.op === 'approve')
  check('审批记录操作人', result.body.operator === '测试管理员' && (await call('/qq-free/state')).body.lastApproval?.operator === '测试管理员')

  // ── 多人同时申请：不再互相作废；「入群待处理」重发全部未处理通知；不带参数「同意」只批最新一条 ──
  ws.emit({
    op: 0, s: 30, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'MEMBERKEEP1', join_request_id: 'JOINREQKEEP1', username: '待处理甲', apply_at: '2026-11-25T10:00:00+08:00' },
  })
  await sleep(120)
  ws.emit({
    op: 0, s: 31, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'MEMBERKEEP2', join_request_id: 'JOINREQKEEP2', username: '待处理乙', apply_at: '2026-11-25T10:05:00+08:00' },
  })
  await sleep(200)
  const multiPending = (await call('/qq-free/state')).body.pendingJoins
  check('多人申请同时保留（旧的未处理申请不再被删除）',
    multiPending.some((entry) => entry.memberOpenid === 'MEMBERKEEP1')
    && multiPending.some((entry) => entry.memberOpenid === 'MEMBERKEEP2'),
    JSON.stringify(multiPending.map((entry) => entry.memberOpenid)))
  const beforeJoinPending = sent.length
  ws.emit({
    op: 0, s: 32, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-JOINPENDING', content: '入群待处理', group_openid: GROUP, mentions: [], author: { member_openid: 'ADMIN1', member_role: 'admin', member_nickname: '管理' } },
  })
  await sleep(700)
  const resentJoinNotices = sent.slice(beforeJoinPending).filter((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`)
    && String(item.body?.markdown?.content ?? item.body?.content ?? '').includes('新入群申请'))
  const resentReply = sent.slice(beforeJoinPending).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-JOINPENDING')
  check('「入群待处理」不需要 @机器人，重发所有未处理申请通知（带按钮）',
    resentJoinNotices.length >= 3
    && resentJoinNotices.every((item) => (item.body?.keyboard?.content?.rows || []).length > 0)
    && resentJoinNotices.some((item) => String(item.body?.markdown?.content ?? '').includes('待处理甲'))
    && resentJoinNotices.some((item) => String(item.body?.markdown?.content ?? '').includes('待处理乙'))
    && String(resentReply?.body?.content ?? '').includes('已重新发送'),
    JSON.stringify({ notices: resentJoinNotices.length, reply: resentReply?.body?.content }))
  const beforeLatestApprove = sent.length
  ws.emit({
    op: 0, s: 33, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-APPROVE-LATEST', content: '同意', group_openid: GROUP, mentions: [], author: { member_openid: 'ADMIN1', member_role: 'admin', member_nickname: '管理' } },
  })
  await sleep(300)
  check('不带参数的「同意」只同意最新一条申请，旧申请保持不动',
    sent.slice(beforeLatestApprove).some((item) => item.target.includes('/approval_join_request/MEMBERKEEP2') && item.body?.op === 'approve')
    && !sent.slice(beforeLatestApprove).some((item) => item.target.includes('/approval_join_request/MEMBERKEEP1'))
    && (await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'MEMBERKEEP1'),
    JSON.stringify(sent.slice(beforeLatestApprove).map((item) => ({ t: item.target, b: item.body }))))
  await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'MEMBERKEEP1' })
  await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'MEMBERREQ2' })

  // 入群问答自动通过：答案一致直接同意，不一致继续人工
  result = await call('/qq-free/join-answer', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, question: '入群暗号是什么', answer: '芝麻开门' })
  check('保存入群问答', result.status === 200 && result.body.state.joinAnswers[GROUP]?.answer === '芝麻开门')
  // 按 QQ 资料卡等级自动同意入群（每群独立）
  result = await call('/qq-free/join-level', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, minLevel: 25 })
  check('保存按 QQ 等级自动同意', result.status === 200
    && result.body.state.joinLevelRules[GROUP]?.enabled === true
    && result.body.state.joinLevelRules[GROUP]?.minLevel === 25)
  await call('/qq-free/join-level', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, minLevel: 25 })
  const beforeAuto = sent.length
  ws.emit({
    op: 0, s: 9, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'MEMBERAUTO1',
      join_request_id: 'JOINAUTO1',
      username: '答对的人',
      verify_info: { verify_message: ' 芝麻开门 ' },
    },
  })
  await sleep(250)
  const autoApproveCall = sent.slice(beforeAuto).find((item) => item.method === 'POST' && item.target.includes('/approval_join_request/MEMBERAUTO1'))
  check('答案一致自动通过入群申请', Boolean(autoApproveCall) && autoApproveCall.body?.op === 'approve' && autoApproveCall.body?.join_request_id === 'JOINAUTO1', JSON.stringify(autoApproveCall?.body))
  check('自动通过后不留待处理申请', !(await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'MEMBERAUTO1'))
  check('自动通过记录操作人', (await call('/qq-free/state')).body.lastApproval?.operator === '自动验证')
  const beforeAutoQa = sent.length
  ws.emit({
    op: 0, s: 9, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'MEMBERAUTO2',
      join_request_id: 'JOINAUTO2',
      username: '答对的人二',
      verify_info: { review_qa_list: [{ question: '暗号', answer: '芝麻 开门' }] },
    },
  })
  await sleep(250)
  check('问答列表答案也能自动通过', sent.slice(beforeAutoQa).some((item) => item.target.includes('/approval_join_request/MEMBERAUTO2')))
  const beforeAutoBad = sent.length
  ws.emit({
    op: 0, s: 9, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'MEMBERBAD1',
      join_request_id: 'JOINBAD1',
      username: '答错的人',
      verify_info: { verify_message: '开错门' },
    },
  })
  await sleep(200)
  check('答案不一致仍转人工审批', !sent.slice(beforeAutoBad).some((item) => item.target.includes('/approval_join_request/MEMBERBAD1'))
    && (await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'MEMBERBAD1'))
  await call('/qq-free/join-answer', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, question: '入群暗号是什么', answer: '芝麻开门' })
  const beforeAutoOff = sent.length
  ws.emit({
    op: 0, s: 9, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'MEMBEROFF1',
      join_request_id: 'JOINOFF1',
      username: '关闭后',
      verify_info: { verify_message: '芝麻开门' },
    },
  })
  await sleep(200)
  check('关闭自动通过后不再自动同意', !sent.slice(beforeAutoOff).some((item) => item.target.includes('/approval_join_request/MEMBEROFF1')))

  // ── 组合规则：等级审核开着时，答案对但等级没到不处理；star+等级同时开也不处理 ──
  await call('/qq-free/join-answer', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, question: '入群暗号是什么', answer: '芝麻开门' })
  await call('/qq-free/join-level', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, minLevel: 25 })
  // 本人本地成员记录里的 QQ 等级是 24（低于 25）→ 答案对也不该自动同意
  const beforeLowLevel = sent.length
  ws.emit({
    op: 0, s: 9, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINLOWLV', username: '目标', verify_info: { verify_message: '芝麻开门' } },
  })
  await sleep(400)
  check('等级审核开着：答案对但等级没到 → 不自动同意、也不拒绝',
    !sent.slice(beforeLowLevel).some((item) => item.target.includes('/approval_join_request/TARGET123456')),
    JSON.stringify(sent.slice(beforeLowLevel).map((item) => ({ t: item.target, b: item.body }))))
  // star 审核也打开 → 同时开着两条就不处理，也不去查 star
  await call('/qq-free/join-star', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, repoUrl: 'https://github.com/owner/proj' })
  githubCalls.length = 0
  const beforeBothOn = sent.length
  ws.emit({
    op: 0, s: 9, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'MEMBERBOTH1', join_request_id: 'JOINBOTH1', username: '双开的人', verify_info: { verify_message: '芝麻开门' } },
  })
  await sleep(400)
  check('star+等级同时开：不自动同意、也不拒绝',
    !sent.slice(beforeBothOn).some((item) => item.target.includes('/approval_join_request/MEMBERBOTH1')),
    JSON.stringify(sent.slice(beforeBothOn).map((item) => ({ t: item.target, b: item.body }))))
  check('star+等级同时开：不去查 GitHub star', githubCalls.length === 0, JSON.stringify(githubCalls))
  check('star+等级同时开：申请留在待处理列表（转人工）',
    (await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'MEMBERBOTH1'))
  await call('/qq-free/join-star', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, repoUrl: 'https://github.com/owner/proj' })
  await call('/qq-free/join-level', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, minLevel: 25 })
  await call('/qq-free/join-answer', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, question: '入群暗号是什么', answer: '芝麻开门' })
  await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'MEMBERBOTH1' })
  await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'MEMBERBAD1' })
  await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'MEMBEROFF1' })

  // ── GitHub star 入群审核（每群独立项目） ──────────────────────────────
  result = await call('/qq-free/join-star', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, repoUrl: 'https://github.com/owner/proj' })
  check('保存本群 GitHub star 审核', result.status === 200 && result.body.state.joinStarRules[GROUP]?.enabled === true && result.body.state.joinStarRules[GROUP]?.repoUrl === 'https://github.com/owner/proj')
  // 已 star → 自动同意
  githubCalls.length = 0
  const beforeStar = sent.length
  ws.emit({
    op: 0, s: 91, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'STARMEMBER1',
      join_request_id: 'JOINSTAR1',
      username: 'star 用户',
      verify_info: { review_qa_list: [{ question: 'GitHub username', answer: 'octocat' }] },
    },
  })
  await sleep(300)
  check('已 star 自动同意入群', sent.slice(beforeStar).some((item) => item.target.includes('/approval_join_request/STARMEMBER1') && item.body?.op === 'approve'))
  check('核对走了 GitHub 用户与 star 接口', githubCalls.some((url) => url.includes('/users/octocat')) && githubCalls.some((url) => url.includes('/users/octocat/starred')))
  // 查无此人 → 群里提示
  const beforeGhost = sent.length
  ws.emit({
    op: 0, s: 92, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'STARMEMBER2',
      join_request_id: 'JOINSTAR2',
      username: 'ghost',
      verify_info: { verify_message: 'ghost-user' },
    },
  })
  await sleep(300)
  const ghostNotice = sent.slice(beforeGhost).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && typeof item.body?.content === 'string' && item.body.content.includes('ghost-user'))
  check('GitHub 查无此人时群里提示', Boolean(ghostNotice), JSON.stringify(sent.slice(beforeGhost).map((item) => item.body?.content)))
  // 没填 username → 群里提示填写
  const beforeStarEmpty = sent.length
  ws.emit({
    op: 0, s: 93, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'STARMEMBER3', join_request_id: 'JOINSTAR3', username: '没填的人', verify_info: { verify_message: '我想进群' } },
  })
  await sleep(300)
  check('没填 GitHub username 时群里提示填写', sent.slice(beforeStarEmpty).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && String(item.body?.content ?? '').includes('GitHub username')))
  // 关掉本群审核，避免影响后续测试
  await call('/qq-free/join-star', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, repoUrl: 'https://github.com/owner/proj' })
  await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'STARMEMBER2' })
  await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'STARMEMBER3' })

  result = await call('/qq-free/group-admin', 'POST', { action: 'mute', groupOpenid: GROUP, memberOpenid: 'MEMBERREQ1', minutes: 30 })
  const muteCall = sent.filter((item) => item.target.includes('/restrict_chat_setting')).at(-1)
  check('禁言成员', result.status === 200 && muteCall?.body?.members?.[0]?.op === 'add')

  result = await call('/qq-free/group-admin', 'POST', { action: 'unmute', groupOpenid: GROUP, memberOpenid: 'MEMBERREQ1' })
  const unmuteCall = sent.filter((item) => item.target.includes('/restrict_chat_setting')).at(-1)
  check('解除禁言', result.status === 200 && unmuteCall?.body?.members?.[0]?.op === 'del')

  result = await call('/qq-free/group-admin', 'POST', { action: 'kick', groupOpenid: GROUP, memberOpenid: 'MEMBERREQ1' })
  check('踢出成员', result.status === 200 && sent.find((item) => item.target.includes('/batch_remove_members'))?.body?.member_openids?.[0] === 'MEMBERREQ1')

  result = await call('/qq-free/group-admin', 'POST', { action: 'mutes', groupOpenid: GROUP })
  check('查询禁言状态', result.status === 200 && result.body.mutes.global_rule.mode === 'none')

  const beforeMod = sent.length
  ws.emit({
    op: 0, s: 10, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-MUTE', content: '禁言 30', group_openid: GROUP,
      mentions: [{ bot: true, is_you: true }, { member_openid: 'TARGET123456', is_you: false }],
      author: { member_openid: 'ADMIN1', member_role: 'admin' },
    },
  })
  await sleep(150)
  const modMute = sent.slice(beforeMod).filter((item) => item.target.includes('/restrict_chat_setting')).at(-1)
  const modReply = sent.slice(beforeMod).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-MUTE')
  check('群内 @成员 禁言', modMute?.body?.members?.[0]?.member_openid === 'TARGET123456' && modReply?.body?.content.includes('已禁言'), JSON.stringify(modMute?.body))

  ws.emit({
    op: 0, s: 11, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-KICK', content: '踢人', group_openid: GROUP,
      mentions: [{ bot: true, is_you: true }, { member_openid: 'TARGET123456', is_you: false }],
      author: { member_openid: 'ADMIN1', member_role: 'admin' },
    },
  })
  await sleep(150)
  const modKick = sent.filter((item) => item.target.includes('/batch_remove_members')).at(-1)
  check('群内 @成员 踢人', modKick?.body?.member_openids?.[0] === 'TARGET123456', JSON.stringify(modKick?.body))

  const beforeNoAt = sent.length
  ws.emit({
    op: 0, s: 12, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-MUTE-NOAT', content: '禁<@TARGET123456>', group_openid: GROUP,
      mentions: [{ member_openid: 'TARGET123456', is_you: false }],
      author: { member_openid: 'ADMIN2', member_nickname: '操作员', member_role: 'admin' },
    },
  })
  await sleep(150)
  const noAtMute = sent.slice(beforeNoAt).find((item) => item.target.includes('/restrict_chat_setting'))
  const noAtReply = sent.slice(beforeNoAt).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-MUTE-NOAT')
  check('不 @ 机器人也能禁@成员并显示操作人', noAtMute?.body?.members?.[0]?.member_openid === 'TARGET123456' && noAtReply?.body?.content?.includes('操作人：操作员'), JSON.stringify(noAtReply?.body))

  // 「禁@某人60」这种不带空格的写法：数字可选，默认 60 分钟
  const muteTrial = async (id, content, memberRole = 'admin') => {
    const before = sent.length
    ws.emit({
      op: 0, s: 13, t: 'GROUP_MESSAGE_CREATE',
      d: { id, content, group_openid: GROUP, mentions: [{ member_openid: 'TARGET123456', is_you: false }], author: { member_openid: 'ADMIN3', member_role: memberRole } },
    })
    await sleep(120)
    const call = sent.slice(before).filter((item) => item.target.includes('/restrict_chat_setting')).at(-1)
    const reply = sent.slice(before).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === id)
    return { call, reply }
  }
  const muteAttached = await muteTrial('EV-MUTE-ATTACH', '禁<@TARGET123456>60')
  check('「禁@成员60」按 60 分钟禁言', muteAttached.call?.body?.members?.[0]?.member_openid === 'TARGET123456'
    && muteAttached.reply?.body?.content?.includes('60 分钟'), JSON.stringify({ reply: muteAttached.reply?.body, call: muteAttached.call?.body }))
  const muteDefault = await muteTrial('EV-MUTE-DEFAULT', '禁<@TARGET123456>')
  check('「禁@成员」默认 60 分钟', muteDefault.reply?.body?.content?.includes('60 分钟'), JSON.stringify(muteDefault.reply?.body))
  const muteMinutes = await muteTrial('EV-MUTE-MINUTES', '禁言<@TARGET123456>25分钟')
  check('「禁言@成员25分钟」按 25 分钟禁言', muteMinutes.reply?.body?.content?.includes('25 分钟'), JSON.stringify({ reply: muteMinutes.reply?.body, call: muteMinutes.call?.body }))
  const kickAliasBefore = sent.length
  ws.emit({
    op: 0, s: 13, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-KICK-ALIAS', content: '飞<@TARGET123456>', group_openid: GROUP, mentions: [{ member_openid: 'TARGET123456', is_you: false }], author: { member_openid: 'ADMIN3', member_role: 'admin' } },
  })
  await sleep(120)
  check('「飞@成员」也能踢人', sent.slice(kickAliasBefore).some((item) => item.target.includes('/batch_remove_members') && item.body?.member_openids?.includes('TARGET123456')))

  // 群管理常开：群主/管理员引用一条消息 + @机器人 发「撤回」→ 撤回被引用的那条消息，不复述
  const beforeQuoteRecall = sent.length
  ws.emit({
    op: 0, s: 14, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-RECALL',
      content: '<qqbot-at-user id="BOT"/> 撤回',
      group_openid: GROUP,
      mentions: [{ bot: true, is_you: true }],
      message_reference: { message_id: 'QUOTED-MSG-1' },
      author: { member_openid: 'ADMIN4', member_role: 'admin', member_nickname: '引用管理' },
    },
  })
  await sleep(200)
  const quoteRecallCalls = sent.slice(beforeQuoteRecall)
  const quoteRecallDelete = quoteRecallCalls.find((item) => item.method === 'DELETE' && item.target.includes('/messages/QUOTED-MSG-1'))
  const quoteRecallReply = quoteRecallCalls.find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-RECALL')
  check('引用消息 + @机器人 撤回：撤回被引用的那条', Boolean(quoteRecallDelete)
    && String(quoteRecallReply?.body?.content ?? '').includes('已撤回被引用的那条消息'), JSON.stringify(quoteRecallReply?.body))
  check('引用撤回不复述被撤回的内容', !quoteRecallCalls.some((item) => String(item.body?.content ?? '').includes('对方已撤回')))

  // 群主引用一条消息，即使不 @机器人 也生效（用户要求的用法是「引用 + /撤回」，
  // 引用标记本身已经足够明确，不必强迫再 @）
  const beforeQuoteNoMention = sent.length
  ws.emit({
    op: 0, s: 15, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-NOMENTION', content: '/撤回', group_openid: GROUP, mentions: [],
      message_reference: { message_id: 'QUOTED-MSG-2' },
      author: { member_openid: 'ADMIN4', member_role: 'admin' },
    },
  })
  await sleep(250)
  const noMentionReply = sent.slice(beforeQuoteNoMention)
    .find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-NOMENTION')
  check('引用 + /撤回 不 @机器人 也生效', Boolean(noMentionReply), JSON.stringify(noMentionReply?.body))

  // 完全没引用、也没 @机器人 的「撤回」：不当作指令（否则会误伤日常聊天）
  const beforeQuoteBare = sent.length
  ws.emit({
    op: 0, s: 15, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-QUOTE-BARE', content: '撤回', group_openid: GROUP, mentions: [], author: { member_openid: 'ADMIN4', member_role: 'admin' } },
  })
  await sleep(200)
  check('没引用也没 @机器人 的「撤回」不触发', !sent.slice(beforeQuoteBare)
    .some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-BARE'))

  // 普通成员引用 + @机器人 撤回：没有权限
  const beforeQuoteDenied = sent.length
  ws.emit({
    op: 0, s: 16, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-DENIED', content: '<qqbot-at-user id="BOT"/> 撤回', group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      message_reference: { message_id: 'QUOTED-MSG-3' },
      author: { member_openid: 'NORMALUSER3', member_role: 'member' },
    },
  })
  await sleep(150)
  const quoteDeniedReply = sent.slice(beforeQuoteDenied).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-DENIED')
  check('普通成员不能引用撤回', !sent.slice(beforeQuoteDenied).some((item) => item.method === 'DELETE')
    && String(quoteDeniedReply?.body?.content ?? '').includes('只有群主、管理员或代管'), JSON.stringify(quoteDeniedReply?.body))

  // 官方只给 ref_msg_idx（REFIDX_… 是索引，不是可删的消息 id）：不能拿它去 DELETE
  const beforeQuoteExt = sent.length
  ws.emit({
    op: 0, s: 18, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-EXT', content: '<qqbot-at-user id="BOT"/> 撤回', group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      message_scene: { source: 'QUOTE', ext: ['msg_idx=MSGIDX-SELF', 'ref_msg_idx=REFIDX-TARGET'] },
      author: { member_openid: 'ADMIN4', member_role: 'owner' },
    },
  })
  await sleep(600)
  const quoteExtCalls = sent.slice(beforeQuoteExt)
  check('REFIDX 索引和 msg_idx 都不会被当成消息 id 去删',
    !quoteExtCalls.some((item) => item.method === 'DELETE' && /REFIDX|MSGIDX-SELF/.test(String(item.target ?? ''))),
    JSON.stringify(quoteExtCalls.map((item) => ({ m: item.method, t: item.target }))))
  check('官方只给索引时回复里说明卡在哪一步', quoteExtCalls.some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`)
    && item.body?.msg_id === 'EV-QUOTE-EXT' && /尝试记录|撤回失败/.test(String(item.body?.content ?? ''))),
    JSON.stringify(quoteExtCalls.find((item) => item.body?.msg_id === 'EV-QUOTE-EXT')?.body))

  // 正文里带 <reply id="..."> 的写法也要认
  const beforeQuoteTag = sent.length
  ws.emit({
    op: 0, s: 19, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-TAG', content: '<reply id="REPLY-TAG-TARGET"/><qqbot-at-user id="BOT"/> 撤回', group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      author: { member_openid: 'ADMIN4', member_role: 'admin' },
    },
  })
  await sleep(200)
  check('正文 <reply id> 里的引用 id 也能撤回', sent.slice(beforeQuoteTag).some((item) => item.method === 'DELETE' && item.target.includes('/messages/REPLY-TAG-TARGET')),
    JSON.stringify(sent.slice(beforeQuoteTag).map((item) => item.target)))

  const beforeQuoteMissing = sent.length
  ws.emit({
    op: 0, s: 17, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-QUOTE-MISSING', content: '<qqbot-at-user id="BOT"/> 撤回', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ADMIN4', member_role: 'admin' } },
  })
  await sleep(150)
  const quoteMissingReply = sent.slice(beforeQuoteMissing).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-MISSING')
  check('没引用时提示先引用要撤回的消息', String(quoteMissingReply?.body?.content ?? '').includes('请先引用'), JSON.stringify(quoteMissingReply?.body))

  ws.emit({
    op: 0, s: 12, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'MEMBERREQ2', join_request_id: 'JOINREQ654321', username: '另一位' },
  })
  await sleep(120)
  const replacedJoin = (await call('/qq-free/state')).body.pendingJoins
  check('多人申请入群时旧申请不再作废（同一人重复申请只留最新一条）',
    replacedJoin.some((entry) => entry.memberOpenid === 'MEMBERREQ2' && entry.joinRequestId === 'JOINREQ654321')
    && replacedJoin.some((entry) => entry.memberOpenid === 'TARGET123456')
    && replacedJoin.filter((entry) => entry.memberOpenid === 'MEMBERREQ2').length === 1,
    JSON.stringify(replacedJoin.map((entry) => ({ m: entry.memberOpenid, j: entry.joinRequestId }))))
  ws.emit({ op: 0, s: 13, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'MEMBERREQ2' } })
  await sleep(120)
  check('成员入群后自动清掉申请', !(await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'MEMBERREQ2'))

  result = await call('/qq-free/config', 'POST', {
    moderationEnabled: true,
    moderationGroups: [GROUP],
    bannedWords: ['坏词'],
    moderationMuteMinutes: 5,
  })
  check('保存违禁词设置', result.status === 200 && result.body.state.moderation.words.includes('坏词'))

  // 违禁词匹配忽略空格（防止「坏 词」插空格绕过）
  await call('/qq-free/config', 'POST', { bannedWords: ['坏 词'], moderationGroups: [GROUP], moderationEnabled: true })
  const beforeSpace1 = sent.length
  ws.emit({ op: 0, s: 19, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-SPACE1', content: '这里有坏词', group_openid: GROUP, mentions: [], author: { member_openid: 'SPACEUSER1', member_role: 'member' } } })
  await sleep(150)
  check('配置带空格的违禁词也能命中无空格消息', sent.slice(beforeSpace1).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-SPACE1')))
  await call('/qq-free/config', 'POST', { bannedWords: ['坏词'], moderationGroups: [GROUP], moderationEnabled: true })
  const beforeSpace2 = sent.length
  ws.emit({ op: 0, s: 19, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-SPACE2', content: '这里有 坏 词', group_openid: GROUP, mentions: [], author: { member_openid: 'SPACEUSER2', member_role: 'member' } } })
  await sleep(150)
  check('消息里插空格也照样命中违禁词', sent.slice(beforeSpace2).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-SPACE2')))

  // 英文大小写/全角同词视为同一个，保存时自动去重去空格
  await call('/qq-free/config', 'POST', { bannedWords: ['lz', 'LZ', ' l z ', 'tg', 'TG', 'ｌｚ'], moderationGroups: [GROUP], moderationEnabled: true })
  const savedWords = (await call('/qq-free/state')).body.moderation.words
  check('违禁词自动去重去空格（lz/LZ/ｌｚ、tg/TG 视作同一个）', savedWords.length === 2
    && savedWords.includes('lz') && savedWords.includes('tg'), JSON.stringify(savedWords))
  const beforeCase = sent.length
  ws.emit({ op: 0, s: 19, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CASE1', content: 'LZ', group_openid: GROUP, mentions: [], author: { member_openid: 'CASEUSER1', member_role: 'member' } } })
  ws.emit({ op: 0, s: 19, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CASE2', content: 'ＴＧ', group_openid: GROUP, mentions: [], author: { member_openid: 'CASEUSER2', member_role: 'member' } } })
  await sleep(150)
  check('群内发 LZ 命中违禁词 lz', sent.slice(beforeCase).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-CASE1')))
  check('群内发全角 TG 命中违禁词 tg', sent.slice(beforeCase).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-CASE2')))
  await call('/qq-free/moderation', 'POST', { action: 'reset', key: `${GROUP}:CASEUSER1` })
  await call('/qq-free/moderation', 'POST', { action: 'reset', key: `${GROUP}:CASEUSER2` })
  await call('/qq-free/config', 'POST', { bannedWords: ['坏词'], moderationGroups: [GROUP], moderationEnabled: true })
  await call('/qq-free/moderation', 'POST', { action: 'reset', key: `${GROUP}:SPACEUSER1` })
  await call('/qq-free/moderation', 'POST', { action: 'reset', key: `${GROUP}:SPACEUSER2` })

  // 表情包 / 纯表情消息不参与违禁词检测
  const emitEmoji = (id, content, memberOpenid) => ws.emit({ op: 0, s: 18, t: 'GROUP_MESSAGE_CREATE', d: { id, content, group_openid: GROUP, mentions: [], author: { member_openid: memberOpenid, member_role: 'member' } } })
  const beforeEmoji = sent.length
  emitEmoji('EV-EMOJI1', '😀😀😀', 'EMOJIUSER1')
  emitEmoji('EV-EMOJI2', '[表情]', 'EMOJIUSER2')
  await sleep(150)
  check('纯表情消息不算违规', !sent.slice(beforeEmoji).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-EMOJI'))
    && !sent.slice(beforeEmoji).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`)))
  const beforeEmojiMix = sent.length
  emitEmoji('EV-EMOJI3', '坏词😀', 'EMOJIUSER3')
  await sleep(150)
  check('带文字的表情消息仍按违禁词处理', sent.slice(beforeEmojiMix).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-EMOJI3')))
  await call('/qq-free/moderation', 'POST', { action: 'reset', key: `${GROUP}:EMOJIUSER3` })
  const lastEvent = (await call('/qq-free/state')).body.lastModerationEvent
  check('记录最近一次违禁词检测内容（便于排查误判）', lastEvent?.result === 'hit' && lastEvent.content === '坏词😀', JSON.stringify(lastEvent))
  const events = (await call('/qq-free/state')).body.moderationEvents || []
  check('保留最近若干条检测记录', events.length >= 3
    && events.some((item) => item.result === 'skipped-emoji' && item.content === '😀😀😀'), JSON.stringify(events.slice(0, 3)))

  // QQ 表情/图片标签里带 base64，字节里可能碰巧出现违禁词（cs/sb/88 等），不能算违规
  await call('/qq-free/config', 'POST', { bannedWords: ['cs'], moderationGroups: [GROUP], moderationEnabled: true })
  const qqFace = '<faceType=1,faceId="11",ext="eyJ0ZXh0Ijoi5Y+R5oCSIn0=">'
  const beforeFace = sent.length
  ws.emit({ op: 0, s: 17, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-FACE1', content: qqFace, group_openid: GROUP, mentions: [], author: { member_openid: 'FACEUSER1', member_role: 'member' } } })
  ws.emit({ op: 0, s: 17, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-IMG1', content: '<img src="https://example.com/cs.png">', group_openid: GROUP, mentions: [], author: { member_openid: 'FACEUSER2', member_role: 'member' } } })
  await sleep(150)
  check('QQ 表情/图片标签里的 base64 不算违规', !sent.slice(beforeFace).some((item) => item.method === 'DELETE' && /EV-(FACE|IMG)1/.test(item.target))
    && !sent.slice(beforeFace).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`)))
  const beforeFaceText = sent.length
  ws.emit({ op: 0, s: 17, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-FACE-TEXT', content: `${qqFace} cs`, group_openid: GROUP, mentions: [], author: { member_openid: 'FACEUSER3', member_role: 'member' } } })
  await sleep(150)
  check('表情标签后面带的文字仍然检测', sent.slice(beforeFaceText).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-FACE-TEXT')))
  await call('/qq-free/moderation', 'POST', { action: 'reset', key: `${GROUP}:FACEUSER3` })
  const faceEvent = ((await call('/qq-free/state')).body.moderationEvents || []).find((item) => item.content === qqFace)
  check('记录里能看到表情消息原文', faceEvent?.result === 'skipped-emoji', JSON.stringify(faceEvent))
  // 恢复给后面的违规次数测试用
  await call('/qq-free/config', 'POST', { bannedWords: ['坏词'], moderationGroups: [GROUP], moderationEnabled: true, moderationMuteMinutes: 5 })

  const emitBad = (id, content, role) => ws.emit({
    op: 0, s: 20 + Number(id.slice(-1)), t: 'GROUP_MESSAGE_CREATE',
    d: { id, content, group_openid: GROUP, mentions: [], author: { member_openid: 'BADUSER1', member_nickname: '捣乱的', member_role: role } },
  })
  const beforeBad = sent.length
  emitBad('EV-BAD1', '这里有坏词', 'member')
  await sleep(150)
  check('第 1 次违规撤回并警告', sent.some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-BAD1'))
    && sent.slice(beforeBad).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.content?.includes('第 1 次')))
  emitBad('EV-BAD2', '又是坏词', 'member')
  await sleep(150)
  check('第 2 次违规禁言', sent.some((item) => item.method === 'POST' && item.target.includes('/restrict_chat_setting') && item.body?.members?.[0]?.member_openid === 'BADUSER1')
    && sent.some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.content?.includes('第 2 次')))
  emitBad('EV-BAD3', '还是坏词', 'member')
  await sleep(150)
  check('第 3 次违规踢出', sent.some((item) => item.target.includes('/batch_remove_members') && item.body?.member_openids?.[0] === 'BADUSER1')
    && sent.some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.content?.includes('第 3 次')))
  check('踢出后违规次数清零', (await call('/qq-free/state')).body.moderation.strikes.every((entry) => entry.memberOpenid !== 'BADUSER1'))

  // 自定义处罚次数：第几次禁言 / 第几次踢出
  result = await call('/qq-free/config', 'POST', { moderationMuteAfter: 1, moderationKickAfter: 3 })
  check('自定义违规次数保存成功', result.status === 200
    && result.body.state.moderation.muteAfter === 1
    && result.body.state.moderation.kickAfter === 3, JSON.stringify(result.body.state.moderation))
  const badThreshold = await call('/qq-free/config', 'POST', { moderationMuteAfter: 5, moderationKickAfter: 3 })
  check('踢出次数必须大于禁言次数', badThreshold.status === 400 && /大于/.test(String(badThreshold.body.error)), JSON.stringify(badThreshold.body))

  const emitBad2 = (id, content) => ws.emit({
    op: 0, s: 40 + Number(id.slice(-1)), t: 'GROUP_MESSAGE_CREATE',
    d: { id, content, group_openid: GROUP, mentions: [], author: { member_openid: 'BADUSER2', member_nickname: '二犯', member_role: 'member' } },
  })
  const kickedBad2 = () => sent.some((item) => item.method === 'POST' && item.target.includes('/batch_remove_members') && item.body?.member_openids?.includes('BADUSER2'))
  emitBad2('EV-BAD5', '又来坏词')
  await sleep(150)
  check('自定义第 1 次即禁言', sent.some((item) => item.method === 'POST' && item.target.includes('/restrict_chat_setting')
    && item.body?.members?.[0]?.member_openid === 'BADUSER2') && !kickedBad2())
  emitBad2('EV-BAD6', '继续坏词')
  await sleep(150)
  check('未到踢出次数时只禁言不踢', !kickedBad2())
  emitBad2('EV-BAD7', '第三次坏词')
  await sleep(150)
  check('达到自定义踢出次数后踢出', kickedBad2())

  await call('/qq-free/config', 'POST', { moderationMuteAfter: 0, moderationKickAfter: 2 })
  const emitBad3 = (id) => ws.emit({
    op: 0, s: 50 + Number(id.slice(-1)), t: 'GROUP_MESSAGE_CREATE',
    d: { id, content: '坏词三号', group_openid: GROUP, mentions: [], author: { member_openid: 'BADUSER3', member_nickname: '三犯', member_role: 'member' } },
  })
  const mutedBad3 = () => sent.some((item) => item.method === 'POST' && item.target.includes('/restrict_chat_setting') && item.body?.members?.[0]?.member_openid === 'BADUSER3')
  emitBad3('EV-BAD8')
  await sleep(150)
  check('禁言次数设为 0 时第 1 次只警告', !mutedBad3())
  emitBad3('EV-BAD9')
  await sleep(150)
  check('禁言关闭时达到踢出次数直接踢出', sent.some((item) => item.method === 'POST' && item.target.includes('/batch_remove_members') && item.body?.member_openids?.includes('BADUSER3')))
  await call('/qq-free/config', 'POST', { moderationMuteAfter: 2, moderationKickAfter: 3 })


  const beforeAdminBad = sent.length
  emitBad('EV-BAD4', '管理员也发坏词', 'admin')
  await sleep(100)
  check('管理员不被违禁词处罚', !sent.slice(beforeAdminBad).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-BAD4')))

  // 自动撤回链接 / 自动撤回脏话：两个独立开关，可以同时打开，处罚规则和违禁词一样
  await call('/qq-free/config', 'POST', { bannedWords: ['坏词'], moderationGroups: [GROUP], moderationEnabled: true })
  const emitBy = (id, content, memberOpenid) => ws.emit({
    op: 0, s: 60 + (id.length % 20), t: 'GROUP_MESSAGE_CREATE',
    d: { id, content, group_openid: GROUP, mentions: [], author: { member_openid: memberOpenid, member_nickname: '违规人', member_role: 'member' } },
  })
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: [] })
  const beforeFiltersOff = sent.length
  emitBy('EV-LINK-OFF', '看一下 https://example.com/abc', 'LINKUSER0')
  emitBy('EV-ABUSE-OFF', '你个傻逼', 'ABUSEUSER0')
  await sleep(200)
  check('两个自动撤回开关没开时不处理链接和脏话', !sent.slice(beforeFiltersOff).some((item) => item.method === 'DELETE'))

  // 只开「自动撤回链接」
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['linkFilter'] })
  const beforeLinkOn = sent.length
  emitBy('EV-LINK1', '看一下 https://example.com/abc', 'LINKUSER1')
  await sleep(200)
  check('自动撤回链接：命中就撤回并提示', sent.slice(beforeLinkOn).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-LINK1'))
    && sent.slice(beforeLinkOn).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.content?.includes('违规链接')))
  const beforeLinkBare = sent.length
  emitBy('EV-LINK2', '这个站点 www.example.com 不错', 'LINKUSER2')
  await sleep(150)
  check('裸域名 / 带 www 的链接也能识别', sent.slice(beforeLinkBare).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-LINK2')))
  const beforeNotLink = sent.length
  emitBy('EV-NOTLINK', '版本 v1.2.3 更新了', 'LINKUSER9')
  await sleep(150)
  check('普通数字/版本号不算链接', !sent.slice(beforeNotLink).some((item) => item.method === 'DELETE'))
  const beforeAbuseOff = sent.length
  emitBy('EV-ABUSE1', '你个傻逼', 'ABUSEUSER1')
  await sleep(150)
  check('只开链接时不撤回脏话', !sent.slice(beforeAbuseOff).some((item) => item.method === 'DELETE'))

  // 两个开关同时打开
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['linkFilter', 'abuseFilter'] })
  const beforeBoth = sent.length
  emitBy('EV-LINK3', 'https://example.org/x', 'LINKUSER3')
  emitBy('EV-ABUSE3', '你妈的', 'ABUSEUSER2')
  await sleep(300)
  check('两个开关能同时打开：链接和脏话都撤回', sent.slice(beforeBoth).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-LINK3'))
    && sent.slice(beforeBoth).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-ABUSE3')))
  check('脏话提示写的是违规脏话', sent.slice(beforeBoth).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.content?.includes('违规脏话')))

  // 处罚次数与违禁词共用：同一个人第 2 次触发禁言（此时禁言阈值是 2）
  const beforeSharedStrike = sent.length
  emitBy('EV-LINK4', '再发一次 https://example.net/y', 'LINKUSER3')
  await sleep(250)
  check('自动撤回也走同一套违规次数（第 2 次禁言）', sent.slice(beforeSharedStrike).some((item) => item.method === 'POST' && item.target.includes('/restrict_chat_setting') && item.body?.members?.[0]?.member_openid === 'LINKUSER3'))

  // 关闭立即生效
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['linkFilter'] })
  const beforeClose = sent.length
  emitBy('EV-ABUSE4', '傻逼', 'ABUSEUSER3')
  await sleep(200)
  check('关闭「自动撤回脏话」立即生效', !sent.slice(beforeClose).some((item) => item.method === 'DELETE'))

  // 自动撤回违规内容：色情 / 引流 / 广告
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['contentFilter'] })
  const contentCase = async (id, text, memberOpenid, expectWord) => {
    const before = sent.length
    emitBy(id, text, memberOpenid)
    await sleep(200)
    const deleted = sent.slice(before).some((item) => item.method === 'DELETE' && item.target.includes(`/messages/${id}`))
    const reply = sent.slice(before).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
    check(`自动撤回违规内容：${text.slice(0, 8)}… 命中「${expectWord}」`, deleted
      && String(reply?.body?.content ?? '').includes(expectWord), String(reply?.body?.content ?? ''))
  }
  await contentCase('EV-SEX1', '约炮私聊我', 'CONTENTUSER1', '色情内容')
  await contentCase('EV-DRAIN1', '扫码进群领福利', 'CONTENTUSER2', '引流信息')
  await contentCase('EV-AD1', '代刷 日赚三百', 'CONTENTUSER3', '广告')
  await contentCase('EV-PHONE1', '有事联系 13812345678', 'CONTENTUSER4', '引流信息')

  // 外挂 / 社工 也算违规内容（宣群、卡片、抖动、复读等规则用户要求去掉）
  await contentCase('EV-CHEAT1', '出个外挂 锁头透视', 'CONTENTUSER6', '外挂/作弊内容')
  await contentCase('EV-DOX1', '开盒查档 四件套', 'CONTENTUSER7', '社工/开盒内容')
  // 违规链接：短链/灰产后缀算，普通链接不算（普通链接归 linkFilter）
  await contentCase('EV-RISKY1', '点这个 https://t.cn/abc123 有惊喜', 'CONTENTUSER10', '违规链接')

  // 只开「违规内容」时不再把链接当违规（链接归「自动撤回链接」开关管）
  const beforeContentLink = sent.length
  emitBy('EV-CONTENT-LINK', '看看这个 https://example.com/x', 'CONTENTUSER9')
  await sleep(200)
  check('只开「违规内容」时链接不撤（链接由单独开关管）', !sent.slice(beforeContentLink).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-CONTENT-LINK')))

  // 词库没命中的广告：交给模型判断（contentFilterAi）
  const beforeAiAd = sent.length
  emitBy('EV-AIAD1', '香港轻量 2H2G 10M 15一月 支持USDT提现 通道稳定 秒到结算', 'AICONTENT1')
  await sleep(700)
  const aiAdCalls = sent.slice(beforeAiAd)
  check('词库没命中的广告由模型判断后撤回', aiAdCalls.some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-AIAD1'))
    && aiAdCalls.some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && String(item.body?.content ?? '').includes('广告')),
    JSON.stringify(aiAdCalls.map((item) => ({ m: item.method, c: item.body?.content }))))
  await call('/qq-free/config', 'POST', { contentFilterAi: false })
  const beforeAiOff = sent.length
  emitBy('EV-AIAD2', '香港轻量 4H4G 20M 25一月 支持USDT提现 通道稳定 秒到结算', 'AICONTENT2')
  await sleep(500)
  check('关闭模型辅助判断后不再靠 AI 撤回', !sent.slice(beforeAiOff).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-AIAD2')))
  await call('/qq-free/config', 'POST', { contentFilterAi: true })

  const beforeContentOff = sent.length
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['chat'] })
  emitBy('EV-AD2', '代刷 日赚三百', 'CONTENTUSER5')
  await sleep(200)
  check('关闭「自动撤回违规内容」立即生效', !sent.slice(beforeContentOff).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-AD2')))
  await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })

  result = await call('/qq-free/blocklist', 'POST', { action: 'add', groupOpenid: GROUP, memberOpenid: 'BLOCKED1', name: '被屏蔽的人' })
  check('添加屏蔽成员', result.status === 200 && result.body.state.blockedMembers.some((entry) => entry.memberOpenid === 'BLOCKED1'))
  const beforeBlocked = sent.length
  ws.emit({
    op: 0, s: 15, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-BLOCK1', content: '<@BOT> 你好', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'BLOCKED1', member_nickname: '被屏蔽的人', member_role: 'member' } },
  })
  await sleep(150)
  check('屏蔽成员的消息被忽略', sent.length === beforeBlocked)
  result = await call('/qq-free/blocklist', 'POST', { action: 'remove', groupOpenid: GROUP, memberOpenid: 'BLOCKED1' })
  check('取消屏蔽成员', result.status === 200 && !result.body.state.blockedMembers.some((entry) => entry.memberOpenid === 'BLOCKED1'))

  result = await call('/qq-free/blocklist', 'POST', { action: 'add-mention', groupOpenid: GROUP, memberOpenid: 'MENTIONBLOCK1', name: '被 @ 的人' })
  check('添加 @ 屏蔽', result.status === 200 && result.body.state.blockedMentions.some((entry) => entry.memberOpenid === 'MENTIONBLOCK1'))
  const beforeMentionBlocked = sent.length
  ws.emit({
    op: 0, s: 16, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-MBLOCK1', content: '<@MENTIONBLOCK1> <@BOT> 在吗', group_openid: GROUP, mentions: [{ member_openid: 'MENTIONBLOCK1' }, { bot: true, is_you: true }], author: { member_openid: 'NORMALUSER1', member_nickname: '普通人', member_role: 'member' } },
  })
  await sleep(150)
  check('@ 被屏蔽成员的消息被忽略', sent.length === beforeMentionBlocked)
  result = await call('/qq-free/blocklist', 'POST', { action: 'remove-mention', groupOpenid: GROUP, memberOpenid: 'MENTIONBLOCK1' })
  check('取消 @ 屏蔽', result.status === 200 && !result.body.state.blockedMentions.some((entry) => entry.memberOpenid === 'MENTIONBLOCK1'))

  const beforeInfo = sent.length
  ws.emit({
    op: 0, s: 17, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-INFO', content: '<@TARGET123456> 获取信息', group_openid: GROUP, mentions: [{ bot: true, is_you: true }, { member_openid: 'TARGET123456', username: '目标' }], author: { member_openid: 'NORMALUSER1', member_role: 'admin' } },
  })
  await sleep(150)
  const infoCallRange = sent.slice(beforeInfo)
  const infoReply = infoCallRange.find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-INFO')
  const infoMarkdown = String(infoReply?.body?.markdown?.content ?? infoReply?.body?.content ?? '')
  check('@某人 获取信息显示 openid、QQ号、QQ等级、本群等级和入群时间', Boolean(infoReply)
    && infoMarkdown.includes('openid：TARGET123456')
    && infoMarkdown.includes('QQ号：')
    && infoMarkdown.includes('QQ等级：')
    && infoMarkdown.includes('本群等级：')
    && infoMarkdown.includes('入群时间：')
    && !/入群时间：\d{4}年-\d{2}月-\d{2}日-/.test(infoMarkdown), JSON.stringify(infoReply?.body))
  // 带图回复必须图文同一条：头像和文字合并在同一条 Markdown 里
  check('获取信息和头像在同一条消息里', infoReply?.body?.msg_type === 2
    && String(infoReply?.body?.markdown?.content ?? '').includes('![头像 #100px #100px](https://example.com/avatar.png)')
    && String(infoReply?.body?.markdown?.content ?? '').includes('openid：TARGET123456'), JSON.stringify(infoReply?.body).slice(0, 200))

  const beforeInfoDenied = sent.length
  ws.emit({
    op: 0, s: 18, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-INFO-DENIED', content: '<@TARGET123456> 获取信息', group_openid: GROUP, mentions: [{ bot: true, is_you: true }, { member_openid: 'TARGET123456', username: '目标' }], author: { member_openid: 'NORMALUSER2', member_role: 'member' } },
  })
  await sleep(150)
  const deniedInfoReply = sent.slice(beforeInfoDenied).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-INFO-DENIED')
  check('普通成员不能获取成员信息', Boolean(deniedInfoReply) && deniedInfoReply.body.content.includes('只有群主、管理员或主人'))

  result = await call('/qq-free/announcements', 'POST', {
    action: 'save', name: '测试公告', groupOpenids: [GROUP], date: '', time: '09:00', text: '重要通知', enabled: true,
  })
  check('保存定时群公告', result.status === 200 && Array.isArray(result.body.state.announcements) && result.body.state.announcements.length === 1)
  const annId = result.body.state.announcements[0].id
  // 群管理改成常开能力后，定时公告不再需要任何功能开关（只有「全部屏蔽」才不发）
  const beforeAnnOpen = sent.length
  const openAnn = await call('/qq-free/announcements', 'POST', { action: 'run', id: annId })
  await sleep(120)
  check('未开启任何功能时定时公告也照发（群管理常开）', sent.slice(beforeAnnOpen).length > 0 && openAnn.status === 200, JSON.stringify(openAnn.body?.results))
  const beforeAnn = sent.length
  result = await call('/qq-free/announcements', 'POST', { action: 'run', id: annId })
  const annMessage = sent.slice(beforeAnn).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  check('定时公告 @所有人 发送', result.status === 200 && annMessage?.body?.msg_type === 2 && annMessage?.body?.markdown?.content.includes('<qqbot-at-everyone />'), JSON.stringify(annMessage?.body))
  result = await call('/qq-free/announcements', 'POST', { action: 'remove', id: annId })
  check('删除定时公告', result.status === 200 && result.body.state.announcements.length === 0)

  result = await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, all: true, features: [] })
  check('保存群全部屏蔽', result.status === 200 && result.body.state.groupBlocks.some((entry) => entry.groupOpenid === GROUP && entry.all === true))
  const beforeBlockAll = sent.length
  ws.emit({ op: 0, s: 18, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-BLOCKALL', content: '<@BOT> 你好', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'NORMALUSER1', member_role: 'member' } } })
  await sleep(150)
  const blockAllReply = sent.slice(beforeBlockAll).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-BLOCKALL')
  const blockAllText = String(blockAllReply?.body?.markdown?.content ?? blockAllReply?.body?.content ?? '')
  check('群全部屏蔽后被 @ 会提示加主人', blockAllText.includes('没有开启该功能')
    && blockAllText.includes('3645411938')
    && blockAllText.includes('1174293395'), blockAllText)
  // 获取信息是常开功能：全部屏蔽也不影响
  const beforeBlockedInfo = sent.length
  ws.emit({
    op: 0, s: 66, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-INFO-BLOCKED', content: '<@TARGET123456> 获取信息', group_openid: GROUP, mentions: [{ bot: true, is_you: true }, { member_openid: 'TARGET123456', username: '目标' }], author: { member_openid: 'NORMALUSER1', member_role: 'admin' } },
  })
  await sleep(150)
  const blockedInfoReply = sent.slice(beforeBlockedInfo).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-INFO-BLOCKED')
  const blockedInfoText = String(blockedInfoReply?.body?.markdown?.content ?? blockedInfoReply?.body?.content ?? '')
  check('全部屏蔽后「获取信息」仍然可用', Boolean(blockedInfoReply) && blockedInfoText.includes('等级：') && blockedInfoText.includes('入群时间'))
  // 「群信息」也是默认开启（每个群可用），只有管理员/群主/代管能看
  const beforeBlockedGroupInfo = sent.length
  ws.emit({
    op: 0, s: 67, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-GROUPINFO-BLOCKED', content: '<@BOT> 群信息', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ADMIN1', member_role: 'admin' } },
  })
  await sleep(150)
  const blockedGroupInfoReply = sent.slice(beforeBlockedGroupInfo).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-GROUPINFO-BLOCKED')
  const blockedGroupInfoText = String(blockedGroupInfoReply?.body?.markdown?.content ?? blockedGroupInfoReply?.body?.content ?? '')
  check('全部屏蔽后「群信息」仍然可用', Boolean(blockedGroupInfoReply) && blockedGroupInfoText.includes('群聊信息'), blockedGroupInfoText)
  const blockedFeatureState = (await call('/qq-free/state')).body.groupFeatureStates.find((item) => item.groupOpenid === GROUP)
  check('获取信息不在可开关功能列表里', Boolean(blockedFeatureState)
    && Array.isArray(blockedFeatureState.enabled)
    && !blockedFeatureState.enabled.includes('info'))
  result = await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })
  check('取消群屏蔽', result.status === 200 && !result.body.state.groupBlocks.some((entry) => entry.groupOpenid === GROUP))

  // 新的「每群开启功能」入口：enabled = 要开启的功能
  result = await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['chat', 'fortune'] })
  const enabledFeatureState = result.body.state.groupFeatureStates.find((item) => item.groupOpenid === GROUP)
  check('按「开启」保存群功能', result.status === 200
    && enabledFeatureState.enabled.length === 2
    && enabledFeatureState.enabled.includes('chat')
    && enabledFeatureState.enabled.includes('fortune')
    && !enabledFeatureState.enabled.includes('auto'))
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, all: false, features: [] })

  result = await call('/qq-free/feature-blocks', 'POST', { action: 'add', groupOpenid: GROUP, feature: 'chat' })
  check('添加按功能屏蔽', result.status === 200 && result.body.state.featureBlocks.some((entry) => entry.groupOpenid === GROUP && entry.feature === 'chat'))
  const beforeFeatureBlock = sent.length
  ws.emit({ op: 0, s: 20, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-FEATURE-BLOCK', content: '<@BOT> 你好', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'NORMALUSER1', member_role: 'member' } } })
  await sleep(150)
  check('指定群屏蔽 AI 聊天后不回复', sent.length === beforeFeatureBlock)
  await call('/qq-free/feature-blocks', 'POST', { action: 'remove', groupOpenid: GROUP, feature: 'chat' })

  ws.emit({ op: 0, s: 21, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-MEMBER-LEAVE', content: '要走了', group_openid: GROUP, mentions: [], author: { member_openid: 'LEAVER001', member_nickname: '离开的人', member_role: 'member' } } })
  await sleep(100)
  ws.emit({ op: 0, s: 22, t: 'GROUP_MEMBER_REMOVE', d: { group_openid: GROUP, member_openid: 'LEAVER001' } })
  await sleep(100)
  check('成员退群后从成员列表移除', !(await call('/qq-free/state')).body.members.some((entry) => entry.openid === 'LEAVER001'))

  result = await call('/qq-free/config', 'POST', { joinVerifyEnabled: true, joinVerifyGroups: [GROUP] })
  check('开启入群验证', result.status === 200 && result.body.state.joinVerify.enabled === true)
  const readVerifyCode = (memberOpenid) => JSON.parse(readFileSync(join(dataRoot, '.qq-free', 'state.json'), 'utf8'))
    .joinVerifications.find((entry) => entry.memberOpenid === memberOpenid)?.code ?? ''

  // 全体禁言：检查群级禁言规则（官方文档：mode=always 才是始终禁言；schedule 按规则命中）
  groupMuted = true
  const beforeMuted = sent.length
  ws.emit({ op: 0, s: 29, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'DEFER001', username: '禁言新人', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(150)
  const mutedNotice = sent.slice(beforeMuted).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && JSON.stringify(item.body).includes('检测到禁言'))
  check('全体禁言时提示禁言结束首次发言验证', Boolean(mutedNotice) && !sent.slice(beforeMuted).some((item) => item.target.includes('/files')))
  groupMuted = false
  await sleep(200)
  check('禁言结束未发言时不发验证码', !sent.slice(beforeMuted).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && JSON.stringify(item.body).includes('5 分钟')))
  ws.emit({ op: 0, s: 30, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-DEFER', content: '在吗', group_openid: GROUP, mentions: [], author: { member_openid: 'DEFER001', member_nickname: '禁言新人', member_role: 'member' } } })
  await sleep(200)
  const deferredRecall = sent.slice(beforeMuted).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-DEFER'))
  const deferredChallenge = sent.slice(beforeMuted).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && JSON.stringify(item.body).includes('5 分钟') && JSON.stringify(item.body).includes('DEFER001'))
  check('禁言结束后第一条消息立即撤回并 @ 对方验证', Boolean(deferredRecall) && Boolean(deferredChallenge))
  await call('/qq-free/join-verify/cancel', 'POST', {})
  groupMuted = false

  // 定时禁言（官方真实返回：mode=schedule + recurring_rules，命中时段才算禁言）
  muteRuleOverride = {
    mode: 'schedule',
    schedule_rules: [],
    recurring_rules: [{
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      start_time: new Date(Date.now() - 5 * 60_000).toTimeString().slice(0, 5),
      end_time: new Date(Date.now() + 5 * 60_000).toTimeString().slice(0, 5),
      enabled: true,
    }],
  }
  const beforeScheduled = sent.length
  ws.emit({ op: 0, s: 291, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'DEFER002', username: '定时禁言新人', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(150)
  const scheduledNotice = sent.slice(beforeScheduled).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && JSON.stringify(item.body).includes('检测到禁言'))
  check('定时禁言命中时段也延后验证', Boolean(scheduledNotice), JSON.stringify(scheduledNotice?.body))
  // 时段外：不应该延后，应该正常发验证码
  muteRuleOverride = {
    mode: 'schedule',
    schedule_rules: [],
    recurring_rules: [{
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      start_time: new Date(Date.now() + 30 * 60_000).toTimeString().slice(0, 5),
      end_time: new Date(Date.now() + 60 * 60_000).toTimeString().slice(0, 5),
      enabled: true,
    }],
  }
  const beforeUnmutedSchedule = sent.length
  ws.emit({ op: 0, s: 292, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'DEFER003', username: '时段外新人', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(200)
  const unmutedScheduleCode = readVerifyCode('DEFER003')
  check('定时禁言时段外正常发验证码（2 分钟）', unmutedScheduleCode.length === 6, unmutedScheduleCode)
  // 定时规则全禁用：mode=schedule 但没有生效规则 → 不算禁言
  muteRuleOverride = {
    mode: 'schedule',
    schedule_rules: [],
    recurring_rules: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], start_time: '00:00', end_time: '23:59', enabled: false }],
  }
  const beforeDisabledRule = sent.length
  ws.emit({ op: 0, s: 293, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'DEFER004', username: '规则禁用新人', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(200)
  check('mode=schedule 但规则禁用不算禁言', readVerifyCode('DEFER004').length === 6, readVerifyCode('DEFER004'))
  muteRuleOverride = null
  await call('/qq-free/join-verify/cancel', 'POST', {})

  const beforeVerify = sent.length
  ws.emit({ op: 0, s: 30, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFY01', username: '新人一', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(200)
  const verifyMessage = sent.slice(beforeVerify).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.markdown?.content?.includes('验证码'))
  const verifyCode = readVerifyCode('VERIFY01')
  const verifyImage = sent.slice(beforeVerify).some((item) => item.target.includes('/files') && item.body?.file_type === 1)
  check('新成员收到 @ 和验证码图片', Boolean(verifyMessage) && verifyCode.length === 6 && verifyImage && verifyMessage.body.markdown.content.includes('qqbot-at-user id="VERIFY01"') && verifyMessage.body.markdown.content.includes('图片'))
  ws.emit({ op: 0, s: 31, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-VERIFY-OK', content: `<@BOT> ${verifyCode}`, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'VERIFY01', member_role: 'member' } } })
  await sleep(150)
  const successReply = sent.slice(beforeVerify).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-VERIFY-OK')
  check('验证成功回复', successReply?.body?.content === '验证成功')
  check('验证码正确不踢人', !sent.slice(beforeVerify).some((item) => item.target.includes('/batch_remove_members') && JSON.stringify(item.body).includes('VERIFY01')))

  // 验证失败处理设为禁言时，欢迎语最后一句改为「会被禁言」
  await call('/qq-free/config', 'POST', { joinVerifyFailAction: 'mute', joinVerifyMuteMinutes: 5 })
  const beforeMuteVerify = sent.length
  ws.emit({ op: 0, s: 33, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFY03', username: '新人三', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(250)
  const muteVerifyMessage = sent.slice(beforeMuteVerify).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.markdown?.content?.includes('验证码'))
  check('验证失败设为禁言时提示改为禁言', Boolean(muteVerifyMessage)
    && muteVerifyMessage.body.markdown.content.includes('超时或回复错误会被禁言'), JSON.stringify(muteVerifyMessage?.body))
  await call('/qq-free/join-verify/cancel', 'POST', {})
  await call('/qq-free/config', 'POST', { joinVerifyFailAction: 'kick' })

  const beforeWrong = sent.length
  ws.emit({ op: 0, s: 32, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFY02', username: '新人二', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(200)
  const verifyCode2 = readVerifyCode('VERIFY02')
  const wrongCode = verifyCode2 === '000000' ? '111111' : '000000'
  // 第 1 次：发无关消息 → 撤回 + 记一次失败，不踢
  ws.emit({ op: 0, s: 33, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-VERIFY-CHAT', content: '大家好', group_openid: GROUP, mentions: [], author: { member_openid: 'VERIFY02', member_role: 'member' } } })
  await sleep(200)
  const chatRecall = sent.slice(beforeWrong).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-VERIFY-CHAT'))
  const chatWarnReply = sent.slice(beforeWrong).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-VERIFY-CHAT')
  const noKickYet = !sent.slice(beforeWrong).some((item) => item.target.includes('/batch_remove_members') && JSON.stringify(item.body).includes('VERIFY02'))
  check('未验证成员发无关消息立即撤回并警告', chatRecall && Boolean(chatWarnReply) && chatWarnReply.body.content.includes('验证失败，你还剩一次机会') && noKickYet)
  // 第 2 次：验证码错误 → 撤回后踢出
  ws.emit({ op: 0, s: 34, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-VERIFY-BAD', content: `<@BOT> ${wrongCode}`, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'VERIFY02', member_role: 'member' } } })
  await sleep(200)
  const badRecall = sent.slice(beforeWrong).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-VERIFY-BAD'))
  const wrongReplyIndex = sent.findIndex((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-VERIFY-BAD')
  const wrongKickIndex = sent.findIndex((item) => item.target.includes('/batch_remove_members') && JSON.stringify(item.body).includes('VERIFY02'))
  check('验证失败两次后撤回并踢出', badRecall && wrongReplyIndex >= 0 && wrongKickIndex > wrongReplyIndex && sent[wrongReplyIndex]?.body?.content?.includes('验证失败 2 次'))

  // 验证失败处理可选：禁言自定义时长（默认踢出）
  result = await call('/qq-free/config', 'POST', { joinVerifyFailAction: 'mute', joinVerifyMuteMinutes: 30 })
  check('保存验证失败处理为禁言', result.status === 200
    && result.body.state.joinVerify.failAction === 'mute'
    && result.body.state.joinVerify.muteMinutes === 30)
  const beforeMutePunish = sent.length
  ws.emit({ op: 0, s: 36, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFYMUTE1', username: '禁言测试', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(200)
  const muteCode = readVerifyCode('VERIFYMUTE1')
  const muteWrong = muteCode === '000000' ? '111111' : '000000'
  ws.emit({ op: 0, s: 37, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-MUTE-1', content: '随便说说', group_openid: GROUP, mentions: [], author: { member_openid: 'VERIFYMUTE1', member_role: 'member' } } })
  await sleep(150)
  ws.emit({ op: 0, s: 38, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-MUTE-2', content: `<@BOT> ${muteWrong}`, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'VERIFYMUTE1', member_role: 'member' } } })
  await sleep(250)
  const verifyMuteCall = sent.slice(beforeMutePunish).find((item) => item.method === 'POST'
    && item.target.endsWith(`/v2/groups/${GROUP}/restrict_chat_setting`)
    && JSON.stringify(item.body).includes('VERIFYMUTE1'))
  const muteReply = sent.slice(beforeMutePunish).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`)
    && String(item.body?.content ?? '').includes('禁言 30 分钟'))
  const muteNoKick = !sent.slice(beforeMutePunish).some((item) => item.target.includes('/batch_remove_members') && JSON.stringify(item.body).includes('VERIFYMUTE1'))
  check('验证失败按设置禁言自定义时长', Boolean(verifyMuteCall) && verifyMuteCall.body.members?.[0]?.op === 'add' && Boolean(muteReply) && muteNoKick,
    JSON.stringify({ muteCall: verifyMuteCall?.body, reply: muteReply?.body?.content }))

  // 平台对「已经有禁言记录」的成员会拒 add：必须退一步用 update，否则超时该禁言却没禁上
  muteAddFails = true
  const beforeMuteRetry = sent.length
  ws.emit({ op: 0, s: 39, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFYMUTE2', username: '重复禁言', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(200)
  const retryCode = readVerifyCode('VERIFYMUTE2')
  const retryWrong = retryCode === '000000' ? '111111' : '000000'
  ws.emit({ op: 0, s: 40, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-MUTE2-1', content: '冒个泡', group_openid: GROUP, mentions: [], author: { member_openid: 'VERIFYMUTE2', member_role: 'member' } } })
  await sleep(150)
  ws.emit({ op: 0, s: 41, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-MUTE2-2', content: `<@BOT> ${retryWrong}`, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'VERIFYMUTE2', member_role: 'member' } } })
  await sleep(300)
  const retryMuteCalls = sent.slice(beforeMuteRetry).filter((item) => item.method === 'POST'
    && item.target.endsWith(`/v2/groups/${GROUP}/restrict_chat_setting`)
    && JSON.stringify(item.body).includes('VERIFYMUTE2'))
  const muteRetryLog = ((await call('/qq-free/state')).body.log || [])
    .find((entry) => entry.kind === 'join-verify' && String(entry.text || '').includes('重复禁言'))
  check('禁言 add 失败时自动改用 update 重试（超时也能禁上）',
    retryMuteCalls.length === 2
    && retryMuteCalls[0].body.members?.[0]?.op === 'add'
    && retryMuteCalls[1].body.members?.[0]?.op === 'update'
    && String(muteRetryLog?.text || '').includes('已禁言')
    && muteRetryLog?.ok === true,
    JSON.stringify({ calls: retryMuteCalls.map((item) => item.body), log: muteRetryLog?.text }))
  muteAddFails = false

  // 彻底禁言失败：原因要写进日志和群消息，管理员才知道得手动处理
  muteAllFails = true
  const beforeMuteFailAll = sent.length
  ws.emit({ op: 0, s: 42, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFYMUTE3', username: '禁言失败', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(200)
  const failAllCode = readVerifyCode('VERIFYMUTE3')
  const failAllWrong = failAllCode === '000000' ? '111111' : '000000'
  ws.emit({ op: 0, s: 43, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-MUTE3-1', content: '路过', group_openid: GROUP, mentions: [], author: { member_openid: 'VERIFYMUTE3', member_role: 'member' } } })
  await sleep(150)
  ws.emit({ op: 0, s: 44, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-MUTE3-2', content: `<@BOT> ${failAllWrong}`, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'VERIFYMUTE3', member_role: 'member' } } })
  await sleep(350)
  const failAllLog = ((await call('/qq-free/state')).body.log || [])
    .find((entry) => entry.kind === 'join-verify' && String(entry.text || '').includes('禁言失败 验证失败'))
  const failAllNotice = sent.slice(beforeMuteFailAll).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`)
    && String(item.body?.content ?? '').includes('没有执行成功'))
  check('禁言彻底失败时日志和群消息都写明原因',
    failAllLog?.ok === false
    && String(failAllLog?.text || '').includes('30 分钟失败')
    && String(failAllLog?.error || '').includes('成员状态异常')
    && String(failAllNotice?.body?.content || '').includes('请管理员手动处理'),
    JSON.stringify({ log: failAllLog?.text, error: failAllLog?.error, notice: failAllNotice?.body?.content }))
  muteAllFails = false

  await call('/qq-free/config', 'POST', { joinVerifyFailAction: 'kick' })

  const beforeCancel = sent.length
  ws.emit({ op: 0, s: 34, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFY03', username: '新人三', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(150)
  result = await call('/qq-free/join-verify/cancel', 'POST', {})
  check('取消本次验证不踢人', result.status === 200 && result.body.cancelled >= 1 && !sent.slice(beforeCancel).some((item) => item.target.includes('/batch_remove_members') && JSON.stringify(item.body).includes('VERIFY03')))
  ws.emit({ op: 0, s: 35, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFY04', username: '新人四', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(150)
  check('取消后下一位入群仍验证', sent.slice(beforeCancel).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.markdown?.content?.includes('qqbot-at-user id="VERIFY04"')))
  await call('/qq-free/join-verify/cancel', 'POST', {})
  await call('/qq-free/config', 'POST', { joinVerifyEnabled: false, joinVerifyGroups: [] })

  // ── 入群验证：按钮方式（图片 + 文字 + 6 个随机数字按钮，点按钮通过，不用发消息） ──
  const readVerifyEntry = (memberOpenid) => JSON.parse(readFileSync(join(dataRoot, '.qq-free', 'state.json'), 'utf8'))
    .joinVerifications.find((entry) => entry.memberOpenid === memberOpenid)
  await call('/qq-free/config', 'POST', {
    joinVerifyEnabled: true, joinVerifyGroups: [GROUP], joinVerifyMethod: 'button', joinVerifyMuteOnJoin: 'none',
  })
  const beforeBtn = sent.length
  ws.emit({ op: 0, s: 40, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFYBTN1', username: '按钮新人', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(300)
  const btnEntry = readVerifyEntry('VERIFYBTN1')
  const btnMessage = sent.slice(beforeBtn).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.keyboard?.content?.rows?.length > 0)
  const btnButtons = (btnMessage?.body?.keyboard?.content?.rows || []).flatMap((row) => row.buttons || [])
  const btnCodes = btnButtons.map((button) => button.render_data?.label)
  const btnOptions = Array.isArray(btnEntry?.options) ? btnEntry.options : []
  check('按钮验证消息：图片+文字+6个数字按钮合成一条', Boolean(btnMessage)
    && String(btnMessage.body.markdown?.content ?? '').includes('qqbot-media://image/')
    && btnMessage.body.markdown.content.includes('qqbot-at-user id="VERIFYBTN1"')
    && btnMessage.body.markdown.content.includes('点一下会自动发送验证码')
    && btnButtons.length === 6
    && (btnMessage.body.keyboard.content.rows || []).every((row) => (row.buttons || []).length <= 5))
  check('按钮数字互不重复、随机位置、恰好一个是正确验证码', btnCodes.length === 6 && new Set(btnCodes).size === 6
    && btnCodes.every((code) => /^\d{6}$/.test(code))
    && btnOptions.filter((option) => option.correct === true).length === 1
    && btnOptions.find((option) => option.correct === true)?.code === btnEntry?.code
    && btnCodes.includes(btnEntry?.code)
    && btnButtons.every((button) => button.action?.type === 2 && button.action?.enter === true
      && button.action?.permission?.type === 2 && /^\d{6}$/.test(String(button.action?.data ?? ''))),
  JSON.stringify({ btnCodes, options: btnOptions.map((option) => option.correct) }))
  check('按钮验证消息上传了平台素材图', sent.slice(beforeBtn).some((item) => item.target.endsWith('/v2/media-images/prepare')))
  // 指令按钮：点击后客户端自动发送 @机器人 + 数字，走原来的回复数字验证（不走互动回调）
  const correctOption = btnOptions.find((option) => option.correct === true)
  const beforeBtnPass = sent.length
  ws.emit({ op: 0, s: 42, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-VERIFY-BTN-OK', content: `<qqbot-at-user id="BOT"/> ${correctOption?.code ?? ''}`, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'VERIFYBTN1', member_role: 'member' } } })
  await sleep(250)
  const btnPassReply = sent.slice(beforeBtnPass).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-VERIFY-BTN-OK')
  check('点对按钮（自动发送数字）：验证通过', Boolean(btnPassReply) && String(btnPassReply.body.content).includes('验证成功'))
  check('点对按钮后验证记录清除', !(await call('/qq-free/state')).body.joinVerifications.some((item) => item.memberOpenid === 'VERIFYBTN1'))

  // 按钮方式 + 入群禁言 30 天：指令按钮需要成员发消息，所以不执行入群直接禁言
  await call('/qq-free/config', 'POST', { joinVerifyMuteOnJoin: 'mute30d' })
  const beforeMuteJoin = sent.length
  ws.emit({ op: 0, s: 43, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFYBTN2', username: '禁言按钮新人', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(300)
  const muteBtnEntry = readVerifyEntry('VERIFYBTN2')
  const muteCorrect = (muteBtnEntry?.options || []).find((option) => option.correct === true)
  check('按钮方式下不执行入群直接禁言（指令按钮需要成员发消息）', !sent.slice(beforeMuteJoin).some((item) => item.method === 'POST'
    && item.target.includes('/restrict_chat_setting') && item.body?.members?.[0]?.op === 'add'
    && item.body.members[0].member_openid === 'VERIFYBTN2'))
  const beforeBtnPass2 = sent.length
  ws.emit({ op: 0, s: 44, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-VERIFY-BTN-OK2', content: `<qqbot-at-user id="BOT"/> ${muteCorrect?.code ?? ''}`, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'VERIFYBTN2', member_role: 'member' } } })
  await sleep(250)
  const btnPassReply2 = sent.slice(beforeBtnPass2).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-VERIFY-BTN-OK2')
  check('按钮方式下列表仍能通过（不需要解禁）', Boolean(btnPassReply2) && String(btnPassReply2.body.content).includes('验证成功')
    && !sent.slice(beforeMuteJoin).some((item) => item.method === 'POST' && item.target.includes('/restrict_chat_setting') && item.body?.members?.[0]?.op === 'del'))

  // 发送数字方式下不执行「入群直接禁言」（否则成员被禁言后没法发言验证）
  await call('/qq-free/config', 'POST', { joinVerifyMethod: 'code', joinVerifyMuteOnJoin: 'mute30d' })
  const beforeCodeNoMute = sent.length
  ws.emit({ op: 0, s: 45, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFYCODE1', username: '数字新人', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(200)
  check('发送数字方式下不执行入群直接禁言', !sent.slice(beforeCodeNoMute).some((item) => item.method === 'POST'
    && item.target.includes('/restrict_chat_setting') && item.body?.members?.[0]?.op === 'add'
    && item.body.members[0].member_openid === 'VERIFYCODE1'))
  await call('/qq-free/join-verify/cancel', 'POST', {})
  await call('/qq-free/config', 'POST', { joinVerifyEnabled: false, joinVerifyGroups: [], joinVerifyMethod: 'code', joinVerifyMuteOnJoin: 'none' })

  result = await call('/qq-free/config', 'POST', { fortuneEnabled: true, fortuneGroups: [GROUP], fortuneImageEnabled: false })
  check('开启今日运势', result.status === 200 && result.body.state.fortune.enabled === true)
  const beforeFortune = sent.length
  ws.emit({ op: 0, s: 36, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-FORTUNE', content: '今日运势', group_openid: GROUP, mentions: [], author: { member_openid: 'FORTUNE1', member_nickname: '运势员', member_role: 'member' } } })
  await sleep(150)
  const fortuneReply = sent.slice(beforeFortune).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-FORTUNE')
  check('无需 @ 即可抽今日运势', Boolean(fortuneReply) && JSON.stringify(fortuneReply.body).includes('今日运势'))
  ws.emit({ op: 0, s: 37, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-FORTUNE2', content: '今日运势', group_openid: GROUP, mentions: [], author: { member_openid: 'FORTUNE1', member_nickname: '运势员', member_role: 'member' } } })
  await sleep(150)
  const againFortuneReply = sent.slice(beforeFortune).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-FORTUNE2')
  check('同一天第二次返回上次运势', Boolean(againFortuneReply) && JSON.stringify(againFortuneReply.body).includes('已经抽过') && JSON.stringify(againFortuneReply.body).includes('上次运势'))
  check('今日运势保存在本地', (await call('/qq-free/state')).body.fortunes.some((entry) => entry.memberOpenid === 'FORTUNE1' && entry.date.length === 10))
  await call('/qq-free/config', 'POST', { fortuneEnabled: false, fortuneGroups: [] })

  // 签到：发「签到」或「@机器人 签到」都算，每天一次，随机 +1~5 积分
  // 精选池：人工挑过的图放这里，签到优先从池里抽（不走网络图源）
  mkdirSync(poolDir, { recursive: true })
  writeFileSync(join(poolDir, 'pool-a.png'), fakePng(1000, 1400))
  writeFileSync(join(poolDir, 'pool-b.png'), fakePng(1100, 1500))
  writeFileSync(join(poolDir, 'pool-scenery.png'), fakePng(1200, 800))
  writeFileSync(join(poolDir, 'index.json'), JSON.stringify([
    { file: 'pool-a.png', character: '池子角色A', work: '池子作品A', width: 1000, height: 1400 },
    { file: 'pool-b.png', character: '池子角色B', work: '池子作品B', width: 1100, height: 1500 },
    { file: 'pool-scenery.png', category: 'scenery', width: 1200, height: 800 },
  ]))
  // 默认联网找新图（不用本地池）：先验证一次联网路径
  delete process.env.QQF_CHECKIN_POOL_ONLY
  const onlinePick = await pickCheckinImage({ category: 'dog', poolDir, used: new Set(), seenHashes: new Set() })
  check('签到配图默认联网找新图（不走本地池）', onlinePick?.source === 'online/dog'
    && /^https:\/\/img\.example\.com\/online\//.test(String(onlinePick?.url ?? ''))
    && onlinePick?.category === 'dog', JSON.stringify({ source: onlinePick?.source, url: onlinePick?.url }))
  // 后面的精选池用例固定用本地池（联网已在上面单独验证）
  process.env.QQF_CHECKIN_POOL_ONLY = '1'
  // 签到配图现在随机轮换类型；这一段先固定成二次元，验证原来的角色图逻辑
  process.env.QQF_CHECKIN_CATEGORY = 'anime'
  const beforeCheckin = sent.length
  ws.emit({
    op: 0, s: 46, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-CHECKIN1', content: '签到', group_openid: GROUP, mentions: [],
      message_scene: { source: 'default', ext: ['msg_idx=REFIDX_EVCHECKIN1==', 'auth_token=t'] },
      author: { member_openid: 'CHECKIN1', member_nickname: '签到员', member_role: 'member' },
    },
  })
  await sleep(200)
  const checkinReply = sent.slice(beforeCheckin).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHECKIN1')
  const messageText = (item) => String(item?.body?.markdown?.content ?? item?.body?.content ?? '')
  const checkinText = messageText(checkinReply)
  const checkinGain = Number((/今日 \+(\d+) 积分/.exec(checkinText) || [])[1])
  check('发「签到」即可签到并随机加 1~5 积分', Boolean(checkinReply)
    && checkinText.includes('签到成功')
    && Number.isInteger(checkinGain) && checkinGain >= 1 && checkinGain <= 5, checkinText)
  check('签到回复带今日祝语', checkinText.includes('今日祝语：'))
  // 图文必须同一条消息：签到配图和文字合并在同一条 Markdown 里
  const checkinMarkdown = String(checkinReply?.body?.markdown?.content ?? '')
  const checkinImageUrl = (/!\[[^\]]*\]\(((?:https?|qqbot-media):\/\/[^)]+)\)/.exec(checkinMarkdown) || [])[1] ?? ''
  check('签到文字和配图在同一条消息里', checkinReply?.body?.msg_type === 2
    && checkinText.includes('签到成功')
    && /!\[签到配图 #\d+px #\d+px\]\(/.test(checkinMarkdown), JSON.stringify({ type: checkinReply?.body?.msg_type, md: checkinMarkdown.slice(0, 160) }))
  // 图优先：QQ 客户端遇到「引用 + Markdown 图」会把 Markdown 整段降级成纯文本，
  // 图就没显示了（实测 2026-12-13：加引用后签到图消失，还多出一条重复文字）。
  check('签到图文消息不带引用（保证图能显示）', checkinReply?.body?.message_reference === undefined,
    JSON.stringify({ msg_id: checkinReply?.body?.msg_id, ref: checkinReply?.body?.message_reference }))
  check('签到配图是平台素材地址', /^qqbot-media:\/\/image\/v1\//.test(checkinImageUrl), checkinImageUrl)
  const checkinSize = /!\[签到配图 #(\d+)px #(\d+)px\]/.exec(checkinMarkdown)
  check('签到配图按原图比例缩放（不是方形 100px）', Boolean(checkinSize)
    && Number(checkinSize[1]) <= 320 && Number(checkinSize[2]) <= 420 && Number(checkinSize[2]) > Number(checkinSize[1]), String(checkinSize?.[0]))
  check('签到只有一条消息（没有额外拆图）', sent.slice(beforeCheckin).filter((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`)).length === 1,
    JSON.stringify(sent.slice(beforeCheckin).map((item) => item.body?.msg_type)))
  check('签到消息带上「出自哪个游戏 / 角色名」', /🎴 出自《[^》]+》· [^\n]+/.test(checkinText), checkinText)
  const stateRecord = (await call('/qq-free/state')).body.checkins.top.find((entry) => entry.memberOpenid === 'CHECKIN1')
  check('签到记录里存了角色与作品', Boolean(stateRecord) && String(stateRecord.character ?? '').length > 0 && String(stateRecord.work ?? '').length > 0,
    JSON.stringify({ character: stateRecord?.character, work: stateRecord?.work }))
  // 精选池是「好看」的唯一来源：池里有图时签到必须从池里抽，不许走网络图源
  check('签到优先从精选池取图（池里有图就不联网找图）', /^池子角色[AB]$/.test(String(stateRecord?.character ?? '')),
    JSON.stringify({ character: stateRecord?.character }))
  const checkinUpload = sent.slice(beforeCheckin).find((item) => item.target.endsWith('/v2/media-images/complete'))
  check('签到配图先传成平台素材（不用公网图转存）', Boolean(checkinUpload)
    && /^[a-f0-9]{32}$/.test(String(checkinUpload.body?.md5 ?? '')), JSON.stringify(checkinUpload?.body))
  const prepareCall = sent.slice(beforeCheckin).find((item) => item.target.endsWith('/v2/media-images/prepare'))
  check('素材申请带文件名/大小/类型/md5/sha1', Boolean(prepareCall)
    && /^checkin-/.test(String(prepareCall.body?.file_name ?? ''))
    && prepareCall.body?.content_type === 'image/png'
    && Number(prepareCall.body?.file_size) > 0
    && /^[a-f0-9]{32}$/.test(String(prepareCall.body?.md5 ?? ''))
    && /^[a-f0-9]{40}$/.test(String(prepareCall.body?.sha1 ?? '')), JSON.stringify(prepareCall?.body))
  check('素材直传用 PUT，Content-Type 与声明一致', sent.some((item) => item.method === 'PUT' && item.target.includes('cos.example.com')), '')
  const checkinState = (await call('/qq-free/state')).body.checkins
  check('签到记录保存在本地', checkinState.total >= 1
    && checkinState.top.some((entry) => entry.memberOpenid === 'CHECKIN1' && entry.points === checkinGain && entry.days === 1), JSON.stringify(checkinState))
  const beforeCheckinAgain = sent.length
  ws.emit({ op: 0, s: 47, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CHECKIN2', content: '签到！', group_openid: GROUP, mentions: [], author: { member_openid: 'CHECKIN1', member_nickname: '签到员', member_role: 'member' } } })
  await sleep(200)
  const checkinAgain = sent.slice(beforeCheckinAgain).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHECKIN2')
  check('同一天重复签到不再加积分', Boolean(checkinAgain) && messageText(checkinAgain).includes('已经签到过')
    && !messageText(checkinAgain).includes('签到成功'), messageText(checkinAgain))
  const checkinStateAgain = (await call('/qq-free/state')).body.checkins
  const againRec = checkinStateAgain.top.find((entry) => entry.memberOpenid === 'CHECKIN1')
  check('当天重复签到用同一张图（不换新的）', String(againRec?.imageUrl ?? '') === checkinImageUrl,
    `${checkinImageUrl} vs ${againRec?.imageUrl}`)
  check('重复签到不再重新上传素材', !sent.slice(beforeCheckinAgain).some((item) => item.target.endsWith('/v2/media-images/prepare')),
    JSON.stringify(sent.slice(beforeCheckinAgain).map((item) => item.target)))
  const beforeCheckinMention = sent.length
  ws.emit({ op: 0, s: 48, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CHECKIN3', content: '<@!BOT> 签到', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'CHECKIN2', member_nickname: '另一个', member_role: 'member' } } })
  await sleep(200)
  const checkinMention = sent.slice(beforeCheckinMention).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHECKIN3')
  check('「@机器人 签到」也能签到', Boolean(checkinMention) && messageText(checkinMention).includes('签到成功'), messageText(checkinMention))
  const mentionState = (await call('/qq-free/state')).body.checkins
  const mentionRec = mentionState.top.find((entry) => entry.memberOpenid === 'CHECKIN2')
  check('换个人签到换一张不一样的图', String(mentionRec?.imageUrl ?? '').length > 0 && String(mentionRec?.imageUrl) !== checkinImageUrl,
    `${checkinImageUrl} vs ${mentionRec?.imageUrl}`)
  // 图片类型轮换：风景分类（横图）也能发，并标注「今日风景」
  process.env.QQF_CHECKIN_CATEGORY = 'scenery'
  const beforeSceneryCheckin = sent.length
  ws.emit({ op: 0, s: 901, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CHECKIN-SCENERY', content: '签到', group_openid: GROUP, mentions: [], author: { member_openid: 'CHECKIN6', member_nickname: '风景员', member_role: 'member' } } })
  await sleep(200)
  const sceneryCheckin = sent.slice(beforeSceneryCheckin).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHECKIN-SCENERY')
  const sceneryMarkdown = String(sceneryCheckin?.body?.markdown?.content ?? '')
  const scenerySize = /!\[签到配图 #(\d+)px #(\d+)px\]/.exec(sceneryMarkdown)
  check('签到配图支持多种类型：风景横图能发并标注「今日风景」',
    Boolean(sceneryCheckin) && messageText(sceneryCheckin).includes('🌿 今日风景')
    && /!\[签到配图 #\d+px #\d+px\]\(/.test(sceneryMarkdown)
    && Boolean(scenerySize) && Number(scenerySize[1]) > Number(scenerySize[2]),
    JSON.stringify({ text: messageText(sceneryCheckin).slice(0, 120), md: sceneryMarkdown.slice(0, 120) }))
  process.env.QQF_CHECKIN_CATEGORY = 'anime'
  // 指令前面带 / 也能识别
  const beforeSlashCheckin = sent.length
  ws.emit({ op: 0, s: 49, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CHECKIN-SLASH', content: '<@BOT> /签到', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'CHECKIN3', member_nickname: '斜杠', member_role: 'member' } } })
  await sleep(200)
  const slashCheckin = sent.slice(beforeSlashCheckin).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHECKIN-SLASH')
  check('「@机器人 /签到」也能签到', Boolean(slashCheckin) && messageText(slashCheckin).includes('签到成功'), messageText(slashCheckin))
  // 官方 @ 格式 <qqbot-at-user id="..."/> + 紧跟斜杠指令（无空格）
  const beforeOfficialAt = sent.length
  ws.emit({ op: 0, s: 53, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-OFFICIAL-AT', content: `<qqbot-at-user id="BOT"/>/签到`, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'CHECKIN4', member_nickname: '官方艾特', member_role: 'member' } } })
  await sleep(200)
  const officialAtCheckin = sent.slice(beforeOfficialAt).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-OFFICIAL-AT')
  check('官方 <qqbot-at-user/> 紧跟 /签到 能识别', Boolean(officialAtCheckin) && messageText(officialAtCheckin).includes('签到成功'), messageText(officialAtCheckin))
  // 群管理命令同样支持官方 @ 格式 + 斜杠
  const beforeOfficialCmd = sent.length
  ws.emit({ op: 0, s: 54, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-OFFICIAL-CMD', content: `<qqbot-at-user id="BOT"/> 群信息`, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ADMIN1', member_role: 'admin' } } })
  await sleep(200)
  const officialCmd = sent.slice(beforeOfficialCmd).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-OFFICIAL-CMD')
  check('官方 @ 格式下「群信息」能识别', Boolean(officialCmd) && String(officialCmd.body?.content ?? '').includes('群聊信息'), String(officialCmd?.body?.content ?? ''))
  const beforeAnnounceCmd = sent.length
  ws.emit({ op: 0, s: 55, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-OFFICIAL-ANNOUNCE', content: `<qqbot-at-user id="BOT"/> /群公告`, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ADMIN1', member_role: 'admin' } } })
  await sleep(200)
  const announceCmd = sent.slice(beforeAnnounceCmd).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-OFFICIAL-ANNOUNCE')
  check('官方 @ 格式下「群公告」能识别并查询群公告列表', Boolean(announceCmd) && String(announceCmd.body?.content ?? '').includes('群公告')
    && sent.slice(beforeAnnounceCmd).some((item) => item.method === 'GET' && item.target.includes('/announces')), String(announceCmd?.body?.content ?? ''))
  // 没开启签到 / 今日运势的群：发这两个指令不要有任何反应
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['chat'] })
  const beforeSilent = sent.length
  ws.emit({ op: 0, s: 50, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-SILENT-CHECKIN', content: '签到', group_openid: GROUP, mentions: [], author: { member_openid: 'SILENT1', member_nickname: '安静', member_role: 'member' } } })
  ws.emit({ op: 0, s: 51, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-SILENT-FORTUNE', content: '今日运势', group_openid: GROUP, mentions: [], author: { member_openid: 'SILENT1', member_nickname: '安静', member_role: 'member' } } })
  ws.emit({ op: 0, s: 52, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-SILENT-SLASH', content: '<@BOT> /签到', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'SILENT1', member_nickname: '安静', member_role: 'member' } } })
  await sleep(300)
  const silentReplies = sent.slice(beforeSilent).filter((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  check('未开启签到/运势的群发这些指令完全没反应', silentReplies.length === 0,
    JSON.stringify(silentReplies.map((item) => item.body?.content)).slice(0, 300))
  // 赞助：整群功能全关也照常回「谢谢赞助」+ 收款图，和文字同在一条 Markdown
  const beforeSponsor = sent.length
  ws.emit({
    op: 0, s: 55, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-SPONSOR', content: '<@BOT> 赞助', group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      message_scene: { source: 'default', ext: ['msg_idx=REFIDX_EVSPONSOR==', 'auth_token=t'] },
      author: { member_openid: 'SPONSOR1', member_nickname: '赞助人', member_role: 'member' },
    },
  })
  await sleep(400)
  const sponsorReply = sent.slice(beforeSponsor).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-SPONSOR')
  const sponsorMarkdown = String(sponsorReply?.body?.markdown?.content ?? '')
  check('群里 @机器人 说「赞助」会回谢并带收款图（图文同一条）', Boolean(sponsorReply) && sponsorReply?.body?.msg_type === 2
    && sponsorMarkdown.includes('谢谢赞助')
    && /!\[赞助码 #\d+px #\d+px\]\(qqbot-media:\/\/image\/v1\//.test(sponsorMarkdown),
    JSON.stringify({ type: sponsorReply?.body?.msg_type, md: sponsorMarkdown.slice(0, 160) }))
  check('赞助图文消息不带引用（保证收款图能显示）', sponsorReply?.body?.message_reference === undefined,
    JSON.stringify({ msg_id: sponsorReply?.body?.msg_id, ref: sponsorReply?.body?.message_reference }))
  const beforeSponsorPlain = sent.length
  ws.emit({ op: 0, s: 56, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-SPONSOR-PLAIN', content: '赞助', group_openid: GROUP, mentions: [], author: { member_openid: 'SPONSOR1', member_nickname: '赞助人', member_role: 'member' } } })
  await sleep(300)
  check('群里没 @ 机器人时「赞助」不抢话', !sent.slice(beforeSponsorPlain).some((item) => item.body?.msg_id === 'EV-SPONSOR-PLAIN'))
  await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })
  // 私聊也说「赞助」，且私聊闲聊关掉也要回
  await call('/qq-free/config', 'POST', { privateChatEnabled: false })
  const beforePrivateSponsor = sent.length
  ws.emit({ op: 0, s: 57, t: 'C2C_MESSAGE_CREATE', d: { id: 'EV-SPONSOR-C2C', content: '赞助', author: { user_openid: 'PRIVATEUSER1' } } })
  await sleep(400)
  const privateSponsor = sent.slice(beforePrivateSponsor).find((item) => item.target.endsWith('/v2/users/PRIVATEUSER1/messages') && item.body?.msg_id === 'EV-SPONSOR-C2C')
  check('私聊说「赞助」也回谢并带图（图文同一条）', Boolean(privateSponsor)
    && privateSponsor?.body?.msg_type === 2
    && String(privateSponsor.body?.markdown?.content ?? '').includes('谢谢赞助'),
    JSON.stringify({ type: privateSponsor?.body?.msg_type, md: String(privateSponsor?.body?.markdown?.content ?? '').slice(0, 120) }))
  await call('/qq-free/config', 'POST', { privateChatEnabled: true })

  // 回归：群开关是唯一真相——开启功能后立刻生效，不改全局设置也不会被误判成关闭
  for (const [feature, flagKey, listKey] of [
    ['welcome', 'welcomeEnabled', 'welcomeGroups'],
    ['fortune', 'fortuneEnabled', 'fortuneGroups'],
    ['joinVerify', 'joinVerifyEnabled', 'joinVerifyGroups'],
    ['moderation', 'moderationEnabled', 'moderationGroups'],
  ]) {
    await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: [] })
    await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: [feature] })
    const st = (await call('/qq-free/state')).body
    const stateRow = st.groupFeatureStates.find((item) => item.groupOpenid === GROUP)
    check(`开启「${feature}」后功能开关立刻生效`, Array.isArray(stateRow?.enabled) && stateRow.enabled.includes(feature),
      JSON.stringify(stateRow))
    check(`开启「${feature}」后全局总开关自动点亮`, st[feature === 'moderation' ? 'moderation' : feature]?.enabled === true
      || st[feature]?.enabled === true, JSON.stringify({ feature, cfg: st[feature] }))
  }
  await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })

  // 双向同步：群功能开关 ↔ 群管理全局设置（以前只写反了字段，两边看起来永远对不上）
  // A. 群功能里开「违禁词」→ 群管理「违禁词生效群」立刻出现这个群
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['chat', 'moderation'] })
  let syncState = (await call('/qq-free/state')).body
  check('群功能开启违禁词后，群管理生效群立刻同步', (syncState.moderation?.groups ?? []).includes(GROUP),
    JSON.stringify(syncState.moderation))
  // B. 群功能里关「违禁词」→ 群管理生效群同步移除
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['chat'] })
  syncState = (await call('/qq-free/state')).body
  check('群功能关闭违禁词后，群管理生效群同步移除', !(syncState.moderation?.groups ?? []).includes(GROUP),
    JSON.stringify(syncState.moderation))
  // C. 群管理里开「入群欢迎」→ 群功能开关立刻跟着打开
  await call('/qq-free/config', 'POST', { welcomeEnabled: true, welcomeGroups: [GROUP], welcomeText: '欢迎' })
  syncState = (await call('/qq-free/state')).body
  let syncRow = syncState.groupFeatureStates.find((item) => item.groupOpenid === GROUP)
  check('群管理开启入群欢迎后，群功能开关立刻同步', (syncRow?.enabled ?? []).includes('welcome'), JSON.stringify(syncRow))
  // D. 群管理里关掉入群欢迎 → 群功能开关也跟着关
  await call('/qq-free/config', 'POST', { welcomeEnabled: false })
  syncState = (await call('/qq-free/state')).body
  syncRow = syncState.groupFeatureStates.find((item) => item.groupOpenid === GROUP)
  check('群管理关闭入群欢迎后，群功能开关立刻同步', !(syncRow?.enabled ?? []).includes('welcome'), JSON.stringify(syncRow))
  // E. 保存无关配置不会冲掉用户手动配好的群开关
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['chat', 'moderation'] })
  await call('/qq-free/config', 'POST', { joinBannerText: '请加主人3645411938开启功能' })
  syncState = (await call('/qq-free/state')).body
  syncRow = syncState.groupFeatureStates.find((item) => item.groupOpenid === GROUP)
  check('保存无关配置不改动群功能开关', (syncRow?.enabled ?? []).join(',') === 'chat,moderation', JSON.stringify(syncRow?.enabled))
  await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })
  await call('/qq-free/config', 'POST', { welcomeEnabled: false, welcomeGroups: [], moderationEnabled: false, moderationGroups: [] })

  result = await call('/qq-free/config', 'POST', {
    inactiveCleanupEnabled: true, inactiveCleanupGroups: [GROUP], inactiveCleanupTime: '03:00', inactiveCleanupDays: 1, inactiveCleanupMaxLevel: 1,
  })
  check('保存沉默清理设置', result.status === 200 && result.body.state.inactiveCleanup.enabled === true)
  // 清理排期：每隔几天 / 每月几号 + 等级阈值
  result = await call('/qq-free/config', 'POST', {
    inactiveCleanupMode: 'every', inactiveCleanupEveryDays: 3, inactiveCleanupMonthDay: 15, inactiveCleanupMaxLevel: 2,
  })
  check('沉默清理可设置每隔几天', result.status === 200
    && result.body.state.inactiveCleanup.mode === 'every'
    && result.body.state.inactiveCleanup.everyDays === 3
    && result.body.state.inactiveCleanup.maxLevel === 2, JSON.stringify(result.body.state.inactiveCleanup))
  result = await call('/qq-free/config', 'POST', { inactiveCleanupMode: 'monthly' })
  check('沉默清理可设置每月几号', result.status === 200 && result.body.state.inactiveCleanup.mode === 'monthly'
    && result.body.state.inactiveCleanup.monthDay === 15, JSON.stringify(result.body.state.inactiveCleanup))
  await call('/qq-free/config', 'POST', { inactiveCleanupMode: 'daily' })
  result = await call('/qq-free/inactive-cleanup', 'POST', { action: 'run' })
  check('沉默清理立即检查不报错', result.status === 200 && Array.isArray(result.body.results))
  await call('/qq-free/config', 'POST', { inactiveCleanupEnabled: false, inactiveCleanupGroups: [] })
}

result = await call('/qq-free/channel', 'POST', { enabled: false, confirm: true })
check('停止通道', result.status === 200 && result.body.state.chat.state === 'stopped')

const remotePort = 37000 + (process.pid % 500)
result = await call('/qq-free/remote', 'POST', { enabled: true, port: remotePort, token: 'test12' })
check('启用远程网页', result.status === 200 && result.body.state.remote.running === true && result.body.state.remote.token === 'test12', result.body.error)
const fixedBase = 'https://unit-test.tail1234.ts.net'
result = await call('/qq-free/remote', 'POST', {
  enabled: true, port: remotePort, token: 'test12', publicBaseUrl: `${fixedBase}/`,
})
check('固定公网地址按 http(s) 保存并去掉末尾斜杠', result.status === 200 && result.body.state.remote.publicUrl === fixedBase, result.body.error)
const fixedLink = result.body.state.remote.publicUrls?.[0] ?? ''
check('主网页链接用固定地址', fixedLink === `${fixedBase}/?token=test12`, fixedLink)
// 平台素材上传失败的兜底：图落到本机，用插件自己的公网地址发（远程图床常常转存失败）
// 注意：素材是按内容 sha1 缓存的，所以这里必须放一张**没上传过**的新池图，
// 否则会命中缓存、直接返回之前的 qqbot-media:// 地址，测不到兜底。
writeFileSync(join(poolDir, 'pool-c.png'), fakePng(1234, 1700))
const poolIndex = JSON.parse(readFileSync(join(poolDir, 'index.json'), 'utf8'))
poolIndex.push({ file: 'pool-c.png', character: '兜底角色', work: '兜底作品', width: 1234, height: 1700 })
writeFileSync(join(poolDir, 'index.json'), JSON.stringify(poolIndex))
mediaUploadBroken = true
const beforeHostedCheckin = sent.length
ws.emit({ op: 0, s: 200, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CHECKIN-HOSTED', content: '签到', group_openid: GROUP, mentions: [], author: { member_openid: 'CHECKIN5', member_nickname: '本机图', member_role: 'member' } } })
await sleep(400)
const hostedReply = sent.slice(beforeHostedCheckin).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHECKIN-HOSTED')
const hostedImageReply = sent.slice(beforeHostedCheckin).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_type === 2)
const hostedUrl = (/!\[[^\]]*\]\((https?:\/\/[^)]+)\)/.exec(String(hostedImageReply?.body?.markdown?.content ?? '')) || [])[1] ?? ''
check('素材上传失败时退回本机公网地址托管', Boolean(hostedReply) && hostedUrl.startsWith(`${fixedBase}/checkin/`), hostedUrl)
const hostedImage = await httpCall(`http://127.0.0.1:${remotePort}${hostedUrl.slice(fixedBase.length)}`)
check('本机 /checkin/ 能取到图片字节', hostedImage.status === 200
  && String(hostedImage.headers['content-type'] ?? '').startsWith('image/'), JSON.stringify({ status: hostedImage.status, type: hostedImage.headers['content-type'] }))
check('/checkin/ 挡掉目录穿越与非法文件名', (await httpCall(`http://127.0.0.1:${remotePort}/checkin/..%2Fconfig.json`)).status === 404
  && (await httpCall(`http://127.0.0.1:${remotePort}/checkin/notahash.png`)).status === 404)
mediaUploadBroken = false
const badBase = await call('/qq-free/remote', 'POST', { enabled: true, port: remotePort, token: 'test12', publicBaseUrl: 'not-a-url' })
check('非法公网地址被拒绝', badBase.status !== 200, JSON.stringify(badBase.body))
result = await call('/qq-free/remote', 'POST', { enabled: true, port: remotePort, token: 'test12', tunnelEnabled: true })
check('cloudflared 临时隧道已停用（外网只走 Funnel）', result.status === 200 && result.body.state.remote.tunnel.enabled === false, JSON.stringify(result.body.state.remote.tunnel))
await sleep(200)
const remoteBase = `http://127.0.0.1:${remotePort}`
const pageRes = await httpCall(`${remoteBase}/`)
check('远程网页可打开', pageRes.status === 200 && pageRes.text.includes('QQ机器人控制台'))
const unauth = await httpCall(`${remoteBase}/api/state`)
check('远程接口拒绝无 token', unauth.status === 401)
const authRes = await httpCall(`${remoteBase}/api/state`, { headers: { authorization: 'Bearer test12' } })
const authBody = authRes.json()
check('远程接口 token 可用', authRes.status === 200 && authBody.ok === true && Array.isArray(authBody.targets))
const remoteSend = await httpCall(`${remoteBase}/api/send`, {
  method: 'POST',
  headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { targetId, text: '远程网页发送测试' },
})
check('远程网页可发言', remoteSend.status === 200 && remoteSend.json().ok === true)
// 主网页也能改验证失败处理（直接生效）
const remoteJvSave = await httpCall(`${remoteBase}/api/joinVerifySettings`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { failAction: 'mute', muteMinutes: 45 },
})
check('主网页可保存验证失败处理', remoteJvSave.status === 200
  && remoteJvSave.json().joinVerify?.failAction === 'mute'
  && remoteJvSave.json().joinVerify?.muteMinutes === 45, JSON.stringify(remoteJvSave.json()))
const remotePageHtml2 = (await httpCall(`${remoteBase}/`)).text
check('主网页有验证失败处理控件', remotePageHtml2.includes('id="jvFailAction"') && remotePageHtml2.includes('id="jvFailSave"'))
const remoteJvMethodSave = await httpCall(`${remoteBase}/api/joinVerifySettings`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { method: 'button', muteOnJoin: 'mute30d' },
})
check('主网页可保存验证方式与入群禁言', remoteJvMethodSave.status === 200
  && remoteJvMethodSave.json().joinVerify?.method === 'button'
  && remoteJvMethodSave.json().joinVerify?.muteOnJoin === 'mute30d', JSON.stringify(remoteJvMethodSave.json()))
check('主网页有验证方式与入群禁言控件', remotePageHtml2.includes('id="jvMethod"') && remotePageHtml2.includes('id="jvMuteOnJoin"'))
await call('/qq-free/config', 'POST', { joinVerifyFailAction: 'kick', joinVerifyMethod: 'code', joinVerifyMuteOnJoin: 'none' })

// ── Webhook 回调：地址验证（op=13）+ Ed25519 验签 + 事件转发 ──
const hookKeys = (() => {
  let seed = 'secret-for-test'
  while (Buffer.byteLength(seed, 'utf8') < 32) seed += seed
  const seedBuf = Buffer.from(seed, 'utf8').subarray(0, 32)
  const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seedBuf]), format: 'der', type: 'pkcs8' })
  return { privateKey, publicKey: createPublicKey(privateKey) }
})()
const hookValidation = await httpCall(`${remoteBase}/qqbot/webhook`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { op: 13, d: { plain_token: 'PT-test-1', event_ts: '1725442341' } },
})
const hookValidationBody = hookValidation.json()
check('Webhook 回调地址验证：返回正确 Ed25519 签名', hookValidation.status === 200
  && hookValidationBody.plain_token === 'PT-test-1'
  && edVerify(null, Buffer.from('1725442341PT-test-1'), hookKeys.publicKey, Buffer.from(String(hookValidationBody.signature ?? ''), 'hex')))
const hookBad = await httpCall(`${remoteBase}/qqbot/webhook`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-signature-ed25519': '00'.repeat(64), 'x-signature-timestamp': '1' },
  body: { t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'HOOKBAD' } },
})
check('Webhook 签名错误返回 401', hookBad.status === 401)
const hookEventRaw = JSON.stringify({
  op: 0, s: 1, id: 'INTERACTION_CREATE:hook-1', t: 'INTERACTION_CREATE',
  d: {
    id: 'hook-1', type: 11, scene: 'group', chat_type: 1,
    group_openid: GROUP, group_member_openid: 'HOOKUSER',
    data: { type: 11, resolved: { button_data: 'vf:hook', button_id: 'hook' } },
  },
})
const hookTs = '1725442342'
const hookSig = edSign(null, Buffer.from(`${hookTs}${hookEventRaw}`), hookKeys.privateKey).toString('hex')
const beforeHookEvent = sent.length
const hookEvent = await httpCall(`${remoteBase}/qqbot/webhook`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-signature-ed25519': hookSig, 'x-signature-timestamp': hookTs },
  body: JSON.parse(hookEventRaw),
})
await sleep(200)
check('Webhook 事件验签通过并转发到事件处理（按钮互动 ACK）', hookEvent.status === 200
  && hookEvent.json().op === 12
  && sent.slice(beforeHookEvent).some((item) => item.method === 'PUT' && item.target.endsWith('/interactions/hook-1')))

// Webhook 验证通过后：入群申请通知 / 入群验证都用回调按钮（type=1，点一下平台推 INTERACTION_CREATE）
const beforeHookJoin = sent.length
ws.emit({
  op: 0, s: 95, t: 'GROUP_JOIN_REQUEST',
  d: { group_openid: GROUP, member_openid: 'HOOKJOIN1', join_request_id: 'JOINHOOK1', username: '回调按钮测试' },
})
await sleep(500)
const hookJoinMsg = sent.slice(beforeHookJoin).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`)
  && String(item.body?.markdown?.content ?? item.body?.content ?? '').includes('回调按钮测试'))
const hookJoinButtons = (hookJoinMsg?.body?.keyboard?.content?.rows || []).flatMap((row) => row.buttons || [])
check('Webhook 验证通过后入群申请通知用回调按钮（type=1，data=jr:<动作>:<申请记录>）',
  hookJoinButtons.length === 3
  && hookJoinButtons.every((button) => button.action?.type === 1
    && /^jr:(approve|decline|block):.+$/.test(String(button.action?.data ?? ''))),
  JSON.stringify(hookJoinButtons.map((button) => button.action)))
await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'HOOKJOIN1' })

// ── 入群验证按钮点击规则（Webhook 已激活 → 回调按钮）──────────────────────
await call('/qq-free/config', 'POST', {
  joinVerifyEnabled: true, joinVerifyGroups: [GROUP], joinVerifyMethod: 'button',
  joinVerifyMuteOnJoin: 'none', joinVerifyFailAction: 'mute', joinVerifyMuteMinutes: 43200,
  joinVerifySecondEnabled: false, joinVerifySecondGroups: [],
})
let verifyClickSeq = 0
const readVerifyStateNow = () => JSON.parse(readFileSync(join(dataRoot, '.qq-free', 'state.json'), 'utf8'))
const emitVerifyClick = async (memberOpenid, optionId) => {
  verifyClickSeq += 1
  const eventId = `INTERACTION_CREATE:verify-${verifyClickSeq}`
  const before = sent.length
  ws.emit({
    op: 0, s: 300 + verifyClickSeq, id: eventId, t: 'INTERACTION_CREATE',
    d: {
      id: `verify-${verifyClickSeq}`, type: 11, scene: 'group', chat_type: 1,
      group_openid: GROUP, group_member_openid: memberOpenid,
      data: { type: 11, resolved: { button_data: `vf:${optionId}`, button_id: optionId } },
    },
  })
  await sleep(300)
  const calls = sent.slice(before)
  return {
    eventId,
    ack: calls.find((item) => item.method === 'PUT' && item.target.endsWith(`/interactions/verify-${verifyClickSeq}`)),
    reply: calls.find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.event_id === eventId),
  }
}
const beforeCbJoin = sent.length
ws.emit({ op: 0, s: 297, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFYCB1', username: '回调新人', member_role: 'member', timestamp: new Date().toISOString() } })
await sleep(300)
const cbEntry = readVerifyStateNow().joinVerifications.find((entry) => entry.memberOpenid === 'VERIFYCB1')
const cbMessage = sent.slice(beforeCbJoin).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.keyboard?.content?.rows?.length > 0)
const cbButtons = (cbMessage?.body?.keyboard?.content?.rows || []).flatMap((row) => row.buttons || [])
check('Webhook 激活时入群验证用回调按钮（type=1，data=vf:<按钮id>）', cbButtons.length === 6
  && cbButtons.every((button) => button.action?.type === 1 && /^vf:/.test(String(button.action?.data ?? ''))),
  JSON.stringify(cbButtons.map((button) => button.action)))
const cbCorrect = (cbEntry?.options || []).find((option) => option.correct === true)
const cbWrong = (cbEntry?.options || []).find((option) => option.correct !== true)
const cbPass = await emitVerifyClick('VERIFYCB1', cbCorrect?.id)
check('回调按钮点对：ACK 互动事件 + 回复验证通过', cbPass.ack?.body?.code === 0 && String(cbPass.reply?.body?.content ?? '').includes('验证通过'),
  JSON.stringify({ ack: cbPass.ack?.body, reply: cbPass.reply?.body }))
const cbAfter = await emitVerifyClick('VERIFYCB1', cbWrong?.id)
check('已完成验证的人再点按钮：提示「验证已失效或已处理。」', cbAfter.reply?.body?.content === '验证已失效或已处理。', JSON.stringify(cbAfter.reply?.body))
const cbAfter2 = await emitVerifyClick('VERIFYCB1', cbWrong?.id)
check('已完成验证的人两分钟内再点：不做任何提示', !cbAfter2.reply, JSON.stringify(cbAfter2.reply?.body))

ws.emit({ op: 0, s: 298, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFYCB2', username: '失败新人', member_role: 'member', timestamp: new Date().toISOString() } })
await sleep(300)
const cb2Entry = readVerifyStateNow().joinVerifications.find((entry) => entry.memberOpenid === 'VERIFYCB2')
const cb2Wrongs = (cb2Entry?.options || []).filter((option) => option.correct !== true)
const cb2Fail1 = await emitVerifyClick('VERIFYCB2', cb2Wrongs[0]?.id)
check('点错一次：提示还剩一次机会', String(cb2Fail1.reply?.body?.content ?? '').includes('你还剩一次机会'), JSON.stringify(cb2Fail1.reply?.body))
const cb2Fail2 = await emitVerifyClick('VERIFYCB2', cb2Wrongs[1]?.id)
check('点错两次：禁言提示带「可在两分钟后重试」',
  String(cb2Fail2.reply?.body?.content ?? '').includes('已禁言 43200 分钟')
  && String(cb2Fail2.reply?.body?.content ?? '').includes('可在两分钟后重试'), JSON.stringify(cb2Fail2.reply?.body))
const beforeCb2Resend = sent.length
const cb2Retry = await emitVerifyClick('VERIFYCB2', cb2Wrongs[0]?.id)
check('验证失败的人再点按钮：提示并重新发送入群验证',
  cb2Retry.reply?.body?.content === '该验证已失效或已处理。检测到未完成入群验证，将重新发送入群验证。'
  && sent.slice(beforeCb2Resend).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.keyboard?.content?.rows?.length > 0),
  JSON.stringify({ reply: cb2Retry.reply?.body, sent: sent.slice(beforeCb2Resend).map((item) => item.target) }))
const cb2Retry2 = await emitVerifyClick('VERIFYCB2', cb2Wrongs[0]?.id)
check('验证失败的人两分钟内再点：不重复提示、不重复发验证', !cb2Retry2.reply, JSON.stringify(cb2Retry2.reply?.body))
await call('/qq-free/join-verify/cancel', 'POST', {})
await call('/qq-free/config', 'POST', {
  joinVerifyEnabled: false, joinVerifyGroups: [], joinVerifyMethod: 'code', joinVerifyMuteOnJoin: 'none', joinVerifyFailAction: 'kick',
})

// NapCat 只读同步：配置保存、未连接时明确报错
result = await call('/qq-free/config', 'POST', { napcatSyncEnabled: true, napcatWsUrl: 'ws://127.0.0.1:3999' })
check('保存 NapCat 同步设置', result.status === 200
  && result.body.state.napcat.enabled === true
  && result.body.state.napcat.wsUrl === 'ws://127.0.0.1:3999')
check('OneBot 状态后台刷新间隔默认 5 分钟且可配置', result.body.state.napcat.statusRefreshSeconds === 300
  && (await call('/qq-free/config', 'POST', { napcatStatusRefreshSeconds: 600 })).body.state.napcat.statusRefreshSeconds === 600)
const napcatSyncFail = await call('/qq-free/napcat-sync', 'POST', {})
check('OneBot 未连接时同步接口明确报错（不再静默 disabled）', napcatSyncFail.status === 400
  && /OneBot 未连接/.test(String(napcatSyncFail.body.error ?? '')), JSON.stringify(napcatSyncFail.body).slice(0, 200))
const napcatRosterFail = await call('/qq-free/napcat-roster', 'POST', { groupOpenid: GROUP })
check('OneBot 未连接时成员名单接口明确报错', napcatRosterFail.status === 400
  && /未连接|已停止/.test(String(napcatRosterFail.body.error ?? '')), JSON.stringify(napcatRosterFail.body))
check('主网页有 NapCat 同步入口', remotePageHtml2.includes('id="napcatSyncBtn"') && remotePageHtml2.includes('id="napcatStatus"'))
const remoteJoinLevel = await httpCall(`${remoteBase}/api/joinLevel`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { action: 'save', groupOpenid: GROUP, enabled: true, minLevel: 28 },
})
const remoteJoinLevelState = remoteJoinLevel.json().state || {}
check('主网页可保存等级自动同意', remoteJoinLevel.status === 200
  && remoteJoinLevelState.joinLevelRules?.[GROUP]?.enabled === true
  && remoteJoinLevelState.joinLevelRules?.[GROUP]?.minLevel === 28, String(remoteJoinLevel.body))
check('主网页有等级自动同意入口', remotePageHtml2.includes('id="joinLevelList"') && remotePageHtml2.includes('id="joinLevelNotice"'))
await call('/qq-free/join-level', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, minLevel: 28 })
check('主网页有 NapCat 成员名单入口', remotePageHtml2.includes('id="memberRosterLoad"') && remotePageHtml2.includes('id="memberRoster"'))
// 名单渲染用 esc() 转义昵称，页面脚本里必须定义它，否则点「加载 NapCat 群成员名单」会报 esc is not defined
check('主网页脚本里定义了 esc 转义函数', remotePageHtml2.includes('function esc('))
const mainRosterFail = await httpCall(`${remoteBase}/api/napcatRoster`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { groupOpenid: GROUP },
})
check('主网页 NapCat 名单接口在未连接时明确报错', mainRosterFail.status === 400
  && /NapCat 未连接/.test(String(mainRosterFail.json().error ?? '')), String(mainRosterFail.body))
// 主网页也能设置低等级清理（直接生效；分群网页改动需要申请）
const remoteCleanupSave = await httpCall(`${remoteBase}/api/cleanupSettings`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: {
    enabled: true, groups: [GROUP], mode: 'every', time: '04:20', everyDays: 5,
    monthDay: 9, days: 3, maxLevel: 2,
  },
})
const cleanupState = remoteCleanupSave.json().inactiveCleanup || {}
check('主网页可设置低等级清理排期', remoteCleanupSave.status === 200
  && cleanupState.enabled === true
  && cleanupState.mode === 'every'
  && cleanupState.everyDays === 5
  && cleanupState.maxLevel === 2
  && cleanupState.days === 3, JSON.stringify(cleanupState))
check('主网页有低等级清理设置控件', remotePageHtml2.includes('id="clEnabled"')
  && remotePageHtml2.includes('id="clMode"') && remotePageHtml2.includes('id="clSave"'))
await call('/qq-free/config', 'POST', { inactiveCleanupEnabled: false, inactiveCleanupGroups: [] })

// NapCat 连上后：「获取信息」的头像优先用 NapCat 匹配到的 QQ 号（NapCat 没有头像接口，用 QQ 头像直链）
const napcatSocket = MockWebSocket.instances.find((item) => String(item.url).includes('3999'))
check('NapCat 客户端已发起连接', Boolean(napcatSocket))
if (napcatSocket) {
  const napcatTargetName = (await call('/qq-free/state')).body.targets
    .find((item) => item.scope === 'group' && item.openid === GROUP)?.name ?? ''
  const joinSeconds = Math.floor(Date.parse('2026-11-20T09:00:00+08:00') / 1000)
  const napcatMember = { group_id: 1107324121, user_id: 3998645939, nickname: '目标', card: '目标', level: 3, qq_level: 24, join_time: joinSeconds, last_sent_time: joinSeconds }
  const strangerLevels = { 3998645939: 24, 3888888888: 42 }
  let napcatForwardText = '代刷 日赚三百'
  // 模拟真实的「删除」语义：历史里能消失 / 被静默忽略；机器人自己的消息 id 才删得掉
  const napcatHistoryDeleted = new Set()
  const napcatDeleteCalls = []
  const napcatOwnMessageIds = new Set()
  let napcatExtraHistory = []
  // 「过期用例」专用的群：和主测试群分开，避免缓存互相干扰
  const STALE_GROUP = 'STALEGROUP000001'
  const STALE_NAPCAT_GID = 1760000001
  // 运行中「OneBot 登录的 QQ 被拉进新群」：往这个数组里 push，get_group_list 立刻能查到
  const napcatGroupListExtra = []
  const napcatReplies = {
    get_login_info: { user_id: 3645411938, nickname: '测试机器人' },
    // OneBot 自身状态（不是 WS 连接状态）：/状态 和面板要显示这些
    get_status: {
      online: true,
      good: true,
      stat: { message_received: 4605, message_sent: 12, last_message_time: 1797259287, startup_time: 1797092251 },
    },
    get_version_info: { app_name: 'LLOneBot', app_version: '9.0.13', protocol_version: 'v11' },
    // 两个群：主测试群 + 「过期用例」专用群（避免互相干扰）；运行中可追加新群
    get_group_list: () => [
      { group_id: 1107324121, group_name: napcatTargetName },
      { group_id: STALE_NAPCAT_GID, group_name: '过期测群' },
      ...napcatGroupListExtra,
    ],
    get_group_member_list: [napcatMember],
    get_group_member_info: (params) => ({
      ...napcatMember,
      // 机器人在本群是普通成员（实测：删别人的消息会被 QQ 静默忽略）
      ...(String(params?.user_id) === '3645411938' ? { user_id: 3645411938, role: 'member' } : {}),
    }),
    get_stranger_info: (params) => ({ user_id: params.user_id, nickname: '目标', qqLevel: strangerLevels[Number(params.user_id)] ?? 0 }),
    get_group_system_msg: {
      invited_requests: [],
      join_requests: [{
        request_id: 1796105631479999,
        invitor_uin: 3888888888,
        invitor_nick: '新申请人',
        requester_nick: '新申请人',
        group_name: napcatTargetName,
        group_id: 1107324121,
        message: '想进群',
        checked: false,
      }, {
        request_id: 1796105631480000,
        requester_uin: 3666666666,
        requester_nick: '零级新人',
        group_name: napcatTargetName,
        group_id: 1107324121,
        message: '想进群',
        checked: false,
      }],
    },
    // 群历史 + 删除：如实模拟实测的 QQ 行为——
    //   · delete_msg 永远返回 retcode:0（NapCat 不区分成功/被静默忽略）
    //   · 删「自己发的」消息 → 历史里消失
    //   · 删「别人的」消息（机器人不是管理员时）→ 接口报成功，但历史里还在
    get_group_msg_history: () => [
      ...(napcatHistoryDeleted.size > 0
        ? []
        : []),
      {
        message_id: 9001,
        sender: { user_id: 3998645939, nickname: '目标' },
        time: Math.floor(Date.now() / 1000),
        message: [{ type: 'forward', data: { id: 'FWD1' } }],
      },
      ...napcatExtraHistory.filter((item) => !napcatHistoryDeleted.has(String(item.message_id))),
    ],
    delete_msg: (params) => {
      napcatDeleteCalls.push(String(params?.message_id ?? ''))
      // 机器人是 member：删别人的消息会被静默忽略；删自己的才真消失
      const id = String(params?.message_id ?? '')
      if (napcatOwnMessageIds.has(id)) napcatHistoryDeleted.add(id)
      return null
    },
    get_msg: (params) => {
      const id = String(params?.message_id ?? '')
      return napcatExtraHistory.find((item) => String(item.message_id) === id) ?? null
    },
    get_forward_msg: () => [{
      message: [
        { type: 'text', data: { text: napcatForwardText } },
        { type: 'image', data: { file: 'x.jpg' } },
      ],
    }],
  }
  napcatSocket.onopen?.()
  const napcatFrames = []
  const napcatPump = setInterval(() => {
    while (napcatSocket.sent.length > 0) {
      const frame = napcatSocket.sent.shift()
      napcatFrames.push(frame)
      const value = napcatReplies[frame.action]
      const data = typeof value === 'function' ? value(frame.params ?? {}) : value
      napcatSocket.emit({ status: 'ok', retcode: 0, echo: frame.echo, data: data ?? null })
    }
  }, 10)
  await sleep(400)
  // 发送状态要显示 OneBot 自己的状态（get_status），不只是 WS 连接
  {
    const oneBotLive = (await call('/qq-free/state')).body.oneBotStatus
    check('OneBot 状态包含 get_status 的在线与收发统计', oneBotLive.online === true
      && oneBotLive.good === true
      && oneBotLive.oneBotStat?.messageReceived === 4605
      && oneBotLive.oneBotStat?.messageSent === 12,
      JSON.stringify(oneBotLive).slice(0, 300))
    check('OneBot 状态包含实现版本', oneBotLive.oneBotVersion?.appName === 'LLOneBot'
      && oneBotLive.oneBotVersion?.appVersion === '9.0.13',
      JSON.stringify(oneBotLive.oneBotVersion))
    check('OneBot 状态文本带 OneBot 在线/已收/已发', String(oneBotLive.text ?? '').includes('OneBot 在线：是')
      && String(oneBotLive.text ?? '').includes('已收消息：4605 条')
      && String(oneBotLive.text ?? '').includes('已发消息：12 条')
      && String(oneBotLive.text ?? '').includes('LLOneBot 9.0.13'),
      JSON.stringify(String(oneBotLive.text ?? '').slice(0, 300)))
  }
  const beforeNapcatInfo = sent.length
  ws.emit({
    op: 0, s: 88, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-INFO-NAPCAT', content: '<@TARGET123456> 获取信息', group_openid: GROUP, mentions: [{ bot: true, is_you: true }, { member_openid: 'TARGET123456', username: '目标' }], author: { member_openid: 'NORMALUSER1', member_role: 'admin' } },
  })
  await sleep(500)
  const napcatInfoCalls = sent.slice(beforeNapcatInfo)
  const napcatInfoReply = napcatInfoCalls.find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-INFO-NAPCAT')
  const napcatInfoMarkdown = String(napcatInfoReply?.body?.markdown?.content ?? '')
  check('头像用 NapCat 的 QQ 号拼直链（优先于官方头像）', napcatInfoMarkdown.includes('![头像 #100px #100px](https://q1.qlogo.cn/g?b=qq&nk=3998645939&s=640)') && !napcatInfoMarkdown.includes('example.com'), napcatInfoMarkdown)
  check('NapCat 头像和获取信息在同一条消息里', napcatInfoReply?.body?.msg_type === 2
    && napcatInfoMarkdown.includes('QQ号：3998645939')
    && napcatInfoMarkdown.includes('![头像 #100px #100px]'),
    JSON.stringify({ type: napcatInfoReply?.body?.msg_type, md: napcatInfoMarkdown.slice(0, 120) }))

  // 群名片改过之后：OneBot 消息事件里的最新名片要同步到后台成员名
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: 1107324121, message_id: 'NAME-CHANGE-1',
    user_id: 3998645939, time: Math.floor(Date.now() / 1000),
    sender: { user_id: 3998645939, nickname: '目标', card: '改过的名片', role: 'member' },
    message: [{ type: 'text', data: { text: '改名测试' } }], raw_message: '改名测试',
  })
  await sleep(150)
  const renamedMember = (await call('/qq-free/state')).body.members.find((item) => item.groupOpenid === GROUP && item.qq === '3998645939')
  check('OneBot 最新群名片会同步到后台成员名', renamedMember?.name === '改过的名片', JSON.stringify(renamedMember))
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: 1107324121, message_id: 'NAME-CHANGE-2',
    user_id: 3998645939, time: Math.floor(Date.now() / 1000),
    sender: { user_id: 3998645939, nickname: '目标', card: '目标', role: 'member' },
    message: [{ type: 'text', data: { text: '改回名字' } }], raw_message: '改回名字',
  })
  await sleep(150)

  // 情况一：QQ 号来自本地成员记录（NapCat 申请列表里没有这个人）→ 也要查一次资料卡
  const beforeJoinLevel = sent.length
  ws.emit({
    op: 0, s: 89, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINREQ-LEVEL', username: '目标', apply_at: '2026-12-01T14:00:00+08:00' },
  })
  await sleep(500)
  const joinLevelEntry = (await call('/qq-free/state')).body.pendingJoins.find((item) => item.memberOpenid === 'TARGET123456')
  check('未入群的入群申请也能拿到资料卡 QQ 等级', joinLevelEntry?.qqLevel === 24, JSON.stringify(joinLevelEntry))
  const joinLevelNotice = sent.slice(beforeJoinLevel).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const joinLevelText = String(joinLevelNotice?.body?.markdown?.content ?? joinLevelNotice?.body?.content ?? '')
  check('申请通知里显示资料卡等级而不是「入群后可见」', joinLevelText.includes('QQ等级：Lv 24')
    && !joinLevelText.includes('入群后可见'), joinLevelText)

  // 情况二：全新的申请人（本地没有记录、也不在群里）→ QQ 号从 NapCat 申请列表来，等级同样是资料卡等级
  const beforeNewApplicant = sent.length
  ws.emit({
    op: 0, s: 90, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'REQNEW0001', join_request_id: 'JOINREQ-NEW', username: '新申请人', apply_at: '2026-12-01T14:05:00+08:00', verify_info: { verify_message: '想进群' } },
  })
  await sleep(500)
  const newApplicantEntry = (await call('/qq-free/state')).body.pendingJoins.find((item) => item.memberOpenid === 'REQNEW0001')
  check('还没入群的新申请人也能拿到 QQ 号和资料卡等级', newApplicantEntry?.qq === '3888888888' && newApplicantEntry?.qqLevel === 42, JSON.stringify(newApplicantEntry))
  const newApplicantNotice = sent.slice(beforeNewApplicant).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const newApplicantText = String(newApplicantNotice?.body?.markdown?.content ?? newApplicantNotice?.body?.content ?? '')
  check('新申请人通知里是资料卡等级、本群等级显示未入群', newApplicantText.includes('QQ等级：Lv 42')
    && newApplicantText.includes('本群等级：未入群')
    && newApplicantText.includes('QQ号：3888888888'), newApplicantText)

  // 情况三：QQ 等级接口成功返回 0（新号/活跃天数不足）→ 显示 Lv 0，不再一律当成「未知」
  const beforeZeroApplicant = sent.length
  ws.emit({
    op: 0, s: 91, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'REQZERO001', join_request_id: 'JOINREQ-ZERO', username: '零级新人', apply_at: '2026-12-01T14:10:00+08:00', verify_info: { verify_message: '想进群' } },
  })
  await sleep(500)
  const zeroApplicantEntry = (await call('/qq-free/state')).body.pendingJoins.find((item) => item.memberOpenid === 'REQZERO001')
  check('QQ 等级为 0 的申请人也记录 QQ号与 qqLevel=0', zeroApplicantEntry?.qq === '3666666666' && zeroApplicantEntry?.qqLevel === 0, JSON.stringify(zeroApplicantEntry))
  const zeroApplicantNotice = sent.slice(beforeZeroApplicant).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const zeroApplicantText = String(zeroApplicantNotice?.body?.markdown?.content ?? zeroApplicantNotice?.body?.content ?? '')
  check('申请通知里 QQ 等级 0 显示 Lv 0 而不是未知', zeroApplicantText.includes('QQ等级：Lv 0')
    && zeroApplicantText.includes('QQ号：3666666666'), zeroApplicantText)

  // 情况四（真实线上故障）：官方事件没带昵称、OneBot 的 request_id 是 16 位微秒时间戳 → 也要能按时间对上并自动同意
  await call('/qq-free/join-level', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, minLevel: 20 })
  strangerLevels[3777777777] = 40
  const slowApplyAt = '2026-12-26T01:30:00+08:00'
  napcatReplies.get_group_system_msg.join_requests.push({
    request_id: Math.floor(Date.parse(slowApplyAt) / 1000) * 1_000_000,
    requester_uin: 3777777777,
    requester_nick: '延迟申请人',
    group_name: napcatTargetName,
    group_id: 1107324121,
    message: '想进群',
    checked: false,
  })
  const beforeSlowApprove = sent.length
  ws.emit({
    op: 0, s: 94, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'REQSLOW01', join_request_id: 'JOINREQ-SLOW', username: '', apply_at: slowApplyAt },
  })
  await sleep(900)
  const slowApprove = sent.slice(beforeSlowApprove).find((item) => item.target.includes('/approval_join_request/REQSLOW01'))
  check('没昵称 + OneBot 微秒 request_id：按时间对上 QQ 号并自动同意',
    slowApprove?.body?.op === 'approve' && slowApprove?.body?.join_request_id === 'JOINREQ-SLOW',
    JSON.stringify(sent.slice(beforeSlowApprove).map((item) => ({ t: item.target, b: item.body }))))
  check('按时间匹配后补上申请人昵称',
    (await call('/qq-free/state')).body.lastApproval?.memberOpenid === 'REQSLOW01')
  await call('/qq-free/join-level', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, minLevel: 20 })

  // ── 名单链接自动同意入群（QQ 号名单随时更新，每群一份）────────────────────
  const WL = 'https://list.example.com/qq.txt'
  const wlSave = await call('/qq-free/join-whitelist', 'POST', {
    action: 'save', groupOpenid: GROUP, enabled: true, url: WL, intervalMinutes: 5,
  })
  check('保存本群名单链接并立刻拉一次名单', wlSave.status === 200
    && wlSave.body.state.joinWhitelistRules?.[GROUP]?.enabled === true
    && wlSave.body.joinWhitelist?.count === 2
    && whitelistFetches.length > 0, JSON.stringify(wlSave.body.joinWhitelist))
  check('开启名单自动同意必须先填链接',
    (await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: '' })).status !== 200)
  check('名单链接必须是 http(s)',
    (await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: 'ftp://x/y' })).status !== 200)

  // 名单里的 QQ 号（3998645939，来自本地成员记录）→ 自动同意
  const beforeWlHit = sent.length
  ws.emit({
    op: 0, s: 94, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL1', username: '目标' },
  })
  await sleep(500)
  check('名单里的 QQ 号自动同意入群', sent.slice(beforeWlHit).some((item) => item.target.includes('/approval_join_request/TARGET123456') && item.body?.op === 'approve'),
    JSON.stringify(sent.slice(beforeWlHit).map((item) => ({ t: item.target, b: item.body }))))
  check('名单命中结果写进状态', ['in-list', 'approved'].includes(String((await call('/qq-free/state')).body.joinWhitelist?.last?.result ?? '')))

  // 名单外的 QQ 号（把名单换掉，3998645939 就不在名单里了）→ 什么都不做，照旧走原流程
  await sleep(2200)
  whitelistText = '111111111\n222222222'
  const beforeWlMiss = sent.length
  ws.emit({
    op: 0, s: 95, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL2', username: '目标' },
  })
  await sleep(500)
  const wlMissCalls = sent.slice(beforeWlMiss)
  check('不在名单里的申请不自动同意', !wlMissCalls.some((item) => item.target.includes('/approval_join_request/TARGET123456')))
  // 名单外的申请人照旧走原来的流程：只有一条普通的入群申请通知，不提「名单」这回事
  const wlMissTexts = wlMissCalls.map((item) => String(item.body?.content ?? item.body?.markdown?.content ?? ''))
  check('不在名单里的申请不提名单（照旧只发普通申请通知）',
    wlMissTexts.every((text) => !/名单/.test(text)) && wlMissTexts.some((text) => text.includes('新入群申请')),
    JSON.stringify(wlMissTexts))
  check('名单外结果记录为 not-in-list', (await call('/qq-free/state')).body.joinWhitelist?.last?.result === 'not-in-list')

  // 链接内容更新（名单里加人）→ 下一次申请按需刷新，立刻生效
  // （每次申请都会拉最新名单，只做 2 秒合并，所以这里等一下再改链接）
  await sleep(2200)
  whitelistText = '3998645939\n3888888888'
  const beforeWlNew = sent.length
  ws.emit({
    op: 0, s: 96, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'REQNEW0001', join_request_id: 'JOINWL3', username: '新申请人' },
  })
  await sleep(500)
  check('链接里新增的 QQ 号立刻生效并自动同意', sent.slice(beforeWlNew).some((item) => item.target.includes('/approval_join_request/REQNEW0001') && item.body?.op === 'approve'),
    JSON.stringify(sent.slice(beforeWlNew).map((item) => ({ t: item.target, b: item.body }))))

  // 手动刷新 / 核对接口
  await sleep(2200)
  whitelistText = '3998645939'
  const wlRefresh = await call('/qq-free/join-whitelist', 'POST', { action: 'refresh', groupOpenid: GROUP })
  check('手动刷新名单', wlRefresh.status === 200 && wlRefresh.body.joinWhitelist?.count === 1, JSON.stringify(wlRefresh.body))
  const wlTestIn = await call('/qq-free/join-whitelist', 'POST', { action: 'test', groupOpenid: GROUP, qq: '3998645939' })
  check('核对：名单里的 QQ 号返回命中', wlTestIn.status === 200 && wlTestIn.body.result?.matched === true, JSON.stringify(wlTestIn.body))
  const wlTestOut = await call('/qq-free/join-whitelist', 'POST', { action: 'test', groupOpenid: GROUP, qq: '123123123' })
  check('核对：名单外的 QQ 号返回未命中', wlTestOut.status === 200 && wlTestOut.body.result?.matched === false
    && wlTestOut.body.result?.reason === 'not-in-list', JSON.stringify(wlTestOut.body))

  // 链接挂了：沿用上一次的名单，不能因此把人放进来，也不能把人挡在外面
  whitelistBroken = true
  const beforeWlBroken = sent.length
  ws.emit({
    op: 0, s: 97, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL4', username: '目标（链接挂了）' },
  })
  await sleep(500)
  check('名单链接挂掉时沿用上一次的名单', sent.slice(beforeWlBroken).some((item) => item.target.includes('/approval_join_request/TARGET123456') && item.body?.op === 'approve'),
    JSON.stringify(sent.slice(beforeWlBroken).map((item) => ({ t: item.target, b: item.body }))))
  whitelistBroken = false

  // 关掉开关后不再自动同意
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, url: WL })
  const beforeWlOff = sent.length
  ws.emit({
    op: 0, s: 98, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL5', username: '目标（开关关了）' },
  })
  await sleep(500)
  check('关闭名单自动同意后不再自动通过', !sent.slice(beforeWlOff).some((item) => item.target.includes('/approval_join_request/TARGET123456')))

  // 名单开关是独立的：这个群没开「入群申请处理」也要按名单放行
  await sleep(2200)
  whitelistText = '3998645939'
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: WL })
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['welcome', 'joinNotice'] })
  const beforeWlNoJoinRequest = sent.length
  ws.emit({
    op: 0, s: 99, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL6', username: '目标（群功能没开）' },
  })
  await sleep(500)
  check('群没开「入群申请处理」时名单内仍然自动放行',
    sent.slice(beforeWlNoJoinRequest).some((item) => item.target.includes('/approval_join_request/TARGET123456') && item.body?.op === 'approve'),
    JSON.stringify(sent.slice(beforeWlNoJoinRequest).map((item) => ({ t: item.target, b: item.body }))))
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, url: WL })
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['joinRequest'] })
  await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'REQNEW0001' })

  // ── 名单与其它入群功能不打架 ──────────────────────────────────────────────
  // ① 名单放行的人不再走人机验证（否则名单里的人也超时被禁言/踢出，白名单就白写了）
  await sleep(2200)
  whitelistText = '3998645939'
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: WL })
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['joinRequest', 'joinVerify'] })
  const beforeWlVerify = sent.length
  ws.emit({
    op: 0, s: 100, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL7', username: '目标' },
  })
  await sleep(500)
  check('名单放行后入群申请被自动同意', sent.slice(beforeWlVerify).some((item) => item.target.includes('/approval_join_request/TARGET123456') && item.body?.op === 'approve'))
  const beforeWlJoin = sent.length
  ws.emit({ op: 0, s: 101, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'TARGET123456', username: '目标' } })
  await sleep(400)
  const wlJoinCalls = sent.slice(beforeWlJoin)
  check('名单放行的人入群时不发验证码', !wlJoinCalls.some((item) => /验证码|分钟内 @机器人/.test(String(item.body?.content ?? item.body?.markdown?.content ?? ''))),
    JSON.stringify(wlJoinCalls.map((item) => item.body?.content)))
  check('名单放行的人入群时不进验证队列', !((await call('/qq-free/state')).body.joinVerifications || [])
    .some((item) => item.memberOpenid === 'TARGET123456'))

  // ② 名单制开着时，名单外的人不再靠问答放行（名单是第一道硬门槛），转人工
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: WL })
  await sleep(2200)
  whitelistText = '111111111'
  await call('/qq-free/join-answer', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, question: '暗号', answer: '开门' })
  const beforeWlAnswer = sent.length
  ws.emit({
    op: 0, s: 102, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'WLANSWER01', join_request_id: 'JOINWL8', username: '名单外但答对', verify_info: { verify_message: '开门' } },
  })
  await sleep(1400)
  check('名单外即使答对也不自动同意（名单是硬门槛，转人工）',
    !sent.slice(beforeWlAnswer).some((item) => item.target.includes('/approval_join_request/WLANSWER01')),
    JSON.stringify(sent.slice(beforeWlAnswer).map((item) => ({ t: item.target, b: item.body }))))
  check('名单外的申请留在待处理列表', (await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'WLANSWER01'))

  // ②.1 名单内 + 问答都通过 → 才自动同意（全部通过才同意）
  whitelistText = '3998645939'
  await sleep(2200)
  const beforeWlAllOk = sent.length
  ws.emit({
    op: 0, s: 103, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL9', username: '目标', verify_info: { verify_message: '开门' } },
  })
  await sleep(600)
  check('名单内且问答也通过 → 自动同意', sent.slice(beforeWlAllOk).some((item) => item.target.includes('/approval_join_request/TARGET123456') && item.body?.op === 'approve'),
    JSON.stringify(sent.slice(beforeWlAllOk).map((item) => ({ t: item.target, b: item.body }))))

  // ②.2 名单内但问答答错 → 不自动同意（也必须全部通过）
  const beforeWlHalf = sent.length
  ws.emit({
    op: 0, s: 104, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL10', username: '目标', verify_info: { verify_message: '说错了' } },
  })
  await sleep(600)
  check('名单内但问答答错 → 不自动同意（全部通过才批）',
    !sent.slice(beforeWlHalf).some((item) => item.target.includes('/approval_join_request/TARGET123456')),
    JSON.stringify(sent.slice(beforeWlHalf).map((item) => ({ t: item.target, b: item.body }))))

  // ②.3 名单外 + 群设置「自动拒绝」→ 自动拒绝
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: WL, outside: 'reject' })
  await sleep(2200)
  whitelistText = '111111111'
  await call('/qq-free/join-whitelist', 'POST', { action: 'refresh', groupOpenid: GROUP })
  const beforeWlReject = sent.length
  ws.emit({
    op: 0, s: 105, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'WLREJECT01', join_request_id: 'JOINWL11', username: '名单外被拒', verify_info: { verify_message: '开门' } },
  })
  await sleep(1400)
  const rejectCall = sent.slice(beforeWlReject).find((item) => item.target.includes('/approval_join_request/WLREJECT01'))
  check('名单外且设置为「自动拒绝」→ 自动拒绝', rejectCall?.body?.op === 'decline', JSON.stringify(sent.slice(beforeWlReject).map((item) => ({ t: item.target, b: item.body }))))
  check('自动拒绝后从待处理列表移除', !(await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'WLREJECT01'))

  // ②.4 分群网页的「立即刷新名单」与「核对某个 QQ 号」两个接口（走 HTTP，和真实分群网页同一条路）
  whitelistText = '3998645939'
  await sleep(2200)
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: WL })
  const wlPageToken = (await call('/qq-free/group-pages', 'POST', { action: 'save', groupOpenid: GROUP })).body.page?.token ?? ''
  check('分群网页拿到名单 token', wlPageToken.length > 0, wlPageToken)
  if (wlPageToken.length > 0) {
    const gpAction = async (payload) => {
      const res = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(wlPageToken)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: payload,
      })
      let parsed = {}
      try { parsed = res.json() } catch { parsed = {} }
      return { status: res.status, body: parsed }
    }
    const gpRefresh = await gpAction({ action: 'join-whitelist-refresh' })
    check('分群网页能立即刷新名单', gpRefresh.body.ok === true && gpRefresh.body.joinWhitelist?.ok === true
      && Number(gpRefresh.body.joinWhitelist?.count) >= 1, JSON.stringify(gpRefresh.body).slice(0, 300))
    const gpCheckIn = await gpAction({ action: 'join-whitelist-check', qq: '3998645939' })
    check('分群网页能核对名单内的 QQ 号', gpCheckIn.body.joinWhitelist?.matched === true, JSON.stringify(gpCheckIn.body).slice(0, 300))
    const gpCheckOut = await gpAction({ action: 'join-whitelist-check', qq: '123123123' })
    check('分群网页能核对名单外的 QQ 号', gpCheckOut.body.joinWhitelist?.matched === false, JSON.stringify(gpCheckOut.body).slice(0, 300))
    const gpCheckBad = await gpAction({ action: 'join-whitelist-check', qq: 'abc' })
    check('分群网页核对时拒绝非法 QQ 号', gpCheckBad.body.ok === false, JSON.stringify(gpCheckBad.body).slice(0, 200))
  }

  // 复原设置
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: WL, outside: 'ignore' })
  await call('/qq-free/join-answer', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, question: '暗号', answer: '开门' })
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, url: WL })
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['joinRequest'] })
  for (const member of ['WLANSWER01', 'WLREJECT01', 'TARGET123456']) {
    await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: member })
  }

  // 合并转发：官方事件只有 <forward>，文字让 NapCat 展开后再按违规内容判断
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['contentFilter'] })
  const beforeForward = sent.length
  ws.emit({
    op: 0, s: 91, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-FORWARD1', content: '<forward id="FWD1"/>', group_openid: GROUP, mentions: [], author: { member_openid: 'TARGET123456', member_nickname: '目标', member_role: 'member' } },
  })
  await sleep(800)
  const forwardCalls = sent.slice(beforeForward)
  check('合并转发的文字用 NapCat 展开后仍然撤回广告', forwardCalls.some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-FORWARD1'))
    && forwardCalls.some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && String(item.body?.content ?? '').includes('广告')),
    JSON.stringify(forwardCalls.map((item) => ({ m: item.method, t: item.target, c: item.body?.content }))))

  // 普通聊天内容转发进来不能撤回：只撤「转发内容里确实违规」的
  napcatForwardText = '今晚吃什么，你定'
  const beforeInnocentForward = sent.length
  ws.emit({
    op: 0, s: 92, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-FORWARD2', content: '<forward id="FWD2"/>', timestamp: new Date().toISOString(), group_openid: GROUP, mentions: [], author: { member_openid: 'TARGET123456', member_nickname: '目标', member_role: 'member' } },
  })
  await sleep(700)
  const innocentCalls = sent.slice(beforeInnocentForward)
  check('转发里没有违规内容时不会撤回', !innocentCalls.some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-FORWARD2')),
    JSON.stringify(innocentCalls.map((item) => ({ m: item.method, t: item.target }))))

  // 刚才发过广告转发的人，再发一条纯表情：不能拿上一条转发的内容顶替
  const beforeSticker = sent.length
  ws.emit({
    op: 0, s: 93, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-STICKER1', content: '<emoji type="1"/>', timestamp: new Date().toISOString(), group_openid: GROUP, mentions: [], author: { member_openid: 'TARGET123456', member_nickname: '目标', member_role: 'member' } },
  })
  await sleep(500)
  check('普通表情消息不会被上一条转发记录连坐', !sent.slice(beforeSticker).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-STICKER1')))
  await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })

  // 官方撤回接口失败时，用 NapCat 兜底撤回
  await call('/qq-free/config', 'POST', { bannedWords: ['坏词'], moderationGroups: [GROUP], moderationEnabled: true })
  deleteFails = true
  const beforeNapcatRecall = sent.length
  ws.emit({
    op: 0, s: 96, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-NAPCAT-RECALL', content: '坏词测试', timestamp: new Date().toISOString(), group_openid: GROUP, mentions: [], author: { member_openid: 'TARGET123456', member_nickname: '目标', member_role: 'member' } },
  })
  await sleep(900)
  deleteFails = false
  check('官方撤回失败时用 NapCat 兜底撤回', sent.slice(beforeNapcatRecall).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-NAPCAT-RECALL'))
    && napcatFrames.some((frame) => frame.action === 'delete_msg'), JSON.stringify(napcatFrames.filter((frame) => frame.action === 'delete_msg')))

  // 官方事件没给引用 id：用 OneBot 只做识别（读这条「撤回」指令的 reply 段）
  const quotedAt = Math.floor(Date.now() / 1000)
  napcatExtraHistory = [{
    message_id: 'ONEBOT-QUOTED-1',
    sender: { user_id: 3998645939, nickname: '目标', role: 'member' },
    time: quotedAt,
    message: [{ type: 'text', data: { text: '要被撤回的内容' } }],
  }]
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: 1107324121, message_id: 9500,
    user_id: 3998645939, time: quotedAt,
    sender: { user_id: 3998645939, nickname: '目标', card: '目标', role: 'admin' },
    message: [{ type: 'reply', data: { id: 'ONEBOT-QUOTED-1' } }, { type: 'text', data: { text: ' 撤回' } }],
    raw_message: '[CQ:reply,id=ONEBOT-QUOTED-1] 撤回',
  })
  await sleep(120)
  const beforeOneBotIdentify = sent.length
  const beforeOneBotDeleteFrames = napcatFrames.filter((frame) => frame.action === 'delete_msg').length
  ws.emit({
    op: 0, s: 97, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-ONEBOT', content: '<qqbot-at-user id="BOT"/> 撤回', group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      // 官方只给索引（真实形态）：真 id 只能靠 OneBot 的 reply 段识别
      message_scene: { source: 'QUOTE', ext: ['msg_idx=REFIDX_SELF_1', 'ref_msg_idx=REFIDX_ONEBOT'] },
      author: { member_openid: 'ADMIN5', member_role: 'admin' },
    },
  })
  await sleep(900)
  const oneBotIdentifyReply = sent.slice(beforeOneBotIdentify).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-ONEBOT')
  const oneBotIdentifyText = String(oneBotIdentifyReply?.body?.content ?? '')
  check('官方不给引用 id 时用 OneBot 识别出被引用的那条并尝试撤回',
    napcatFrames.filter((frame) => frame.action === 'delete_msg').length > beforeOneBotDeleteFrames
    && napcatFrames.filter((frame) => frame.action === 'delete_msg').at(-1)?.params?.message_id === 'ONEBOT-QUOTED-1',
    JSON.stringify({ reply: oneBotIdentifyText, deletes: napcatFrames.filter((frame) => frame.action === 'delete_msg').slice(-2) }))
  // 机器人是普通成员：删别人发的消息会被 QQ 静默忽略（接口仍返回成功）
  // → 插件必须靠回查如实报失败，不能假称成功
  check('删别人的消息被静默忽略时不会假报成功',
    oneBotIdentifyText.includes('撤回失败') && oneBotIdentifyText.includes('回查消息仍在群里'),
    JSON.stringify(oneBotIdentifyText))

  // 真实生产形状：官方只给 ref_msg_idx(REFIDX_…) + msg_idx，OneBot 侧有对应的 reply 段
  // → 必须靠 OneBot 拿真 id 才能删（REFIDX 删不掉，msg_idx 更不能拿来删）
  // 官方只给索引时，靠 OneBot 识别真 id 并撤回；这里同时验证「回查确认」能识别静默忽略
  const liveSeconds = Math.floor(Date.now() / 1000)
  const liveQuotedId = '-416288382'
  napcatExtraHistory = [
    ...napcatExtraHistory,
    {
      message_id: liveQuotedId,
      sender: { user_id: 4011894872, nickname: '小星野', role: 'owner' },
      time: liveSeconds - 2,
      message: [{ type: 'text', data: { text: '扎啤' } }],
    },
  ]
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: 1107324121, message_id: 9600,
    user_id: 3998645939, time: liveSeconds,
    sender: { user_id: 3998645939, nickname: '目标', card: '目标', role: 'admin' },
    message: [{ type: 'reply', data: { id: liveQuotedId } }, { type: 'at', data: { qq: '4011894872' } }, { type: 'text', data: { text: ' 撤回' } }],
    raw_message: `[CQ:reply,id=${liveQuotedId}][CQ:at,qq=4011894872] 撤回`,
  })
  await sleep(120)
  const beforeLive = sent.length
  const beforeLiveDeletes = napcatFrames.filter((frame) => frame.action === 'delete_msg').length
  ws.emit({
    op: 0, s: 99, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-LIVE', content: '<qqbot-at-user id="BOT"/> 撤回',
      group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      timestamp: new Date(liveSeconds * 1000).toISOString(),
      message_scene: { source: 'QUOTE', ext: ['msg_idx=REFIDX_SELF_9', 'ref_msg_idx=REFIDX_A6Aq5GYMuAGg+wtI+PfPd6VhE5RsdBcJMiYBM6bELAYLwB4JZedYrk'] },
      author: { member_openid: 'ADMIN5', member_role: 'admin' },
    },
  })
  // 删除链路本身要验证：让夹具承认「这条是机器人自己的消息」，删除才会真的生效
  napcatOwnMessageIds.add(liveQuotedId)
  await sleep(900)
  const liveCalls = sent.slice(beforeLive)
  const liveReply = liveCalls.find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-LIVE')
  const liveDeletes = napcatFrames.filter((frame) => frame.action === 'delete_msg')
  check('生产形状（官方只给 REFIDX + msg_idx）也能撤回真消息',
    String(liveReply?.body?.content ?? '').includes('已撤回被引用的那条消息')
    && liveDeletes.length > beforeLiveDeletes
    && liveDeletes.at(-1)?.params?.message_id === '-416288382', JSON.stringify({ reply: liveReply?.body?.content, deletes: liveDeletes.slice(-2) }))
  check('撤回成功必须经过回查确认（历史里确实消失了）', napcatHistoryDeleted.has(liveQuotedId),
    JSON.stringify([...napcatHistoryDeleted]))
  check('生产形状下 REFIDX / msg_idx 都没被当成 id 去删',
    !liveCalls.some((item) => item.method === 'DELETE' && /REFIDX/.test(String(item.target ?? ''))),
    JSON.stringify(liveCalls.map((item) => ({ m: item.method, t: item.target }))))

  // 官方事件只给 ref_msg_idx：但被引用那条消息到达时，它自己的 msg_idx 已经缓存过
  // → 直接把 REFIDX 索引对回官方 d.id，走官方 DELETE（官方机器人是群管理员就能撤别人的消息）
  const indexQuotedAt = new Date().toISOString()
  ws.emit({
    op: 0, s: 100, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTED-INDEX-1', content: '要被撤回的原文甲', group_openid: GROUP, mentions: [],
      timestamp: indexQuotedAt,
      message_scene: { source: 'default', ext: ['msg_idx=REFIDX_QUOTED_A', 'auth_token=t'] },
      author: { member_openid: 'TARGET123456', member_nickname: '目标', member_role: 'member' },
    },
  })
  await sleep(150)
  const beforeIndexRecall = sent.length
  const beforeIndexDeletes = napcatFrames.filter((frame) => frame.action === 'delete_msg').length
  ws.emit({
    op: 0, s: 101, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-BY-INDEX', content: '<qqbot-at-user id="BOT"/> 撤回', group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      message_scene: { source: 'QUOTE', ext: ['msg_idx=REFIDX_SELF_A', 'ref_msg_idx=REFIDX_QUOTED_A'] },
      author: { member_openid: 'ADMIN5', member_role: 'admin' },
    },
  })
  await sleep(450)
  const indexCalls = sent.slice(beforeIndexRecall)
  const indexReply = indexCalls.find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-BY-INDEX')
  check('引用消息的 REFIDX 索引能对回官方消息 id，直接走官方接口撤回',
    indexCalls.some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-QUOTED-INDEX-1'))
    && String(indexReply?.body?.content ?? '').includes('已撤回被引用的那条消息')
    && napcatFrames.filter((frame) => frame.action === 'delete_msg').length === beforeIndexDeletes,
    JSON.stringify({ reply: indexReply?.body?.content, calls: indexCalls.map((item) => ({ m: item.method, t: item.target })) }))

  // 官方索引对不上（比如重启后索引缓存没了）：用 OneBot 读到的被引用消息文本/时间，在官方缓存里找回官方 id
  const textQuotedSeconds = Math.floor(Date.now() / 1000)
  ws.emit({
    op: 0, s: 102, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTED-TEXT-1', content: '按文本对上的原文乙', group_openid: GROUP, mentions: [],
      timestamp: new Date(textQuotedSeconds * 1000).toISOString(),
      author: { member_openid: 'TARGET123456', member_nickname: '目标', member_role: 'member' },
    },
  })
  await sleep(150)
  napcatExtraHistory = [
    ...napcatExtraHistory,
    {
      message_id: 'ONEBOT-TEXT-QUOTED-1',
      sender: { user_id: 3998645939, nickname: '目标', role: 'member' },
      time: textQuotedSeconds,
      message: [{ type: 'text', data: { text: '按文本对上的原文乙' } }],
    },
  ]
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: 1107324121, message_id: 9700,
    user_id: 3998645939, time: textQuotedSeconds,
    sender: { user_id: 3998645939, nickname: '目标', card: '目标', role: 'admin' },
    message: [{ type: 'reply', data: { id: 'ONEBOT-TEXT-QUOTED-1' } }, { type: 'text', data: { text: ' 撤回' } }],
    raw_message: '[CQ:reply,id=ONEBOT-TEXT-QUOTED-1] 撤回',
  })
  await sleep(150)
  const beforeTextRecall = sent.length
  const beforeTextDeletes = napcatFrames.filter((frame) => frame.action === 'delete_msg').length
  ws.emit({
    op: 0, s: 103, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-BY-TEXT', content: '<qqbot-at-user id="BOT"/> 撤回', group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      message_scene: { source: 'QUOTE', ext: ['msg_idx=REFIDX_SELF_B', 'ref_msg_idx=REFIDX_MISSING_B'] },
      author: { member_openid: 'ADMIN5', member_role: 'admin' },
    },
  })
  await sleep(500)
  const textCalls = sent.slice(beforeTextRecall)
  const textReply = textCalls.find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-BY-TEXT')
  check('官方索引对不上时，用 OneBot 的文本+时间对回官方 id 再走官方接口',
    textCalls.some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-QUOTED-TEXT-1'))
    && String(textReply?.body?.content ?? '').includes('已撤回被引用的那条消息')
    && napcatFrames.filter((frame) => frame.action === 'delete_msg').length === beforeTextDeletes,
    JSON.stringify({ reply: textReply?.body?.content, calls: textCalls.map((item) => ({ m: item.method, t: item.target })) }))

  // 机器人自己发的消息：发送响应里的 ext_info.ref_idx 也登记进缓存，引用它 + 撤回同样能对上官方 id
  const beforeOwn = sent.length
  ws.emit({
    op: 0, s: 104, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-OWN-STATUS', content: '<qqbot-at-user id="BOT"/> 状态', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ADMIN5', member_role: 'admin' } },
  })
  await sleep(500)
  const ownReplyItem = sent.slice(beforeOwn).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-OWN-STATUS')
  const ownMessageId = ownReplyItem ? `MSG-${sent.indexOf(ownReplyItem) + 1}` : ''
  const beforeOwnRecall = sent.length
  ws.emit({
    op: 0, s: 105, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-OWN', content: '<qqbot-at-user id="BOT"/> 撤回', group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      message_scene: { source: 'QUOTE', ext: ['msg_idx=REFIDX_SELF_OWN', `ref_msg_idx=REFIDX-${ownMessageId}==`] },
      author: { member_openid: 'ADMIN5', member_role: 'admin' },
    },
  })
  await sleep(450)
  const ownCalls = sent.slice(beforeOwnRecall)
  const ownRecallReply = ownCalls.find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-OWN')
  check('引用机器人自己发的消息也能对回官方 id 并撤回',
    ownMessageId.length > 0
    && ownCalls.some((item) => item.method === 'DELETE' && item.target.includes(`/messages/${ownMessageId}`))
    && String(ownRecallReply?.body?.content ?? '').includes('已撤回被引用的那条消息'),
    JSON.stringify({ ownMessageId, reply: ownRecallReply?.body?.content, calls: ownCalls.map((item) => ({ m: item.method, t: item.target })) }))

  // 撤回失败时的回复固定格式：平台限制写在括号里，失败原因由机器人自己获取后填上
  const FAIL_GROUP = 'FAILGROUP000001'
  ws.emit({
    op: 0, s: 106, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-FAIL-SEEN', content: '路过', group_openid: FAIL_GROUP, group_name: '失败测群', mentions: [], author: { member_openid: 'ANY3', member_role: 'member' } },
  })
  await sleep(150)
  const beforeFail = sent.length
  ws.emit({
    op: 0, s: 107, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-FAIL', content: '<qqbot-at-user id="BOT"/> 撤回', group_openid: FAIL_GROUP, mentions: [{ bot: true, is_you: true }],
      message_scene: { source: 'QUOTE', ext: ['msg_idx=REFIDX_SELF_F', 'ref_msg_idx=REFIDX_MISSING_F'] },
      author: { member_openid: 'ADMIN5', member_role: 'admin' },
    },
  })
  await sleep(450)
  const failReply = sent.slice(beforeFail).find((item) => item.target.endsWith(`/v2/groups/${FAIL_GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-FAIL')
  const failText = String(failReply?.body?.content ?? '')
  check('撤回失败回复用固定提示 + 机器人自己获取的失败原因',
    failText.startsWith('撤回失败（仅可撤回 2 分钟内的消息；撤回他人消息需要机器人有管理员权限）失败原因：')
    && failText.includes('没找到被引用消息的官方消息 id')
    && /OneBot：/.test(failText),
    JSON.stringify(failText))

  // 防误删：OneBot 里只有「很久以前的撤回指令」时，不能拿它去删（会删掉别人上一条被引用的消息）
  // 用一个独立的群，避免和前几条用例留下的新鲜引用记录互相干扰
  ws.emit({
    op: 0, s: 15, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-STALE-SEEN', content: '路过', group_openid: STALE_GROUP, group_name: '过期测群', mentions: [], author: { member_openid: 'ANY1', member_role: 'member' } },
  })
  await sleep(150)
  const staleSeconds = Math.floor(Date.now() / 1000) - 3600
  napcatExtraHistory = [
    {
      message_id: 'STALE-QUOTED-1',
      sender: { user_id: 3998645939, nickname: '目标', role: 'member' },
      time: staleSeconds,
      message: [{ type: 'text', data: { text: '一小时前的内容' } }],
    },
  ]
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: STALE_NAPCAT_GID, message_id: 9400,
    user_id: 3998645939, time: staleSeconds,
    sender: { user_id: 3998645939, nickname: '目标', card: '目标', role: 'admin' },
    message: [{ type: 'reply', data: { id: 'STALE-QUOTED-1' } }, { type: 'text', data: { text: ' 撤回' } }],
    raw_message: '[CQ:reply,id=STALE-QUOTED-1] 撤回',
  })
  await sleep(120)
  const beforeStale = sent.length
  const beforeStaleDeletes = napcatFrames.filter((frame) => frame.action === 'delete_msg').length
  ws.emit({
    op: 0, s: 98, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-STALE', content: '<qqbot-at-user id="BOT"/> 撤回', group_openid: STALE_GROUP, mentions: [{ bot: true, is_you: true }],
      message_scene: { source: 'QUOTE', ext: ['msg_idx=STALE-SELF', 'ref_msg_idx=REFIDX_STALE'] },
      author: { member_openid: 'ADMIN5', member_role: 'admin' },
    },
  })
  await sleep(700)
  const staleReply = sent.slice(beforeStale).find((item) => item.target.endsWith(`/v2/groups/${STALE_GROUP}/messages`))
  check('OneBot 里只有过期的引用消息时不会误删', !sent.slice(beforeStale).some((item) => item.method === 'DELETE' && item.target.includes('/messages/STALE-QUOTED-1'))
    && napcatFrames.filter((frame) => frame.action === 'delete_msg').length === beforeStaleDeletes
    && String(staleReply?.body?.content ?? '').includes('撤回失败'), JSON.stringify(staleReply?.body))

  // ── 群信息：OneBot 登录的 QQ 刚被拉进新群时，群列表缓存不能把「群号 / 建群时间 / 群成员」卡成未匹配 ──
  {
    const DELAY_GROUP = 'DELAYGROUP000001'
    const DELAY_NAPCAT_GID = 1760000002
    ws.emit({
      op: 0, s: 17, t: 'GROUP_MESSAGE_CREATE',
      d: { id: 'EV-DELAY-SEEN', content: '路过', group_openid: DELAY_GROUP, group_name: '延迟测群', mentions: [], author: { member_openid: 'ANY2', member_role: 'member' } },
    })
    await sleep(250)
    const delayQuery = (groupOpenid) => httpCall(`${remoteBase}/api/groupInfo`, {
      method: 'POST',
      headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
      body: { groupOpenid },
    })
    const delayUnmatched = await delayQuery(DELAY_GROUP)
    check('OneBot 账号还没进群时「群信息」明确提示未匹配',
      delayUnmatched.status === 200 && String(delayUnmatched.json().text ?? '').includes('QQ 群号：未匹配'),
      String(delayUnmatched.json().text ?? '').slice(0, 300))
    // 模拟 OneBot 登录的 QQ 被拉进这个群（群列表变了 + group_increase 通知）
    napcatGroupListExtra.push({ group_id: DELAY_NAPCAT_GID, group_name: '延迟测群' })
    napcatSocket.emit({
      post_type: 'notice', notice_type: 'group_increase', group_id: DELAY_NAPCAT_GID,
      user_id: 3645411938, operator_id: 3645411938, time: Math.floor(Date.now() / 1000),
    })
    await sleep(700)
    const delayMatched = await delayQuery(DELAY_GROUP)
    const delayMatchedText = String(delayMatched.json().text ?? '')
    check('OneBot 账号进群后「群信息」自动补上 QQ 群号（不再卡在未匹配）',
      delayMatched.status === 200 && delayMatchedText.includes(`QQ 群号：${DELAY_NAPCAT_GID}`),
      delayMatchedText.slice(0, 300))
  }

  // ── 撤回复述：本人撤回才复述；他人撤回 / 违规广告只提示，不复述内容 ──────────────
  // 先把群功能里的「撤回复述」打开
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['recall'] })
  const recallNow = Math.floor(Date.now() / 1000)
  // ① 本人撤回普通消息 → 复述内容
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: 1107324121, message_id: 'RECALL-OWN-1',
    user_id: 3998645939, time: recallNow,
    sender: { user_id: 3998645939, nickname: '目标', card: '目标', role: 'member' },
    message: [{ type: 'text', data: { text: '今天晚饭吃什么' } }],
    raw_message: '今天晚饭吃什么',
  })
  await sleep(120)
  const beforeRecallOwn = sent.length
  napcatSocket.emit({
    post_type: 'notice', notice_type: 'group_recall', group_id: 1107324121,
    user_id: 3998645939, operator_id: 3998645939, message_id: 'RECALL-OWN-1',
  })
  await sleep(350)
  const recallOwnMsg = sent.slice(beforeRecallOwn).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const recallOwnText = String(recallOwnMsg?.body?.content ?? recallOwnMsg?.body?.markdown?.content ?? '')
  check('本人撤回普通消息 → 正常复述内容', recallOwnText.includes('对方已撤回') && recallOwnText.includes('今天晚饭吃什么'),
    JSON.stringify(recallOwnText))

  // ② 管理员撤回别人的消息 → 完全不管（不复述、也不提示）
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: 1107324121, message_id: 'RECALL-OTHER-1',
    user_id: 3998645939, time: recallNow,
    sender: { user_id: 3998645939, nickname: '目标', card: '目标', role: 'member' },
    message: [{ type: 'text', data: { text: '这句话会被管理员撤掉' } }],
    raw_message: '这句话会被管理员撤掉',
  })
  await sleep(120)
  const beforeRecallOther = sent.length
  napcatSocket.emit({
    post_type: 'notice', notice_type: 'group_recall', group_id: 1107324121,
    user_id: 3998645939, operator_id: 3888888888, message_id: 'RECALL-OTHER-1',
  })
  await sleep(350)
  const recallOtherReplies = sent.slice(beforeRecallOther).filter((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  check('他人撤回（撤回别人消息）→ 群里完全没反应', recallOtherReplies.length === 0,
    JSON.stringify(recallOtherReplies.map((item) => item.body?.content)))
  check('他人撤回 → 不复述原文', !recallOtherReplies.some((item) => String(item.body?.content ?? '').includes('这句话会被管理员撤掉')),
    JSON.stringify(recallOtherReplies.map((item) => item.body?.content)))

  // ③ 本人撤回广告/违规内容 → 只提示，不复述原文
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: 1107324121, message_id: 'RECALL-AD-1',
    user_id: 3998645939, time: recallNow,
    sender: { user_id: 3998645939, nickname: '目标', card: '目标', role: 'member' },
    message: [{ type: 'text', data: { text: '兼职赚钱 日赚三百 加群了解 客服微信联系' } }],
    raw_message: '兼职赚钱 日赚三百 加群了解 客服微信联系',
  })
  await sleep(120)
  const beforeRecallAd = sent.length
  napcatSocket.emit({
    post_type: 'notice', notice_type: 'group_recall', group_id: 1107324121,
    user_id: 3998645939, operator_id: 3998645939, message_id: 'RECALL-AD-1',
  })
  await sleep(350)
  const recallAdMsg = sent.slice(beforeRecallAd).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const recallAdText = String(recallAdMsg?.body?.content ?? recallAdMsg?.body?.markdown?.content ?? '')
  check('本人撤回广告内容 → 只提示，不复述原文', recallAdText.includes('有消息被撤回') && !recallAdText.includes('日赚三百'),
    JSON.stringify(recallAdText))
  check('广告撤回复述提示里说明了原因', /违规|广告/.test(recallAdText), JSON.stringify(recallAdText))

  // ④ 本人撤回带链接的消息 → 只提示，不复述
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: 1107324121, message_id: 'RECALL-LINK-1',
    user_id: 3998645939, time: recallNow,
    sender: { user_id: 3998645939, nickname: '目标', card: '目标', role: 'member' },
    message: [{ type: 'text', data: { text: '看这个 https://example.com/abc' } }],
    raw_message: '看这个 https://example.com/abc',
  })
  await sleep(120)
  const beforeRecallLink = sent.length
  napcatSocket.emit({
    post_type: 'notice', notice_type: 'group_recall', group_id: 1107324121,
    user_id: 3998645939, operator_id: 3998645939, message_id: 'RECALL-LINK-1',
  })
  await sleep(350)
  const recallLinkMsg = sent.slice(beforeRecallLink).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const recallLinkText = String(recallLinkMsg?.body?.content ?? recallLinkMsg?.body?.markdown?.content ?? '')
  check('本人撤回链接消息 → 只提示，不复述链接', recallLinkText.includes('有消息被撤回') && !recallLinkText.includes('example.com'),
    JSON.stringify(recallLinkText))

  // ⑤ 群主 / 管理员 / 主人撤回自己的消息 → 完全不管（不复述，也不提示）
  const silenceCases = [
    { id: 'RECALL-OWNER-1', role: 'owner', uid: 3888000001, label: '群主' },
    { id: 'RECALL-ADMIN-1', role: 'admin', uid: 3888000002, label: '管理员' },
  ]
  for (const item of silenceCases) {
    napcatSocket.emit({
      post_type: 'message', message_type: 'group', group_id: 1107324121, message_id: item.id,
      user_id: item.uid, time: recallNow,
      sender: { user_id: item.uid, nickname: `${item.label}甲`, card: `${item.label}甲`, role: item.role },
      message: [{ type: 'text', data: { text: `${item.label}说的一句话` } }],
      raw_message: `${item.label}说的一句话`,
    })
    await sleep(120)
    const beforeSilence = sent.length
    napcatSocket.emit({
      post_type: 'notice', notice_type: 'group_recall', group_id: 1107324121,
      user_id: item.uid, operator_id: item.uid, message_id: item.id,
    })
    await sleep(350)
    const afterSilence = sent.slice(beforeSilence).filter((entry) => entry.target.endsWith(`/v2/groups/${GROUP}/messages`))
    check(`${item.label}撤回自己的消息 → 群里完全没反应`, afterSilence.length === 0,
      JSON.stringify(afterSilence.map((entry) => entry.body?.content)))
  }
  // 主人（ownerOpenid 对的人，群里只是普通成员）撤回自己的消息 → 同样完全没反应
  // 已停止加载群成员：这里先让该成员发一条 OneBot 消息，靠「消息内容 + 时间」把 openid 绑到 QQ 号
  const OWNER_QQ = '3888000003'
  const OWNER_OPENID = 'OWNEROPENID0003'
  const ownerSeedSeconds = Math.floor(Date.now() / 1000)
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: 1107324121, message_id: 'OWNER-SEED-1',
    user_id: Number(OWNER_QQ), time: ownerSeedSeconds,
    sender: { user_id: Number(OWNER_QQ), nickname: '主人本人', card: '主人本人', role: 'member' },
    message: [{ type: 'text', data: { text: '主人绑号种子消息' } }],
    raw_message: '主人绑号种子消息',
  })
  await sleep(120)
  ws.emit({
    op: 0, s: 301, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-OWNER-SEED', content: '主人绑号种子消息', group_openid: GROUP, mentions: [],
      timestamp: new Date(ownerSeedSeconds * 1000).toISOString(),
      author: { member_openid: OWNER_OPENID, member_nickname: '主人本人', member_role: 'member' },
    },
  })
  await sleep(400)
  await call('/qq-free/owner', 'POST', { ownerOpenid: OWNER_OPENID })
  const ownerMapped = (await call('/qq-free/state')).body.members.find((item) => item.openid === OWNER_OPENID)
  check('主人身份已写入成员记录（openid + QQ号）', ownerMapped !== undefined && String(ownerMapped.qq) === OWNER_QQ,
    JSON.stringify(ownerMapped))
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: 1107324121, message_id: 'RECALL-MASTER-1',
    user_id: Number(OWNER_QQ), time: recallNow,
    sender: { user_id: Number(OWNER_QQ), nickname: '主人本人', card: '主人本人', role: 'member' },
    message: [{ type: 'text', data: { text: '主人发的一句话' } }],
    raw_message: '主人发的一句话',
  })
  await sleep(120)
  const beforeMaster = sent.length
  napcatSocket.emit({
    post_type: 'notice', notice_type: 'group_recall', group_id: 1107324121,
    user_id: Number(OWNER_QQ), operator_id: Number(OWNER_QQ), message_id: 'RECALL-MASTER-1',
  })
  await sleep(350)
  const masterReplies = sent.slice(beforeMaster).filter((entry) => entry.target.endsWith(`/v2/groups/${GROUP}/messages`))
  check('主人撤回自己的消息 → 群里完全没反应', masterReplies.length === 0,
    JSON.stringify(masterReplies.map((entry) => entry.body?.content)))
  await call('/qq-free/owner', 'POST', { ownerOpenid: '' })

  await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })

  // 沉默清理的等级用 NapCat 识别：NapCat 本群等级 Lv 3 > 阈值 1，不会被当成「低等级」误踢
  await call('/qq-free/config', 'POST', {
    inactiveCleanupEnabled: true, inactiveCleanupGroups: [GROUP], inactiveCleanupMode: 'daily',
    inactiveCleanupTime: '03:00', inactiveCleanupDays: 1, inactiveCleanupMaxLevel: 1,
  })
  const beforeCleanup = sent.length
  await call('/qq-free/inactive-cleanup', 'POST', { action: 'run' })
  const cleanupRemoves = sent.slice(beforeCleanup)
    .filter((item) => item.method === 'POST' && item.target.includes('/batch_remove_members'))
  const cleanupRemovedIds = cleanupRemoves.flatMap((item) => item.body?.member_openids ?? [])
  const cleanupResult = (await call('/qq-free/state')).body.lastCleanup
  check('沉默清理用 NapCat 的本群等级判断，Lv3 的人不会被低等级清理误踢', !cleanupRemovedIds.includes('TARGET123456'),
    JSON.stringify({ cleanupRemovedIds, cleanupResult }))
  await call('/qq-free/config', 'POST', { inactiveCleanupEnabled: false, inactiveCleanupGroups: [] })

  // 2026-12-11 官方新增的 4 类机器人状态事件：只更新缓存 + 写运行日志
  ws.emit({ op: 0, s: 120, t: 'GROUP_MEMBER_ROLE_CHANGE', d: { group_openid: GROUP, member_openid: 'BOTOPENID', op_member_openid: 'OWNER1', member_role: 'admin', previous_member_role: 'member', admin_permissions: [{ permission: 'recall_others_message', group_authorized: true }] } })
  ws.emit({ op: 0, s: 121, t: 'GROUP_BOT_PERMISSION_CHANGE', d: { group_openid: GROUP, bot_openid: 'BOTOPENID', op_member_openid: 'OWNER1', changes: [{ permission: 'recall_others_message', enabled: false }] } })
  ws.emit({ op: 0, s: 122, t: 'GROUP_BOT_PROACTIVE_MSG_CHANGE', d: { group_openid: GROUP, bot_openid: 'BOTOPENID', op_member_openid: 'OWNER1', allow_proactive_msg: false, previous_allow_proactive_msg: true } })
  ws.emit({ op: 0, s: 123, t: 'GROUP_BOT_RECV_SCOPE_CHANGE', d: { group_openid: GROUP, bot_openid: 'BOTOPENID', op_member_openid: 'OWNER1', recv_msg_setting: 'only_mention', previous_recv_msg_setting: 'all' } })
  await sleep(200)
  const botStateAfterEvents = (await call('/qq-free/state')).body.botStates?.[GROUP]
  check('机器人状态事件更新缓存（角色 / 权限 / 主动消息 / 接收范围）',
    botStateAfterEvents?.role === 'admin'
    && botStateAfterEvents?.allowProactiveMsg === false
    && botStateAfterEvents?.recvScope === 'only_mention'
    && Array.isArray(botStateAfterEvents?.adminPermissions)
    && botStateAfterEvents.adminPermissions.some((item) => item.permission === 'recall_others_message' && item.group_authorized === false),
    JSON.stringify(botStateAfterEvents))
  clearInterval(napcatPump)
}
result = await call('/qq-free/config', 'POST', { napcatSyncEnabled: false })

result = await call('/qq-free/group-pages', 'POST', { action: 'save', groupOpenid: GROUP, say: false, expiresAt: '' })
const groupToken = result.body.state?.groupPages?.[0]?.token
check('生成分群网页', result.status === 200 && typeof groupToken === 'string' && groupToken.length === 6)
const groupPageUrl = result.body.state?.groupPages?.[0]?.url
check('分群网页链接是固定公网地址（不是相对路径）', groupPageUrl === `${fixedBase}/g/${groupToken}`, groupPageUrl)
// 群友只打开公网首页，输入分群网页密码就直接跳到对应分群网页（?token= 也走同样的 302）
const gpRootRedirect = await httpCall(`${remoteBase}/?token=${encodeURIComponent(groupToken)}`)
check('首页输分群 token 会 302 跳到对应分群网页', gpRootRedirect.status === 302
  && gpRootRedirect.headers.location === `/g/${groupToken}`, `${gpRootRedirect.status} ${gpRootRedirect.headers.location}`)
const gpRootPage = await httpCall(`${remoteBase}/?token=test12`)
check('首页输控制台 token 照旧打开完整控制台', gpRootPage.status === 200
  && gpRootPage.text.includes('QQ机器人控制台'), String(gpRootPage.status))
check('登录卡片提示可输入分群网页 token', (await httpCall(`${remoteBase}/`)).text.includes('会直接跳到对应的分群网页'))
// 主网页也能创建该群的分群网页链接，并直接按「开启」保存群功能
const remotePageSave = await httpCall(`${remoteBase}/api/groupPages`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { action: 'save', groupOpenid: GROUP, say: false, joinApprove: true, memberManage: true, settings: true },
})
check('主网页可创建分群网页链接', remotePageSave.status === 200
  && (remotePageSave.json().state?.groupPages || []).some((item) => item.groupOpenid === GROUP && String(item.url || '').startsWith(fixedBase)),
  JSON.stringify((remotePageSave.json().state?.groupPages || []).slice(0, 2)))
const remoteFeatureSave = await httpCall(`${remoteBase}/api/groupBlock`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { action: 'save', groupOpenid: GROUP, enabled: ['chat'] },
})
const remoteFeatureState = (remoteFeatureSave.json().state?.groupFeatureStates || []).find((item) => item.groupOpenid === GROUP)
check('主网页可开启群功能并显示已开启列表', remoteFeatureSave.status === 200
  && remoteFeatureState?.enabled?.length === 1
  && remoteFeatureState?.enabled?.includes('chat'), JSON.stringify(remoteFeatureState))
check('主网页有群功能开关与创建链接入口', (await httpCall(`${remoteBase}/`)).text.includes('id="featureGroup"')
  && (await httpCall(`${remoteBase}/`)).text.includes('id="featureSave"')
  && (await httpCall(`${remoteBase}/`)).text.includes('id="groupFeatureList"'))
// 群管理改成常开：功能开关列表里不再出现，后台也不显示
const featureListBody = (await call('/qq-free/group-blocks', 'POST', { action: 'list' })).body
check('群功能开关列表里没有「群管理」（常开、后台不显示）', Array.isArray(featureListBody.features)
  && !featureListBody.features.includes('commands'), JSON.stringify(featureListBody.features))
check('面板与分群网页的 feature-blocks 列表也没有「群管理」', !(await call('/qq-free/feature-blocks', 'POST', { action: 'list' })).body.features.includes('commands'))
const commandsSaveTry = await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['commands'] })
const commandsBlockEntry = commandsSaveTry.body.state.groupBlocks.find((item) => item.groupOpenid === GROUP)
check('保存时 commands 被过滤掉，不会被当成可关功能', !(commandsBlockEntry?.features ?? []).includes('commands')
  && !(commandsBlockEntry?.enabled ?? []).includes('commands'), JSON.stringify(commandsBlockEntry))
// 这条测试把该群切成了「全部关闭」状态，恢复成不限制，别影响后面的成员记录用例
await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })
check('面板不再显示「群管理命令」开关', !(await httpCall(`${remoteBase}/`)).text.includes('群管理命令'))
check('分群网页不再显示「群管理命令」开关', !(await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('群管理命令'))
check('分群网页说明获取信息始终开启', (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('始终开启'))
// 状态功能：常开、不可关闭、不在分群网页出现
check('分群网页没有「状态」开关（常开能力不出现）', !(await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('id="statusOn"'))
check('群功能列表里没有「状态」（常开）', !featureListBody.features.includes('status'))
{
  // 群里 @机器人 /状态 → 返回 OneBot 状态
  const beforeStatus = sent.length
  ws.emit({
    op: 0, s: 302, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-STATUS-1', content: '<qqbot-at-user id="BOT"/> /状态', group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      message_scene: { source: 'default', ext: ['msg_idx=REFIDX_EVSTATUS1==', 'auth_token=t'] },
      author: { member_openid: 'NORMALUSER1', member_role: 'member' },
    },
  })
  await sleep(250)
  const statusReply = sent.slice(beforeStatus).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-STATUS-1')
  const statusText = String(statusReply?.body?.content ?? statusReply?.body?.markdown?.content ?? '')
  check('群里 @机器人 /状态 返回 OneBot 状态', statusText.includes('OneBot') && /连接/.test(statusText),
    JSON.stringify(statusText.slice(0, 200)))
  check('状态回复引用原消息', statusReply?.body?.message_reference?.message_id === 'REFIDX_EVSTATUS1==',
    JSON.stringify(statusReply?.body))
  // 全部屏蔽时状态依然可用
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, all: true, features: [] })
  const beforeStatusBlocked = sent.length
  ws.emit({
    op: 0, s: 303, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-STATUS-2', content: '<qqbot-at-user id="BOT"/> 状态', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'NORMALUSER1', member_role: 'member' } },
  })
  await sleep(250)
  const blockedStatusReply = sent.slice(beforeStatusBlocked).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-STATUS-2')
  const blockedStatusText = String(blockedStatusReply?.body?.content ?? blockedStatusReply?.body?.markdown?.content ?? '')
  check('群全部屏蔽时 /状态 仍然可用', blockedStatusText.includes('OneBot'),
    JSON.stringify(blockedStatusText.slice(0, 160)))
  await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })
  // 主网页能读到 OneBot 状态
  const mainState = (await call('/qq-free/state')).body
  check('主网页状态里有 OneBot 连接信息', mainState.oneBotStatus !== undefined
    && typeof mainState.oneBotStatus.connected === 'boolean'
    && String(mainState.oneBotStatus.text ?? '').includes('OneBot'),
    JSON.stringify(mainState.oneBotStatus).slice(0, 200))
}

// 自主发言：配了图就把图和文字合成一条发；不配图按默认纯文字；都不引用任何消息
{
  await call('/qq-free/config', 'POST', { dailyLimit: 200 })
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['auto', 'chat'] })
  // ① 不配图 → 纯文字、不带引用
  await call('/qq-free/auto', 'POST', { targetId: `group:${GROUP}`, topics: '', imageUrl: '' })
  const beforeAutoPlain = sent.length
  const autoPlain = await call('/qq-free/auto', 'POST', { runNow: true })
  const plainCalls = sent.slice(beforeAutoPlain).filter((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  check('自主发言（无图）发纯文字', autoPlain.status === 200 && plainCalls.length >= 1
    && plainCalls.every((item) => item.body?.msg_type === 0 || item.body?.msg_type === undefined),
    JSON.stringify({ status: autoPlain.status, types: plainCalls.map((item) => item.body?.msg_type) }))
  check('自主发言不引用任何消息', plainCalls.every((item) => item.body?.msg_id === undefined),
    JSON.stringify(plainCalls.map((item) => item.body?.msg_id)))
  // ② 配图 → 图文合成一条 Markdown
  await call('/qq-free/auto', 'POST', { targetId: `group:${GROUP}`, imageUrl: 'https://example.com/auto.png' })
  const beforeAutoImage = sent.length
  const autoImage = await call('/qq-free/auto', 'POST', { runNow: true })
  const imageCalls = sent.slice(beforeAutoImage).filter((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const imageMarkdown = String(imageCalls[0]?.body?.markdown?.content ?? '')
  check('自主发言（带图）图文合成一条', autoImage.status === 200 && imageCalls.length === 1
    && imageCalls[0]?.body?.msg_type === 2
    && /!\[[^\]]*\]\(https:\/\/example\.com\/auto\.png\)/.test(imageMarkdown),
    JSON.stringify({ status: autoImage.status, count: imageCalls.length, md: imageMarkdown.slice(0, 160) }))
  check('自主发言带图时也不引用消息', imageCalls.every((item) => item.body?.msg_id === undefined),
    JSON.stringify(imageCalls.map((item) => item.body?.msg_id)))
  await call('/qq-free/auto', 'POST', { imageUrl: '' })
  await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })
  await call('/qq-free/config', 'POST', { dailyLimit: 10 })
}
const gpState = await httpCall(`${remoteBase}/gapi/state?token=${encodeURIComponent(groupToken)}`)
check('分群网页状态可读', gpState.status === 200 && gpState.json().permissions?.say === false)
// 不再自动调用成员接口：打开分群网页不会自动同步（等用户手动点）
ws.emit({ op: 0, s: 71, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-GHOST', content: '路过', group_openid: GROUP, mentions: [], author: { member_openid: 'GHOSTLEFT01', member_nickname: '已退群的人', member_role: 'member' } } })
await sleep(120)
const gpOverview = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('分群网页可读完整管理数据', gpOverview.status === 200 && gpOverview.json().ok === true && Array.isArray(gpOverview.json().features))
check('打开分群网页不再自动调用成员接口', (gpOverview.json().members || []).some((member) => member.openid === 'GHOSTLEFT01'), JSON.stringify((gpOverview.json().members || []).slice(0, 4)))
check('未手动同步时没有同步记录', gpOverview.json().memberSync === null, JSON.stringify(gpOverview.json().memberSync))
// @ 群成员数据改为点击后再拉取
const gpMembersList = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'members-list' },
})
check('分群网页点击后才拉取群成员', gpMembersList.status === 200
  && (gpMembersList.json().members || []).some((member) => member.openid === 'ASKER1' && String(member.name || '').length > 0),
  JSON.stringify((gpMembersList.json().members || []).slice(0, 3)))
const gpPageHtml = await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)
check('分群网页有 @ 成员搜索框和同步按钮', gpPageHtml.status === 200 && gpPageHtml.text.includes('id="mention"') && gpPageHtml.text.includes('id="memberSearch"') && gpPageHtml.text.includes('同步群成员'))
check('网页用 no-cache 校验，升级后刷新即生效', gpPageHtml.headers['cache-control'] === 'no-cache', String(gpPageHtml.headers['cache-control']))
check('分群网页返回可 @ 的成员列表', (gpOverview.json().members || []).some((member) => member.openid === 'ASKER1' && String(member.name || '').length > 0), JSON.stringify((gpOverview.json().members || []).slice(0, 3)))
const gpMembersSync = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'members-sync' },
})
check('分群网页可同步群成员', gpMembersSync.status === 200 && gpMembersSync.json().synced === 3, JSON.stringify(gpMembersSync.json()))
const syncedMembers = (await call('/qq-free/state')).body.members.filter((member) => member.groupOpenid === GROUP)
check('同步后补齐 QQ 真实成员', syncedMembers.some((member) => member.openid === 'NEWSYNC01'))
check('同步后清理已退群成员', !syncedMembers.some((member) => member.openid === 'BLANKNAME000123'))
const remoteMembersSync = await httpCall(`${remoteBase}/api/membersSync`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' }, body: { groupOpenid: GROUP },
})
check('主网页可同步群成员', remoteMembersSync.status === 200 && remoteMembersSync.json().synced === 3, JSON.stringify(remoteMembersSync.json()))
membersDenied = true
const deniedSync = await httpCall(`${remoteBase}/api/membersSync`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' }, body: { groupOpenid: GROUP },
})
membersDenied = false
check('没有成员接口权限时给出明确提示', deniedSync.status === 400 && /接口权限/.test(String(deniedSync.json().error ?? '')), JSON.stringify(deniedSync.json()))
const forgetMember = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'member-forget', memberOpenid: 'NEWSYNC01' },
})
check('分群网页可手动移除本地成员记录', forgetMember.status === 200 && forgetMember.json().removed === 1
  && !(await call('/qq-free/state')).body.members.some((member) => member.groupOpenid === GROUP && member.openid === 'NEWSYNC01'), JSON.stringify(forgetMember.json()))
// DSH 面板：新增「同步群成员」路由；自动同步没权限时只标记状态，不弹错误
const autoDenied = await call('/qq-free/members-sync', 'POST', { groupOpenid: GROUP, auto: true })
const deniedMemberSync = (await call('/qq-free/state')).body.memberSync?.[GROUP] ?? null
check('无成员接口权限时自动同步只标记不报错', autoDenied.status === 200 && autoDenied.body.denied === true && deniedMemberSync?.denied === true, JSON.stringify(autoDenied.body))
check('成员同步状态透出到面板与网页', deniedMemberSync !== null && typeof deniedMemberSync.error === 'string' && /接口权限|11253/.test(deniedMemberSync.error), JSON.stringify(deniedMemberSync))
const panelSync = await call('/qq-free/members-sync', 'POST', { groupOpenid: GROUP })
check('面板可同步群成员', panelSync.status === 200 && panelSync.body.synced === 3, JSON.stringify(panelSync.body).slice(0, 200))

// 分群网页公告：面板/主网页发布 → 分群网页 overview 展示 → 停用/删除后消失
const paAdd = await call('/qq-free/page-announcements', 'POST', { action: 'add', text: '分群网页公告测试', mode: 'once', groups: [GROUP] })
check('发布分群网页公告', paAdd.status === 200 && paAdd.body.state.pageAnnouncements.length === 1 && paAdd.body.state.pageAnnouncements[0].mode === 'once')
check('分群网页页面有公告容器', (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('id="announcements"'))

// 违禁词处罚次数：分群网页只显示，不能修改
check('分群网页展示处罚次数', (await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)).json().moderationPolicy?.muteAfter === 2
  && (await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)).json().moderationPolicy?.kickAfter === 3
  && (await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)).json().moderationPolicy?.muteMinutes === 5)
check('分群网页有处罚次数的只读展示位', (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('id="modPolicy"'))
const gpModEdit = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'moderation-save', muteAfter: 1, kickAfter: 2 },
})
check('分群网页不能修改处罚次数', gpModEdit.status === 400 && /未知操作/.test(String(gpModEdit.json().error)), JSON.stringify(gpModEdit.json()))
const paOverview = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('分群网页能读到公告', (paOverview.json().pageAnnouncements || []).some((item) => item.text === '分群网页公告测试'))
const paOther = await call('/qq-free/page-announcements', 'POST', { action: 'add', text: '别的群的公告', mode: 'always', groups: ['OTHERGROUPOPENID1'] })
const paScoped = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('公告可以只投放到指定群', paOther.status === 200 && !(paScoped.json().pageAnnouncements || []).some((item) => item.text === '别的群的公告'))
const paToggle = await call('/qq-free/page-announcements', 'POST', { action: 'toggle', id: paAdd.body.entry.id, active: false })
const paAfterToggle = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('停用公告后分群网页不再显示', paToggle.status === 200 && !(paAfterToggle.json().pageAnnouncements || []).some((item) => item.text === '分群网页公告测试'))
const paRemoteAdd = await httpCall(`${remoteBase}/api/pageAnnouncements`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { action: 'add', text: '主网页发布的公告', mode: 'once', groups: [] },
})
check('主网页也能发布分群网页公告', paRemoteAdd.status === 200 && paRemoteAdd.json().ok === true)
const paAllGroups = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('不选群的公告在所有分群网页显示', (paAllGroups.json().pageAnnouncements || []).some((item) => item.text === '主网页发布的公告'))
await call('/qq-free/page-announcements', 'POST', { action: 'remove', id: paAdd.body.entry.id })
await call('/qq-free/page-announcements', 'POST', { action: 'remove', id: paOther.body.entry.id })
const paClean = await call('/qq-free/page-announcements', 'POST', { action: 'list' })
check('公告可删除', paClean.status === 200 && paClean.body.list.length === 1 && paClean.body.list[0].text === '主网页发布的公告')
await call('/qq-free/group-pages', 'POST', { action: 'save', groupOpenid: GROUP, say: false, joinApprove: false, memberManage: false, settings: false, expiresAt: '' })
const gpJoinDenied = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'join-approve', memberOpenid: 'MEMBERX1', approve: true },
})
const gpSettingDenied = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'save-blocks', features: [] },
})
check('分群审批/设置权限可关闭', gpJoinDenied.status === 403 && gpSettingDenied.status === 403)
const gpDenied = await httpCall(`${remoteBase}/gapi/say?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { text: '越权发言' },
})
check('分群无发言权限提示你无权限', gpDenied.status === 403 && gpDenied.json().error === '你无权限')
await call('/qq-free/group-pages', 'POST', { action: 'save', groupOpenid: GROUP, say: true, expiresAt: '' })
// 分群网页发言受群功能开关限制：先关掉「自主发言」应被拒绝
await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: [] })
const gpBlockedSay = await httpCall(`${remoteBase}/gapi/say?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { text: '应该被拒绝' },
})
check('后台关闭自主发言后分群网页不能发言', gpBlockedSay.status === 400
  && String(gpBlockedSay.json().error ?? '').includes('未开启「自主发言」'), JSON.stringify(gpBlockedSay.json()))
// 开启「自主发言」后才允许
await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['auto', 'chat'] })
const gpAllowed = await httpCall(`${remoteBase}/gapi/say?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { text: '分群网页发言测试' },
})
check('分群有权限可发言', gpAllowed.status === 200 || String(gpAllowed.json().error ?? '').includes('上限'))
await call('/qq-free/config', 'POST', { dailyLimit: 0 })
const gpMention = await httpCall(`${remoteBase}/gapi/say?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { text: '分群网页 @ 成员测试', mention: 'MENTIONASKER1' },
})
const gpMentionFrame = sent.filter((item) => item.method === 'POST'
  && item.target.endsWith(`/v2/groups/${GROUP}/messages`)
  && String(item.body?.markdown?.content ?? '').includes('分群网页 @ 成员测试')).at(-1)
check('分群网页可 @ 指定成员', gpMention.status === 200 && String(gpMentionFrame?.body?.markdown?.content ?? '').includes('<qqbot-at-user id="MENTIONASKER1"/>'), `${gpMention.status} ${JSON.stringify(gpMention.json())}`)
const gpBadMention = await httpCall(`${remoteBase}/gapi/say?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { text: '越权 @', mention: '12345' },
})
check('分群网页 @ 成员 openid 不合法会报错', gpBadMention.status === 400 && /openid/.test(String(gpBadMention.json().error ?? '')), JSON.stringify(gpBadMention.json()))

// 分群网页发送图片
const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
check('分群网页有发送图片控件', (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('id="mediaFile"'))
const beforeImage = sent.length
const gpImage = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'media', type: 1, data: tinyPng, fileName: 'test.png' },
})
check('分群网页可发送图片', gpImage.status === 200
  && sent.slice(beforeImage).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/files`) && item.body?.file_type === 1), JSON.stringify(gpImage.json()))
const beforeImageCaption = sent.length
const gpImageCaption = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'media', type: 1, data: tinyPng, fileName: 'cap.png', caption: '看图', mention: 'MENTIONASKER1' },
})
const captionFrame = sent.slice(beforeImageCaption).find((item) => item.method === 'POST'
  && item.target.endsWith(`/v2/groups/${GROUP}/messages`)
  && String(item.body?.markdown?.content ?? '').includes('看图'))
check('图片说明可以 @ 成员', gpImageCaption.status === 200
  && String(captionFrame?.body?.markdown?.content ?? '').includes('<qqbot-at-user id="MENTIONASKER1"/>'), JSON.stringify(captionFrame?.body))
const gpBadMediaMention = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'media', type: 1, data: tinyPng, fileName: 'bad.png', mention: '123' },
})
check('发送图片时 @ 成员 openid 非法会报错', gpBadMediaMention.status === 400 && /openid/.test(String(gpBadMediaMention.json().error ?? '')))
await call('/qq-free/config', 'POST', { dailyLimit: 10 })
const mainStill = await httpCall(`${remoteBase}/api/state`, { headers: { authorization: 'Bearer test12' } })
check('主网页不受分群权限限制', mainStill.status === 200)
// 先把群功能恢复到全部开启，再验证分群网页「关闭功能立即生效」
await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, all: false, features: [] })
const gpChatBlock = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'save-blocks', all: false, features: ['chat'] },
})
const gpChatOverview = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('分群网页关闭功能立即生效', gpChatBlock.status === 200 && !gpChatBlock.json().request
  && (gpChatOverview.json().blocks?.features || []).includes('chat'))
const gpChatEnable = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'save-blocks', all: false, features: [] },
})
const gpChatAfterEnable = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('分群网页打开功能只生成申请', Boolean(gpChatEnable.json().request)
  && (gpChatAfterEnable.json().blocks?.features || []).includes('chat'))
check('申请里记录要打开的功能', (gpChatEnable.json().request.payload.unblock || []).includes('chat'))
check('分群网页能读到自己的待同意申请', (gpChatAfterEnable.json().pendingRequests || []).some((item) => item.kind === 'features'))
const chatApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpChatEnable.json().request.id })
check('同意申请后 AI 聊天重新打开', chatApprove.status === 200
  && !chatApprove.body.state.groupBlocks.some((item) => item.groupOpenid === GROUP && (item.features || []).includes('chat')))

// 自动撤回链接 / 自动撤回脏话：分群网页打开要申请、关闭立即生效
const gpAbuseClose = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'save-blocks', all: false, features: ['abuseFilter'] },
})
check('分群网页关闭「自动撤回脏话」立即生效', gpAbuseClose.status === 200 && !gpAbuseClose.json().request
  && (await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)).json().blocks?.features?.includes('abuseFilter'))
const gpAbuseEnable = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'save-blocks', all: false, features: [] },
})
check('分群网页打开「自动撤回脏话」只生成申请', Boolean(gpAbuseEnable.json().request)
  && (gpAbuseEnable.json().request.payload.unblock || []).includes('abuseFilter'), String(gpAbuseEnable.text))
const abuseApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpAbuseEnable.json().request.id })
check('同意后「自动撤回脏话」打开', abuseApprove.status === 200
  && !abuseApprove.body.state.groupBlocks.some((item) => item.groupOpenid === GROUP && (item.features || []).includes('abuseFilter')))
const gpLinkClose = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'save-blocks', all: false, features: ['linkFilter'] },
})
check('分群网页关闭「自动撤回链接」立即生效', gpLinkClose.status === 200 && !gpLinkClose.json().request
  && (await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)).json().blocks?.features?.includes('linkFilter'))
await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, all: false, features: [] })

// 新群默认「全部屏蔽」：分群网页应看到全部关闭，任何开启都要申请
await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, all: true, features: [] })
const gpAllBlocked = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('分群网页读到全部屏蔽', gpAllBlocked.json().blocks?.all === true)
check('分群网页有全部屏蔽说明位', (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('id="allBlockedHint"'))
const gpAllFeatures = gpAllBlocked.json().features || []
const gpEnableAll = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'save-blocks', all: false, features: [] },
})
check('取消全部屏蔽只生成申请', Boolean(gpEnableAll.json().request)
  && (gpEnableAll.json().request.payload.unblock || []).length === gpAllFeatures.length)
const gpEnableOne = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'save-blocks', all: false, features: gpAllFeatures.filter((key) => key !== 'chat') },
})
check('全部屏蔽时打开单个功能也要申请', Boolean(gpEnableOne.json().request)
  && (gpEnableOne.json().request.payload.unblock || []).includes('chat'))
const gpBlockedVerify = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'join-verify-save', enabled: true },
})
check('全部屏蔽时不能直接打开人机验证', gpBlockedVerify.status === 400 && /全部功能/.test(String(gpBlockedVerify.json().error ?? '')))
const gpEnableOneApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpEnableOne.json().request.id })
check('同意后只打开申请里的功能', gpEnableOneApprove.status === 200
  && !gpEnableOneApprove.body.state.groupBlocks.some((item) => item.groupOpenid === GROUP && (item.features || []).includes('chat'))
  && gpEnableOneApprove.body.state.groupBlocks.some((item) => item.groupOpenid === GROUP && item.all !== true && (item.features || []).includes('auto')))
await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, all: false, features: [] })

// 分群网页：按 QQ 等级自动同意入群，打开/修改都要申请
const gpJoinLevel = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'join-level-save', enabled: true, minLevel: 22 },
})
check('分群网页等级自动同意要申请', Boolean(gpJoinLevel.json().request)
  && gpJoinLevel.json().request.kind === 'joinLevel'
  && gpJoinLevel.json().request.payload.minLevel === 22, String(gpJoinLevel.body))
const gpJoinLevelApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpJoinLevel.json().request.id })
check('同意后等级自动同意生效', gpJoinLevelApprove.status === 200
  && gpJoinLevelApprove.body.state.joinLevelRules[GROUP]?.enabled === true
  && gpJoinLevelApprove.body.state.joinLevelRules[GROUP]?.minLevel === 22)
check('分群网页有等级自动同意设置', (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('id="joinLevelOn"'))
// 关闭功能：直接生效，只记录，不生成申请
const gpJoinLevelOff = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'join-level-save', enabled: false, minLevel: 22 },
})
const gpJoinLevelOffState = await call('/qq-free/state')
check('分群网页关闭等级自动同意直接生效（不生成申请，只记录）',
  gpJoinLevelOff.status === 200 && !gpJoinLevelOff.json().request && gpJoinLevelOff.json().applied === true
  && gpJoinLevelOffState.body.joinLevelRules[GROUP]?.enabled === false
  && (gpJoinLevelOffState.body.groupRequestHistory || []).some((entry) => entry.kind === 'joinLevel' && entry.action === 'applied'),
  JSON.stringify(gpJoinLevelOff.body))

// 分群网页：名单链接自动同意入群，打开同样要申请，管理员同意后生效
const gpWlSave = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'join-whitelist-save', enabled: true, url: 'https://list.example.com/qq.txt' },
})
check('分群网页名单自动同意要申请', Boolean(gpWlSave.json().request)
  && gpWlSave.json().request.kind === 'joinWhitelist'
  && gpWlSave.json().request.payload.url === 'https://list.example.com/qq.txt', String(gpWlSave.body))
const gpWlBadUrl = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'join-whitelist-save', enabled: true, url: 'ftp://x/y' },
})
check('分群网页名单链接必须是 http(s)', gpWlBadUrl.status === 400 && !gpWlBadUrl.json().request, String(gpWlBadUrl.body))
const gpWlApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpWlSave.json().request.id })
check('同意后本群名单自动同意生效', gpWlApprove.status === 200
  && gpWlApprove.body.state.joinWhitelistRules[GROUP]?.enabled === true
  && gpWlApprove.body.state.joinWhitelistRules[GROUP]?.url === 'https://list.example.com/qq.txt',
  JSON.stringify(gpWlApprove.body.state?.joinWhitelistRules))
const gpWlPage = (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text
check('分群网页有名单链接设置', gpWlPage.includes('id="joinWhitelistOn"')
  && gpWlPage.includes('id="joinWhitelistUrl"') && gpWlPage.includes('id="joinWhitelistSave"'))
const gpWlOverview = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('分群网页能读到本群名单状态', gpWlOverview.json().joinWhitelist?.enabled === true
  && gpWlOverview.json().joinWhitelist?.url === 'https://list.example.com/qq.txt',
  JSON.stringify(gpWlOverview.json().joinWhitelist))
// 关掉，避免影响后面的用例
await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, url: 'https://list.example.com/qq.txt' })

// 人机验证：打开要申请，关闭立即生效
// 注：群功能开关和入群验证现在会联动（开启「群功能开关」里的入群人机验证会同步加进验证名单），
// 前面的用例可能已经把本群加进去了；这里先重置，保证只验证「分群网页开启只生成申请」。
await call('/qq-free/config', 'POST', { joinVerifyEnabled: false, joinVerifyGroups: [] })
const gpVerifyReq = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'join-verify-save', enabled: true },
})
const beforeApprove = await call('/qq-free/state')
check('分群网页开启人机验证只生成申请', gpVerifyReq.status === 200 && Boolean(gpVerifyReq.json().request)
  && !(beforeApprove.body.joinVerify.groups || []).includes(GROUP))
const verifyApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpVerifyReq.json().request.id })
check('同意后本群生效人机验证', verifyApprove.status === 200 && (verifyApprove.body.state.joinVerify.groups || []).includes(GROUP))
// 分群网页修改验证失败处理：需要申请，管理员同意后生效
const gpFailReq = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'join-verify-fail-save', failAction: 'mute', muteMinutes: 20 },
})
const failStateBefore = (await call('/qq-free/state')).body.joinVerify
check('分群网页修改验证失败处理需要申请', gpFailReq.status === 200
  && Boolean(gpFailReq.json().request)
  && gpFailReq.json().request.kind === 'joinVerifyFail'
  && gpFailReq.json().request.payload?.muteMinutes === 20
  && failStateBefore.failAction === 'kick', JSON.stringify(gpFailReq.json()))
const failApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpFailReq.json().request.id })
check('同意后验证失败处理生效', failApprove.status === 200
  && failApprove.body.state.joinVerify.failAction === 'mute'
  && failApprove.body.state.joinVerify.muteMinutes === 20, JSON.stringify(failApprove.body.state.joinVerify))
await call('/qq-free/config', 'POST', { joinVerifyFailAction: 'kick' })

// 分群网页修改验证方式 / 入群后禁言：需要申请，管理员同意后生效
const gpSettingsReq = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'join-verify-settings-save', method: 'button', muteOnJoin: 'mute30d' },
})
check('分群网页修改验证方式需要申请', gpSettingsReq.status === 200
  && gpSettingsReq.json().request?.kind === 'joinVerifySettings'
  && gpSettingsReq.json().request.payload?.method === 'button'
  && gpSettingsReq.json().request.payload?.muteOnJoin === 'mute30d', JSON.stringify(gpSettingsReq.json()))
const settingsApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpSettingsReq.json().request.id })
check('同意后验证方式与入群禁言生效', settingsApprove.status === 200
  && settingsApprove.body.state.joinVerify.method === 'button'
  && settingsApprove.body.state.joinVerify.muteOnJoin === 'mute30d', JSON.stringify(settingsApprove.body.state.joinVerify))
const gpVerifySettingsPage = (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text
check('分群网页有验证方式与入群禁言控件', gpVerifySettingsPage.includes('id="verifyMethod"') && gpVerifySettingsPage.includes('id="verifyMuteOnJoin"'))
await call('/qq-free/config', 'POST', { joinVerifyMethod: 'code', joinVerifyMuteOnJoin: 'none' })

// 跳过本次人机验证：分群网页、主网页都能直接放行，不踢人
ws.emit({ op: 0, s: 45, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFYGP1', username: '新人验证一', member_role: 'member', timestamp: new Date().toISOString() } })
await sleep(200)
const gpVerifyOverview = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('分群网页能看到正在验证的成员', (gpVerifyOverview.json().joinVerifications || []).some((item) => item.memberOpenid === 'VERIFYGP1'))
const beforeGpSkip = sent.length
const gpSkip = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'join-verify-skip', memberOpenid: 'VERIFYGP1' },
})
check('分群网页跳过本次人机验证', gpSkip.status === 200 && gpSkip.json().skipped === 1, JSON.stringify(gpSkip.json()))
check('跳过后不再对该成员验证', !(await call('/qq-free/state')).body.joinVerifications.some((item) => item.memberOpenid === 'VERIFYGP1'))
check('跳过验证不踢人', !sent.slice(beforeGpSkip).some((item) => item.target.includes('/batch_remove_members') && JSON.stringify(item.body).includes('VERIFYGP1')))
ws.emit({ op: 0, s: 46, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFYGP2', username: '新人验证二', member_role: 'member', timestamp: new Date().toISOString() } })
await sleep(200)
const remoteSkip = await httpCall(`${remoteBase}/api/joinVerifySkip`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { groupOpenid: GROUP, memberOpenid: 'VERIFYGP2' },
})
check('主网页跳过本次人机验证', remoteSkip.status === 200 && remoteSkip.json().skipped === 1, JSON.stringify(remoteSkip.json()))
await call('/qq-free/join-verify/cancel', 'POST', {})

const verifyDisable = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'join-verify-save', enabled: false },
})
check('分群网页关闭人机验证立即生效', verifyDisable.status === 200 && !verifyDisable.json().request
  && !((await call('/qq-free/state')).body.joinVerify.groups || []).includes(GROUP))

// 代管：添加要申请，移除立即生效
const gpManagerReq = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'manager-add', memberOpenid: 'MANAGER00001', name: '代管甲' },
})
check('分群网页添加代管只生成申请', gpManagerReq.status === 200 && gpManagerReq.json().request?.kind === 'manager'
  && !((await call('/qq-free/state')).body.groupManagers || []).some((item) => item.memberOpenid === 'MANAGER00001'))
const managerApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpManagerReq.json().request.id })
check('同意后代管生效', managerApprove.status === 200
  && (managerApprove.body.state.groupManagers || []).some((item) => item.memberOpenid === 'MANAGER00001'))
const managerRemove = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'manager-remove', memberOpenid: 'MANAGER00001' },
})
check('分群网页移除代管立即生效', managerRemove.status === 200 && !managerRemove.json().request
  && !((await call('/qq-free/state')).body.groupManagers || []).some((item) => item.memberOpenid === 'MANAGER00001'))

// 每个群独立的入群欢迎
const welcomeA = await call('/qq-free/welcome-group', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, text: 'A 群专属欢迎' })
check('保存本群欢迎', welcomeA.status === 200 && welcomeA.body.welcome.text === 'A 群专属欢迎')
await call('/qq-free/welcome-group', 'POST', { action: 'save', groupOpenid: 'OTHERGROUPOPENID1', enabled: true, text: 'B 群专属欢迎' })
const welcomes = (await call('/qq-free/state')).body.welcome.perGroup
check('两个群欢迎互不影响', welcomes[GROUP]?.text === 'A 群专属欢迎' && welcomes.OTHERGROUPOPENID1?.text === 'B 群专属欢迎', JSON.stringify(welcomes))
check('分群网页读到本群欢迎', (await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)).json().welcome?.text === 'A 群专属欢迎')
const gpWelcomeEdit = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'welcome-save', enabled: true, text: '分群网页改的欢迎' },
})
check('分群网页可直接改本群欢迎（无需申请）', gpWelcomeEdit.status === 200 && gpWelcomeEdit.json().welcome?.text === '分群网页改的欢迎')
const beforeWelcome = sent.length
ws.emit({ op: 0, s: 77, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'WELCOMEMEMBER1' } })
await sleep(150)
const welcomeFrame = sent.slice(beforeWelcome).find((item) => item.method === 'POST'
  && item.target.endsWith(`/v2/groups/${GROUP}/messages`)
  && String(item.body?.content ?? item.body?.markdown?.content ?? '').includes('分群网页改的欢迎'))
check('入群欢迎用本群文案发送', Boolean(welcomeFrame), JSON.stringify(sent.slice(beforeWelcome).map((item) => item.body?.content)))

// 入群欢迎：关闭立即生效，打开要申请
const gpWelcomeOff = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'welcome-save', enabled: false, text: '先关掉' },
})
check('分群网页关闭本群欢迎立即生效', gpWelcomeOff.status === 200 && !gpWelcomeOff.json().request && gpWelcomeOff.json().welcome?.enabled === false)
const gpWelcomeOn = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'welcome-save', enabled: true, text: '申请打开的欢迎' },
})
check('分群网页打开本群欢迎需要申请', Boolean(gpWelcomeOn.json().request) && gpWelcomeOn.json().request.kind === 'welcome')
const welcomeApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpWelcomeOn.json().request.id })
check('同意后本群欢迎打开', welcomeApprove.status === 200 && welcomeApprove.body.state.welcome.perGroup[GROUP]?.enabled === true)
// 申请记录：什么群、什么时候、申请了什么权限、处理结果
const requestHistory = (await call('/qq-free/state')).body.groupRequestHistory || []
const welcomeHistory = requestHistory.filter((entry) => entry.groupOpenid === GROUP && entry.kind === 'welcome')
check('分群网页申请会留下记录：群 / 时间 / 权限',
  welcomeHistory.some((entry) => entry.action === 'requested'
    && entry.groupOpenid === GROUP
    && entry.kind === 'welcome'
    && /欢迎/.test(String(entry.label || ''))
    && /文案/.test(String(entry.detail || ''))
    && !Number.isNaN(Date.parse(String(entry.at || '')))),
  JSON.stringify(welcomeHistory))
check('审批后记录里写明处理结果', welcomeHistory.some((entry) => entry.action === 'approved'), JSON.stringify(welcomeHistory))
const gpHistoryOverview = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('分群网页能看到本群申请记录',
  (gpHistoryOverview.json().requestHistory || []).some((entry) => entry.kind === 'welcome' && entry.action === 'approved'),
  JSON.stringify((gpHistoryOverview.json().requestHistory || []).slice(0, 3)))
const remoteHistoryState = await httpCall(`${remoteBase}/api/state`, { headers: { authorization: 'Bearer test12' } })
check('主网页能读到申请记录', Array.isArray(remoteHistoryState.json().groupRequestHistory)
  && remoteHistoryState.json().groupRequestHistory.length > 0, JSON.stringify((remoteHistoryState.json().groupRequestHistory || []).slice(0, 2)))
// 拒绝同样要留记录
const gpCleanupReject = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'cleanup-save', enabled: true, time: '04:30', days: 45 },
})
const cleanupReject = await call('/qq-free/group-requests', 'POST', { action: 'reject', id: gpCleanupReject.json().request.id })
const cleanupHistoryRejected = ((await call('/qq-free/state')).body.groupRequestHistory || [])
  .filter((entry) => entry.groupOpenid === GROUP && entry.kind === 'cleanup' && entry.action === 'rejected')
check('拒绝申请也会写进记录', cleanupReject.status === 200 && cleanupHistoryRejected.length === 1
  && /04:30/.test(String(cleanupHistoryRejected[0]?.detail || '')), JSON.stringify(cleanupHistoryRejected))

// 入群问答自动通过：分群网页打开要申请，关闭立即生效；主网页可直接保存
const gpJaReq = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'join-answer-save', enabled: true, question: '暗号是', answer: '开门' },
})
check('分群网页打开入群问答只生成申请', Boolean(gpJaReq.json().request) && gpJaReq.json().request.kind === 'joinAnswer'
  && gpJaReq.json().request.payload.answer === '开门')
const jaApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpJaReq.json().request.id })
check('同意后本群入群问答生效', jaApprove.status === 200
  && jaApprove.body.state.joinAnswers[GROUP]?.enabled === true
  && jaApprove.body.state.joinAnswers[GROUP]?.answer === '开门')
const gpJaOff = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'join-answer-save', enabled: false, question: '暗号是', answer: '开门' },
})
check('分群网页关闭入群问答立即生效', !gpJaOff.json().request && ((await call('/qq-free/state')).body.joinAnswers[GROUP] || {}).enabled === false)
const jaRemote = await httpCall(`${remoteBase}/api/joinAnswer`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { action: 'save', groupOpenid: GROUP, enabled: false, question: '改一下', answer: '新答案' },
})
check('主网页可保存入群问答', jaRemote.status === 200 && jaRemote.json().joinAnswer?.answer === '新答案')
// 清空本群成员记录：只清记录，不影响群成员；成员再发言会重新记录
const gpMemberClear = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'members-clear' },
})
check('分群网页可清空本群成员记录', gpMemberClear.status === 200
  && gpMemberClear.json().cleared >= 1
  && !(await call('/qq-free/state')).body.members.some((member) => member.groupOpenid === GROUP),
  JSON.stringify(gpMemberClear.json()))
ws.emit({ op: 0, s: 90, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CLEAR-BACK', content: '我又来了', group_openid: GROUP, mentions: [], author: { member_openid: 'ASKER1', member_nickname: '提问者', member_role: 'member' } } })
await sleep(120)
check('清空后成员发言会重新记录', (await call('/qq-free/state')).body.members.some((member) => member.groupOpenid === GROUP && member.openid === 'ASKER1'))
const panelMemberClear = await call('/qq-free/group-admin', 'POST', { action: 'members-clear', groupOpenid: GROUP })
check('面板可清空本群成员记录', panelMemberClear.status === 200 && panelMemberClear.body.cleared >= 1)

// 新人入群立即进成员列表；@ 成员数据点击后才拉取
ws.emit({ op: 0, s: 92, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'JOINONLY1', username: '刚入群的人', member_role: 'member', timestamp: new Date().toISOString() } })
await sleep(200)
check('新人入群后立即进成员列表', (await call('/qq-free/state')).body.members
  .some((member) => member.groupOpenid === GROUP && member.openid === 'JOINONLY1' && String(member.name || '').length > 0))
const panelMembersList = await call('/qq-free/group-members', 'POST', { groupOpenid: GROUP })
check('面板点击后拉取群成员', panelMembersList.status === 200
  && panelMembersList.body.members.some((member) => member.openid === 'JOINONLY1'))
const remoteMembersList = await httpCall(`${remoteBase}/api/groupMembers`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { groupOpenid: GROUP },
})
check('主网页点击后拉取群成员', remoteMembersList.status === 200
  && (remoteMembersList.json().members || []).some((member) => member.openid === 'JOINONLY1'))

await call('/qq-free/group-pages', 'POST', { action: 'save', groupOpenid: GROUP, say: true, expiresAt: '2020-01-01T00:00:00.000Z' })
const gpExpired = await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)
check('分群网页过期', gpExpired.status === 410)
await call('/qq-free/group-pages', 'POST', { action: 'remove', groupOpenid: GROUP })
result = await call('/qq-free/remote', 'POST', { enabled: false })
check('停止远程网页', result.status === 200 && result.body.state.remote.running === false)

// 网关会话落盘：重启后先 RESUME（补收掉线期间的退群等事件），而不是重新 Identify 丢掉这段
const savedGateway = JSON.parse(readFileSync(join(dataRoot, '.qq-free', 'state.json'), 'utf8')).gatewaySession
check('网关会话已落盘', savedGateway?.sessionId === 'S1' && Number(savedGateway?.seq) >= 1, JSON.stringify(savedGateway))
await call('/qq-free/channel', 'POST', { enabled: false })
await call('/qq-free/channel', 'POST', { enabled: true, confirm: true })
await sleep(150)
const ws2 = MockWebSocket.instances.at(-1)
let resumeFrame = null
if (ws2 && ws2 !== ws) {
  ws2.emit({ op: 10, d: { heartbeat_interval: 45000 } })
  await sleep(20)
  resumeFrame = ws2.sent.find((frame) => frame.op === 6)
}
check('重启后先发 RESUME 并带上上次会话', resumeFrame?.d?.session_id === 'S1' && Number(resumeFrame?.d?.seq) >= 1, JSON.stringify(resumeFrame))
if (ws2) ws2.emit({ op: 0, s: 91, t: 'READY', d: { session_id: 'S1' } })

llmFail = true
result = await call('/qq-free/generate', 'POST', { topic: '失败' })
check('模型失败有明确错误', result.status === 400 && /AUTH/.test(result.body.error))
llmFail = false

// 入群检测来源固定官方事件：即使配置写 onebot，也仍然由官方事件处理（OneBot 只补资料）
const detectSwitch = await call('/qq-free/config', 'POST', { joinDetectSource: 'onebot' })
check('入群检测固定官方事件（配置 onebot 也不生效）', detectSwitch.status === 200 && detectSwitch.body.state.joinDetect?.source === 'official')
const liveWsForDetect = MockWebSocket.instances.at(-1)
const membersBeforeDetect = (await call('/qq-free/state')).body.members.length
liveWsForDetect.emit({ op: 0, s: 92, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'ONEBOTDETECT1' } })
await sleep(150)
check('固定官方事件：官方入群事件仍处理', (await call('/qq-free/state')).body.members.length > membersBeforeDetect)
const detectBack = await call('/qq-free/config', 'POST', { joinDetectSource: 'official' })
check('入群检测来源可切回官方机器人', detectBack.status === 200 && detectBack.body.state.joinDetect?.source === 'official')
await sleep(120)

// 权限自检：入群申请接口地址要用 join_request_list（之前误写 join_requests 一直 404）
const permCheck = await call('/qq-free/permission-check', 'POST', { groupOpenid: GROUP })
const joinRequestProbe = (permCheck.body?.result?.checks ?? []).find((item) => item.key === 'join-request')
check('权限自检的入群申请探测使用正确接口', permCheck.status === 200 && joinRequestProbe?.ok === true
  && /待处理 1 条/.test(String(joinRequestProbe?.detail ?? '')), JSON.stringify(joinRequestProbe))

// 群名同步：官方事件带 group_name 时，后台群名要跟着 QQ 最新群名走（改名后不再是旧名）
const liveWsName = MockWebSocket.instances.at(-1)
liveWsName.emit({
  op: 0, s: 96, t: 'GROUP_MESSAGE_CREATE',
  d: { id: 'EV-NAME-1', content: '普通消息', group_openid: 'NAMEGROUP000001', group_name: '旧群名', mentions: [], author: { member_openid: 'NAMEUSER1', member_role: 'member' } },
})
await sleep(150)
liveWsName.emit({
  op: 0, s: 97, t: 'GROUP_MESSAGE_CREATE',
  d: { id: 'EV-NAME-2', content: '普通消息', group_openid: 'NAMEGROUP000001', group_name: '新群名', mentions: [], author: { member_openid: 'NAMEUSER1', member_role: 'member' } },
})
await sleep(150)
const renamedGroup = (await call('/qq-free/state')).body.targets.find((item) => item.openid === 'NAMEGROUP000001')
check('群改名后后台群名自动同步成 QQ 最新群名', renamedGroup?.name === '新群名', JSON.stringify(renamedGroup))

// 换机器人账号后清理旧数据（面板「切换账号后清理旧数据」按钮走这个接口）
const beforeResetState = (await call('/qq-free/state')).body
const resetNoConfirm = await call('/qq-free/reset-account', 'POST', {})
check('清理旧账号数据需要确认', resetNoConfirm.status === 409 && resetNoConfirm.body.requiresConfirm === true, JSON.stringify(resetNoConfirm.body))
const resetDone = await call('/qq-free/reset-account', 'POST', { confirm: true })
const afterResetState = (await call('/qq-free/state')).body
check('清理旧账号数据后群列表、成员、签到都清空', resetDone.status === 200
  && beforeResetState.targets.length > 0
  && afterResetState.targets.length === 0
  && afterResetState.members.length === 0
  && afterResetState.checkins.total === 0
  && afterResetState.boards.length === 0, JSON.stringify({ before: beforeResetState.targets.length, targets: afterResetState.targets.length, members: afterResetState.members.length }))

for (const dispose of cleanups) if (typeof dispose === 'function') await dispose()
rmSync(dataRoot, { recursive: true, force: true })
console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`)
process.exit(failures === 0 ? 0 : 1)

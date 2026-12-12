/**
 * 鏈湴鍐掔儫娴嬭瘯锛氱敤鍋囩殑 ctx / webServer / fetch / WebSocket 璺戜竴閬嶆彃浠堕€昏緫銆? * 杩愯锛歯ode test/smoke.mjs
 */

import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { qqAvatarUrl } from '../napcat.js'
import { extractQQNumbers } from '../join-whitelist.js'
import { assessCandidate, checkPresentable, portraitOk, styleScore } from '../checkin-image.js'

const dataRoot = mkdtempSync(join(tmpdir(), 'qq-free-test-'))
process.env.DSH_PROFILE_DIR = dataRoot
/** 绛惧埌绮鹃€夋睜鐩綍锛堜汉宸ユ寫杩囩殑鍥炬斁杩欓噷锛涚鍒颁紭鍏堜粠姹犻噷鎶斤級 */
const poolDir = join(dataRoot, '.qq-free', 'checkin-pool')

let failures = 0
function check(name, condition, detail = '') {
  if (condition) console.log(`  ok   ${name}`)
  else {
    failures += 1
    console.log(`  FAIL ${name}${detail ? ` 鈥?${detail}` : ''}`)
  }
}

const GROUP = 'GROUPOPENID1234'

check('QQ 澶村儚鐩撮摼鎸?QQ 鍙风敓鎴愶紝闈炴硶 QQ 鍙疯繑鍥炵┖', qqAvatarUrl(123456) === 'https://q1.qlogo.cn/g?b=qq&nk=123456&s=640'
  && qqAvatarUrl(123456, 100) === 'https://q1.qlogo.cn/g?b=qq&nk=123456&s=100'
  && qqAvatarUrl('') === ''
  && qqAvatarUrl('abc') === '', qqAvatarUrl(123456))

// 鍚嶅崟閾炬帴瑙ｆ瀽锛氱函鏂囨湰 / 閫楀彿 / JSON / HTML 閮借鑳芥崬鍒?QQ 鍙凤紝涓斾笉鑳芥妸闀挎暟瀛椾覆鍒囨柇
check('鍚嶅崟瑙ｆ瀽锛氱函鏂囨湰姣忚涓€涓?, extractQQNumbers('123456789\n987654321').size === 2)
check('鍚嶅崟瑙ｆ瀽锛氶€楀彿绌烘牸娣锋帓', extractQQNumbers('123456789, 987654321锛?55555').size === 3)
check('鍚嶅崟瑙ｆ瀽锛欽SON 鏁扮粍/瀵硅薄', extractQQNumbers('{"list":[{"qq":"123456789"},{"uin":987654321}]}').size === 2
  && extractQQNumbers('[123456789,"987654321"]').size === 2)
check('鍚嶅崟瑙ｆ瀽锛欻TML 椤甸潰閲屽す鐫€ QQ 鍙?, extractQQNumbers('<tr><td>123456789</td><td>nick</td></tr>').size === 1)
check('鍚嶅崟瑙ｆ瀽锛?3 浣嶄互涓婄殑闀挎暟瀛椾笉绠?QQ 鍙凤紙閬垮厤鏃堕棿鎴宠鍒わ級',
  extractQQNumbers('1734567890123').size === 0 && extractQQNumbers('qq: 1234567890').size === 1)
check('鍚嶅崟瑙ｆ瀽锛氱┖鍐呭杩斿洖绌洪泦鍚?, extractQQNumbers('').size === 0 && extractQQNumbers('娌℃湁鍙风爜').size === 0)

// 绛惧埌閰嶅浘绛涢€夛細鐢ㄦ埛鍙嶉銆屽浘鐗囨湁鐐硅壊銆嶁€斺€旀摝杈瑰繀椤绘嫤浣忥紝姝ｅ父绌跨潃瑕佹斁琛?check('绛惧埌閰嶅浘锛氭吵瑁?鍐呰。绫诲鍚?tag 涓€寰嬫嫤涓嬶紙frilled_swimsuit 杩欑被婕忕綉灏遍潬杩欓噷锛?,
  !checkPresentable('1girl sailor_uniform frilled_swimsuit').ok
  && !checkPresentable('1girl school_uniform bikini_top').ok
  && !checkPresentable('1girl dress see_through_skirt').ok
  && !checkPresentable('1girl large_breasts dress').ok
  && !checkPresentable('1girl thighs skirt').ok
  && !checkPresentable('1girl underwear').ok, '鎿﹁竟 tag 搴旇鎷︿笅')
check('绛惧埌閰嶅浘锛氱湅涓嶅嚭绌跨潃鐨勪竴寰嬫嫤涓?,
  !checkPresentable('1girl solo smile').ok
  && !checkPresentable('').ok)
check('绛惧埌閰嶅浘锛氭甯哥┛鐫€鏀捐锛堜笉鑳借鍏抽敭璇嶈浼わ級',
  checkPresentable('1girl school_uniform serafuku long_hair').ok
  && checkPresentable('1girl dress classroom butterfly glasses').ok
  && checkPresentable('1girl sweater skirt outdoors').ok, '姝ｅ父鏈嶈搴旀斁琛?)
check('绛惧埌閰嶅浘锛歛ss/bra 杩欑被鐭瘝涓嶈浼?classroom / bracelet',
  checkPresentable('1girl dress bracelet').ok
  && checkPresentable('1girl dress classroom').ok)
check('绛惧埌閰嶅浘锛氬叏韬?绔欏Э鍔犲垎锛岀壒鍐欐墸鍒?,
  styleScore('1girl full_body standing smile outdoors') > styleScore('1girl close-up portrait'))

// 鐢ㄦ埛绗簩娆″弽棣堛€岃繕鏄笉濂界湅锛屾湁涓€鐐圭偣娑┿€嶁€斺€?杩欏紶鏄湡瀹炲彂鍑哄幓杩囩殑鍥撅紝蹇呴』琚嫤涓?check('绛惧埌閰嶅浘锛氭补鍏夌毊鑲?+ 娴撳 + 椤瑰湀杩欑被銆岃鎰熸摝杈广€嶈鎷︿笅',
  !assessCandidate({ tags: '1girl ahri animal_ears blonde_hair choker crystal fox_ears makeup multicolored_hair shiny shiny_skin sitting solo looking_at_viewer' }).ok,
  JSON.stringify(assessCandidate({ tags: '1girl ahri blonde_hair choker makeup shiny shiny_skin sitting solo' })))
// 銆屽ソ鐪嬨€嶄笉鍐嶇敱浠ｇ爜鍒ゆ柇锛氱敤鎴蜂汉宸ュ垽瀹氳繃锛屾瀯鍥?鍦烘櫙/璇勫垎閮介娴嬩笉浜嗕粬鐨勫彛鍛炽€?// 杩欓噷鍙繚璇併€屼笉娑┿€嶇殑鍥句笉浼氳璇潃 鈥斺€?鍖呮嫭鐗瑰啓銆佹í鏋勫浘銆佸彧绌胯瀛愯繖浜涗粬鏄庣‘閫変腑鐨勭被鍨嬨€?check('绛惧埌閰嶅浘锛氬彧鎸℃摝杈癸紝涓嶆浛鐢ㄦ埛鍒ゆ柇銆屽ソ鐪嬨€嶏紙鐗瑰啓/妯瀯鍥?瑁欒閮借鏀捐锛?,
  assessCandidate({ tags: '1girl solo dress upper_body portrait indoors' }).ok
  && assessCandidate({ tags: '1girl solo sleeveless_shirt skirt black_skirt' }).ok
  && assessCandidate({ tags: '1girl solo kimono white_kimono obi' }).ok,
  JSON.stringify(assessCandidate({ tags: '1girl solo dress upper_body portrait indoors' })))
check('绛惧埌閰嶅浘锛氭硾鍖栫殑 clothes/outfit tag 涓嶇畻銆岀┛濂戒簡銆?,
  !checkPresentable('1girl solo asymmetrical_clothes looking_at_viewer').ok
  && checkPresentable('1girl solo school_uniform serafuku').ok)
check('绛惧埌閰嶅浘锛氭í鏋勫浘涓嶈锛堝杩涚珫鐗堝崱鐗囦細鍙樻垚涓€鏉＄粏绾匡級',
  portraitOk(1920, 934) === false && portraitOk(1000, 1400) === true)

const routes = new Map()
const tools = []
const cleanups = []
const sections = []
let llmFail = false
let llmEmpty = false
let membersDenied = false
let groupMuted = false
/** 妯℃嫙骞冲彴鎷掔粷銆屼竴鏉℃秷鎭噷鍚屾椂鏈夋枃瀛楀拰鍥剧墖銆嶇殑鍥炬枃娣锋帓 */
let richRejected = false
/** 妯℃嫙瀹樻柟鎾ゅ洖鎺ュ彛澶辫触锛岄獙璇?NapCat 鍏滃簳 */
let deleteFails = false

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
        yield { type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: '妯℃嫙閴存潈澶辫触' } } }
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
      const isClassifier = String(options?.system ?? '').includes('鎰忓浘鍒嗙被鍣?)
      const isContentClassifier = String(options?.system ?? '').includes('杩濊鍐呭鍒嗙被鍣?)
      const pieces = isContentClassifier
        ? [/(usdt|鏀粯閫氶亾|鏈哄満鑺傜偣|鎷涘珫)/i.test(promptText) ? '{"type":"ad"}' : '{"type":"none"}']
        : isClassifier
          ? [promptText.includes('浣犲ソ') ? 'QUESTION' : 'CHAT']
          : ['浠婂ぉ', '涔熸槸', '鎽搁奔鐨勪竴澶?]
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
/** 鍚嶅崟閾炬帴鐨勬ā鎷燂細鍐呭闅忔椂鑳芥敼锛屾ā鎷熴€岄摼鎺ラ噷鐨?QQ 鍙蜂細闅忔椂鏇存柊銆?*/
const whitelistFetches = []
let whitelistText = '3998645939\n111111111'
let whitelistBroken = false
/** 绛惧埌閰嶅浘鐨勫亣鍥炬簮锛氭瘡娆¤姹傝繑鍥炰竴鎵逛笉鍚岀殑鐩撮摼锛屽浘鐗囨槸鑳借 readImageSize 瑙ｆ瀽鐨勫亣 PNG 澶?*/
/** 妯℃嫙骞冲彴绱犳潗搴撲笂浼犲け璐ワ紙閰嶉婊?/ 缃戠粶闂锛夛紝楠岃瘉鏈満鎵樼鍏滃簳 */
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
  // 鍚嶅崟閾炬帴锛圦Q 鍙烽殢鏃舵洿鏂帮級锛氭祴璇曢噷鐢ㄤ竴涓彲鍙樼殑鍐呭妯℃嫙杩滅▼鍚嶅崟
  if (target.startsWith('https://list.example.com/')) {
    whitelistFetches.push(target)
    if (whitelistBroken) return new Response('boom', { status: 500 })
    return new Response(whitelistText, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  }
  // 绛惧埌鍥炬簮锛氫竴娆＄粰 6 寮犳柊鍥撅紝妯℃嫙銆屾瘡娆￠兘鑳芥壘鍒版病鐢ㄨ繃鐨勫浘銆?  if (target.startsWith('https://nekos.best/api/v2/neko?amount=')) {
    imageSeq += 1
    const results = Array.from({ length: 6 }, (_, index) => ({
      url: `https://img.example.com/checkin/${imageSeq}-${index}.png`,
      dimensions: { width: 800 + index, height: 1200 + index },
    }))
    return new Response(JSON.stringify({ results }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (target.startsWith('https://img.example.com/checkin/')) {
    // 姣忓紶鍥惧瓧鑺傞兘涓嶄竴鏍凤紙鎶婃壒娆″彿涔熺紪杩涘楂橈級锛岃繖鏍峰唴瀹瑰搱甯屼笉鍚屻€佸钩鍙扮礌鏉愬紩鐢ㄤ篃涓嶅悓
    const hit = /checkin\/(\d+)-(\d+)\.png$/.exec(target)
    const batch = Number(hit?.[1] ?? 1)
    const index = Number(hit?.[2] ?? 0)
    return new Response(fakePng(400 + batch * 10 + index, 600 + batch * 10 + index), { status: 200, headers: { 'content-type': 'image/png', 'content-length': '33' } })
  }
  // safebooru 瑙掕壊妫€绱細杩斿洖甯﹁鑹?tag 鐨勫笘瀛愶紝楠岃瘉銆屽嚭鑷摢涓父鎴?/ 瑙掕壊鍚嶃€嶈兘鍐欒繘娑堟伅
  if (target.startsWith('https://safebooru.org/index.php')) {
    const query = new URL(target).searchParams.get('tags') ?? ''
    const hit = /([a-z0-9_()]+)\s+score:>/.exec(query) ?? /([a-z0-9_()]+)\s*$/.exec(query)
    const tag = hit?.[1] ?? 'unknown'
    if (/score:>(\d+)/.test(query) && Number(/score:>(\d+)/.exec(query)[1]) > 3) {
      // 楂樺垎妗ｆ晠鎰忚繑鍥炵┖锛岄€煎畠璧扮浜屾。锛岄『渚块獙璇佸厹搴曢摼
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const posts = [{
      file_url: `https://img.example.com/char/${tag}-1.png`,
      width: 1000,
      height: 1400,
      score: 7,
      // 绌跨潃 + 鏋勫浘 + 鍦烘櫙 tag 閮借鏈夛紙妯″潡浼氳繃婊ゆ帀娌＄┛琛ｆ湇銆佺壒鍐欍€佹í鏋勫浘鐨勫浘锛?      tags: `${tag} 1girl solo dress school_uniform full_body standing outdoors smile sky rating:safe`,
    }]
    return new Response(JSON.stringify(posts), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (target.startsWith('https://img.example.com/char/')) {
    const name = /char\/([^-]+)-/.exec(target)?.[1] ?? 'unknown'
    const seed = name.split('').reduce((sum, ch) => sum + ch.charCodeAt(0), 0)
    // 鐭竟蹇呴』澶熷ぇ锛氳鑹插浘鐜板湪瑕佹眰 鈮?00px锛堝お灏忕殑鍥惧綋绛惧埌鍥剧湅鐫€绯婏級
    return new Response(fakePng(1000 + (seed % 300), 1400 + (seed % 200)), { status: 200, headers: { 'content-type': 'image/png', 'content-length': '33' } })
  }
  if (target.includes('getAppAccessToken')) {
    return new Response(JSON.stringify({ access_token: 'TOKEN', expires_in: 7200 }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  // 骞冲彴绱犳潗搴擄紙Markdown 鍥剧墖蹇呴』鍏堜紶涓婂幓锛屾嬁 qqbot-media:// 寮曠敤锛?  if (target.endsWith('/v2/media-images/prepare')) {
    sent.push({ target, method: 'POST', body: JSON.parse(init.body), authorization: init.headers.authorization })
    if (mediaUploadBroken) {
      return new Response(JSON.stringify({ code: 40035007, err_code: 40035007, message: '鍥剧墖鏁伴噺瓒呰繃涓婇檺' }), { status: 400, headers: { 'content-type': 'application/json' } })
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
      return new Response(JSON.stringify({ username: '鐢宠浜?, avatar: 'https://example.com/avatar.png', allow_proactive_msg: true }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'GET' && target.includes('/restrict_chat_setting')) {
      return new Response(JSON.stringify({
        global_rule: { mode: groupMuted ? 'all' : 'none', schedule_rules: [], recurring_rules: [] },
        members: [],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'DELETE' && /\/messages\//.test(target) && deleteFails) {
      return new Response(JSON.stringify({ code: 500, message: '妯℃嫙鎾ゅ洖澶辫触' }), { status: 500, headers: { 'content-type': 'application/json' } })
    }
    // 瀹樻柟鎾ゅ洖銆屼笉璁よ瘑鐨?id銆嶄細鏄庣‘鎶ラ敊锛堜笉鍍?NapCat 闈欓粯蹇界暐锛夛細
    // REFIDX_鈥?鏄储寮曘€丮SGIDX-SELF 缂哄墠缂€鈥斺€旈兘涓嶆槸鐪熷疄娑堟伅 id锛屽畼鏂逛竴寰嬫嫆
    if (method === 'DELETE' && /\/messages\//.test(target) && /(REFIDX_|MSGIDX-SELF)/.test(target)) {
      return new Response(JSON.stringify({ code: 40034100, message: 'message_id 涓嶅悎娉? }), { status: 400, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'POST' && /\/messages$/.test(target) && richRejected
      && body && body.msg_type === 2 && String(body.markdown?.content ?? '').includes('![澶村儚')) {
      return new Response(JSON.stringify({ code: 40034124, message: 'markdown娑堟伅鍙傛暟閿欒' }), { status: 400, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'POST' && target.endsWith('/files')) {
      return new Response(JSON.stringify({ file_uuid: 'f1', file_info: 'F1', ttl: 300, id: 'IMG-1' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'GET' && /\/v2\/groups\/[^/]+\/members(\?|$)/.test(target)) {
      if (membersDenied) {
        return new Response(JSON.stringify({ code: 11253, message: '搴旂敤鏃犳帴鍙ｈ闂潈闄? }), { status: 400, headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        members: [
          { member_openid: 'ASKER1', username: '鎻愰棶鑰?, member_role: 'member', joined_at: '2026-11-20T09:00:00+08:00' },
          { member_openid: 'TARGET123456', username: '鐩爣', member_role: 'member', joined_at: '2026-11-20T09:00:00+08:00' },
          { member_openid: 'NEWSYNC01', username: '鍚屾鏂颁汉', member_role: 'member', joined_at: '2026-11-28T09:00:00+08:00' },
        ],
        next_cursor: '',
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'GET' && target.includes('/join_request_list')) {
      return new Response(JSON.stringify({
        list: [{ join_request_id: 'J2', member_openid: 'REQ2', username: '鍙︿竴涓汉', apply_at: '2026-11-20T09:00:00+08:00', risk_tips: '' }],
        next_cursor: '',
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'GET' && target.includes('/restrict_chat_setting')) {
      return new Response(JSON.stringify({ global_rule: { mode: 'none' }, members: [] }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'POST' && target.includes('/batch_remove_members')) {
      return new Response(JSON.stringify({ remove_members_result: 'success' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (body && typeof body.content === 'string' && body.content.includes('瑙﹀彂閰嶉')) {
      return new Response(JSON.stringify({ code: 11244, message: '涓诲姩娑堟伅鏁伴噺宸茶揪涓婇檺' }), { status: 400, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({ id: `MSG-${sent.length}` }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  // GitHub star 鏍稿锛氬彲鍒囨崲鐨勬ā鎷熺姸鎬侊紙octocat 瀵?owner/proj 宸?star锛実host-user 鏌ユ棤姝や汉锛?  if (target.startsWith('https://api.github.com/')) {
    githubCalls.push(target)
    if (target.includes('/users/ghost-user')) return new Response('{}', { status: 404 })
    // 鏂扮増 hasStarred 璧?/users/{user}/starred锛宱ctocat 瀵?owner/proj 宸?star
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
  if (handler === undefined) throw new Error(`璺敱鏈敞鍐岋細${path}`)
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
          reject(new Error(`鍝嶅簲涓嶆槸 JSON锛?{text.slice(0, 120)}`))
        }
      },
    }
    Promise.resolve(handler(req, res)).catch(reject)
  })
}

const module = await import('../index.js')
check('妯″潡瀵煎嚭 apply', typeof module.apply === 'function')
await module.apply(ctx, {
  appId: '',
  appSecret: '',
  provider: 'deepseek-account',
  model: 'deepseek-flash',
  dailyLimit: 2,
  quietHoursStart: '23:00',
  quietHoursEnd: '08:00',
})
check('娉ㄥ唽浜?45 鏉?exact 璺敱', routes.size === 45, [...routes.keys()].join(', '))
check('鍖呭惈鏉冮檺鑷璺敱', routes.has('/qq-free/permission-check'))
check('娉ㄥ唽浜?3 涓伐鍏?, tools.length === 3)
const qaGuidance = sections.find((section) => section.name === 'qq-free:qa-guidance')
const qaLibrary = sections.find((section) => section.name === 'qq-free:qa-library')
check('娉ㄥ唽浜嗛棶绛旀彁绀鸿瘝', typeof qaGuidance?.text === 'string' && qaGuidance.text.includes('qq_qa_lookup'))
check('娉ㄥ唽浜嗗姩鎬侀棶绛斿簱鎻愮ず', typeof qaLibrary?.text === 'function' && qaLibrary.text({}) === '')

let result = await call('/qq-free/state')
check('鍒濆鐘舵€佸彲璇?, result.status === 200 && result.body.ok === true)
check('鍒濆鍑嵁鏈厤缃?, result.body.credential.configured === false)

result = await call('/qq-free/config', 'POST', {
  appId: '102757755',
  appSecret: 'secret-for-test',
  persona: '娴嬭瘯浜鸿',
  provider: 'deepseek-account',
  model: 'deepseek-flash',
})
check('淇濆瓨閰嶇疆鎴愬姛', result.status === 200 && result.body.ok === true)
check('閰嶇疆宸插啓鍏?config.json', existsSync(join(dataRoot, '.qq-free', 'config.json')))
check('config.json 鍚?appSecret', readFileSync(join(dataRoot, '.qq-free', 'config.json'), 'utf8').includes('secret-for-test'))

result = await call('/qq-free/config', 'POST', { replyLogFile: join(dataRoot, 'qq-replies.md') })
check('璁剧疆鍥炲鏃ュ織璺緞', result.status === 200)

result = await call('/qq-free/cloud', 'POST', {
  action: 'save', enabled: false, url: 'https://example.com/dav', user: 'tester', password: 'secret', auto: true,
})
check('淇濆瓨 WebDAV 浜戠鍚屾閰嶇疆', result.status === 200 && result.body.state.cloud.user === 'tester' && result.body.state.cloud.hasPassword === true)

result = await call('/qq-free/github', 'POST', {
  action: 'save', enabled: false, owner: 'chen7911012012-code', repo: 'dsh-qq-free', token: 'test12', auto: true,
})
check('淇濆瓨 GitHub 鐩磋繛閰嶇疆', result.status === 200 && result.body.state.github.owner === 'chen7911012012-code' && result.body.state.github.hasToken === true)

result = await call('/qq-free/targets', 'POST', { action: 'add', scope: 'group', openid: 'TESTGROUPOPENID12345', name: '娴嬭瘯缇? })
check('娣诲姞鐩爣鎴愬姛', result.status === 200)
const targetId = result.body.target.id
result = await call('/qq-free/targets', 'POST', { action: 'add', scope: 'group', openid: 'TESTGROUPOPENID22222', name: '娴嬭瘯缇?' })
const target2Id = result.body.target.id
check('娣诲姞绗簩涓洰鏍?, result.status === 200)

result = await call('/qq-free/generate', 'POST', { topic: '鍛ㄦ湯', send: true })
check('DeepSeek 鐢熸垚骞跺彂閫?, result.status === 200 && result.body.sent === true)
check('鍙戦€佽姹傚甫閴存潈', sent[0]?.authorization === 'QQBot TOKEN')
check('涓诲姩娑堟伅涓嶅甫 msg_id', sent[0] && !('msg_id' in sent[0].body))

result = await call('/qq-free/send', 'POST', { targetId, text: '绗簩鏉? })
check('绗簩鏉″彂閫佹垚鍔?, result.status === 200)
result = await call('/qq-free/send', 'POST', { targetId, text: '绗笁鏉? })
check('姣忔棩閰嶉鐢熸晥', result.status === 400 && /涓婇檺/.test(result.body.error))

result = await call('/qq-free/config', 'POST', { dailyLimit: 10 })
check('璋冮珮姣忔棩閰嶉', result.status === 200 && result.body.state.limits.dailyLimit === 10)

result = await call('/qq-free/boards', 'POST', { action: 'add', name: '娴嬭瘯鏉垮潡', targetIds: [targetId, target2Id] })
check('娣诲姞缇ゆ澘鍧?, result.status === 200 && result.body.board.targetIds.length === 2)
const boardId = result.body.board.id
result = await call('/qq-free/send', 'POST', { targetId: boardId, text: '鏉垮潡缇ゅ彂娴嬭瘯' })
check('鏉垮潡涓€娆″彂鍒板涓兢', result.status === 200 && Array.isArray(result.body.results) && result.body.results.length === 2)
result = await call('/qq-free/send', 'POST', { targetId, text: '甯鐨勫彂瑷€', mention: 'MENTION123456' })
const mentionCall = sent.filter((item) => item.target.endsWith('/messages')).at(-1)
check('鑷敱鍙戣█鍙?@ 缇ゆ垚鍛?, result.status === 200 && mentionCall?.body?.msg_type === 2 && mentionCall?.body?.markdown?.content.includes('<qqbot-at-user id="MENTION123456"/>'), JSON.stringify(mentionCall?.body))

const mediaUploadsBefore = sent.length
result = await call('/qq-free/send-media', 'POST', { targetId, type: 1, url: 'https://example.com/sticker.gif' })
const mediaUpload = sent.slice(mediaUploadsBefore).find((item) => item.target.endsWith('/files'))
const mediaMessage = sent.slice(mediaUploadsBefore).find((item) => item.target.endsWith('/messages') && item.body?.msg_type === 7)
check('鍙戦€佸獟浣擄紙鍥剧墖/琛ㄦ儏鍖咃級', result.status === 200 && mediaUpload?.body?.url === 'https://example.com/sticker.gif' && Boolean(mediaMessage?.body?.media?.file_info), result.body.error)

result = await call('/qq-free/send-media', 'POST', {
  targetId, type: 1, fileName: 'local.png', data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
})
const localUpload = sent.filter((item) => item.target.endsWith('/files')).at(-1)
check('鍙戦€佹湰鍦伴€夊彇鐨勫浘鐗?, result.status === 200 && localUpload?.body?.file_name === 'local.png' && typeof localUpload?.body?.file_data === 'string' && localUpload.body.file_data.length > 20, JSON.stringify(result.body.error))

result = await call('/qq-free/send-media', 'POST', {
  targetId, type: 4, fileName: 'big.bin', data: 'data:application/octet-stream;base64,' + 'A'.repeat(200000),
})
check('澶ф枃浠惰姹備綋鍙笂浼狅紙>64KB锛?, result.status === 200, result.body.error)

result = await call('/qq-free/qa', 'POST', { action: 'add', question: '缇よ鏄粈涔?, answer: '涓嶈鍙戝箍鍛?, keywords: '缇よ' })
check('娣诲姞闂瓟鎴愬姛', result.status === 200)
result = await call('/qq-free/qa', 'POST', { action: 'add', question: '缇よ鏄粈涔?, answer: '涓嶈鍙戝箍鍛婏紙鏇存柊锛?, keywords: '缇よ' })
check('閲嶅闂鍙洿鏂颁笉鏂板', result.status === 200 && result.body.updated === true && (await call('/qq-free/qa')).body.entries.filter((entry) => entry.question === '缇よ鏄粈涔?).length === 1)
check('闂瓟搴撹繘鍏ョ郴缁熸彁绀?, qaLibrary.text({}).includes('缇よ鏄粈涔?))
const qaId = result.body.entry.id
result = await call('/qq-free/qa/lookup', 'POST', { question: '杩欎釜缇ょ殑缇よ鏄粈涔? })
check('闂瓟搴撳懡涓?, result.status === 200 && result.body.matched === true)
result = await call('/qq-free/qa/lookup', 'POST', { question: '浠婂ぉ鏅氶キ鍚冧粈涔?, fallback: true })
check('鏈懡涓洖閫€ DeepSeek', result.status === 200 && result.body.source === 'deepseek')
result = await call('/qq-free/qa', 'POST', { action: 'remove', id: qaId })
check('鍒犻櫎闂瓟鎴愬姛', result.status === 200 && result.body.stats.count === 0)

// 鈹€鈹€ AI 瀵硅瘽閫氶亾 鈹€鈹€
result = await call('/qq-free/channel', 'POST', { enabled: true })
check('鍚敤鍓嶈姹傜‘璁?, result.status === 409 && result.body.requiresConfirm === true)
result = await call('/qq-free/channel', 'POST', { enabled: true, confirm: true })
check('鍚敤閫氶亾', result.status === 200 && result.body.state.chat.enabled === true)
await sleep(120)
const ws = MockWebSocket.instances.at(-1)
check('寤虹珛缃戝叧杩炴帴', Boolean(ws) && ws.url === 'ws://mock-gateway')

if (ws) {
  ws.emit({ op: 10, d: { heartbeat_interval: 45000 } })
  await sleep(10)
  const identify = ws.sent.find((frame) => frame.op === 2)
  check('鍙戦€?Identify', identify?.d?.token === 'QQBot TOKEN')
  check('璁㈤槄缇ゆ垚鍛樹笌娑堟伅浜嬩欢', identify?.d?.intents === ((1 << 24) | (1 << 25)), String(identify?.d?.intents))
  ws.emit({ op: 0, s: 1, t: 'READY', d: { session_id: 'S1' } })
  check('READY 鍚庡凡杩炴帴', (await call('/qq-free/state')).body.chat.state === 'connected')

  const beforeC2C = sent.length
  ws.emit({ op: 0, s: 2, t: 'C2C_MESSAGE_CREATE', d: { id: 'EV-1', content: '浣犲ソ', author: { user_openid: 'USER1' } } })
  await sleep(150)
  check('绉佽亰鑷姩鍥炲', sent.slice(beforeC2C).some((item) => item.target.endsWith('/v2/users/USER1/messages') && item.body?.msg_id === 'EV-1'))

  const beforeDup = sent.length
  ws.emit({ op: 0, s: 3, t: 'C2C_MESSAGE_CREATE', d: { id: 'EV-1', content: '浣犲ソ', author: { user_openid: 'USER1' } } })
  await sleep(80)
  check('閲嶅浜嬩欢鍘婚噸', sent.length === beforeDup)

  result = await call('/qq-free/qa', 'POST', { action: 'add', question: '浣犲ソ', answer: '搴撶瓟妗堜笉搴斿嚭鐜? })
  check('鍔犲叆鍚屽悕闂瓟鐢ㄤ簬楠岃瘉寮哄埗 DeepSeek', result.status === 200)
  const beforeGroup = sent.length
  ws.emit({ op: 0, s: 4, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-2', content: '<@BOT> 浣犲ソ', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(150)
  const groupReply = sent.slice(beforeGroup).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-2')
  check('缇?@ 鑷姩鍥炲', Boolean(groupReply))
  check('缇ゅ洖澶嶇敤 Markdown @ 鎻愰棶浜?, groupReply?.body?.msg_type === 2 && groupReply.body.markdown.content.includes('<qqbot-at-user id="ASKER1"/>'), JSON.stringify(groupReply?.body))
  check('闂瓟搴撳懡涓椂浼樺厛浣跨敤搴撶瓟妗?, Boolean(groupReply) && groupReply.body.markdown.content.includes('搴撶瓟妗?) && !groupReply.body.markdown.content.includes('鎽搁奔'), JSON.stringify(groupReply?.body))
  check('闂瓟搴撳懡涓褰?source=library', (await call('/qq-free/state')).body.chatLog.some((entry) => entry.question === '浣犲ソ' && entry.source === 'library'))

  ws.emit({ op: 0, s: 6, t: 'GROUP_ADD_ROBOT', d: { group_openid: 'NEWGROUPOPENID99999', group_name: '鏂扮兢' } })
  await sleep(300)
  check('鏈哄櫒浜鸿鎷夎繘鏂扮兢鍚庤嚜鍔ㄥ嚭鐜板湪鐩爣閲?, (await call('/qq-free/state')).body.targets.some((target) => target.openid === 'NEWGROUPOPENID99999'))
  check('鏂扮兢榛樿灞忚斀鍏ㄩ儴鍔熻兘', (await call('/qq-free/state')).body.groupBlocks.some((entry) => entry.groupOpenid === 'NEWGROUPOPENID99999' && entry.all === true))
  // 鏂扮兢鏄€屽叏閮ㄥ睆钄姐€嶇姸鎬侊紝浣嗗紑鍔熻兘鎻愮ず蹇呴』鐓ф牱鍙戝緱鍑哄幓锛堝惁鍒欑兢涓讳笉鐭ラ亾瑕佹壘涓讳汉锛?  const joinBannerMsg = sent.find((item) => item.target.endsWith('/v2/groups/NEWGROUPOPENID99999/messages') && item.body?.content === '璇峰姞涓讳汉3645411938寮€鍚姛鑳?)
  check('鏈哄櫒浜鸿繘鏂扮兢鍏堝彂銆岃鍔犱富浜?645411938寮€鍚姛鑳姐€?, Boolean(joinBannerMsg), JSON.stringify(sent.filter((item) => String(item.target).includes('NEWGROUPOPENID99999')).map((i) => i.body)))
  check('寮€鍔熻兘鎻愮ず涓嶅彈銆屽叏閮ㄥ睆钄姐€嶉檺鍒?, Boolean(joinBannerMsg) && joinBannerMsg.body?.msg_type === 0)
  // 鍚屼竴涓兢涓嶉噸澶嶅埛锛氬啀鏉ヤ竴娆″叆缇や簨浠朵篃鍙彂涓€鏉?  const beforeBannerAgain = sent.length
  ws.emit({ op: 0, s: 6, t: 'GROUP_ADD_ROBOT', d: { group_openid: 'NEWGROUPOPENID99999', group_name: '鏂扮兢' } })
  await sleep(250)
  check('鍚屼竴涓兢鍙彁绀轰竴娆★紝涓嶉噸澶嶅埛',
    sent.slice(beforeBannerAgain).filter((item) => String(item.target).includes('NEWGROUPOPENID99999')).length === 0,
    JSON.stringify(sent.slice(beforeBannerAgain).map((item) => item.target)))
  // 鏈哄櫒浜鸿绉诲嚭缇ゅ悗鍐嶆杩涚兢锛氳閲嶆柊鍙戞彁绀?  ws.emit({ op: 0, s: 7, t: 'GROUP_DEL_ROBOT', d: { group_openid: 'NEWGROUPOPENID99999' } })
  await sleep(150)
  ws.emit({ op: 0, s: 8, t: 'GROUP_ADD_ROBOT', d: { group_openid: 'NEWGROUPOPENID99999', group_name: '鏂扮兢' } })
  await sleep(250)
  check('琚Щ鍑虹兢鍚庡啀娆¤繘缇や細閲嶅彂鎻愮ず',
    sent.some((item) => item.target.endsWith('/v2/groups/NEWGROUPOPENID99999/messages') && item.body?.content === '璇峰姞涓讳汉3645411938寮€鍚姛鑳?
      && sent.filter((entry) => entry.target.endsWith('/v2/groups/NEWGROUPOPENID99999/messages') && entry.body?.content === '璇峰姞涓讳汉3645411938寮€鍚姛鑳?).length === 2))
  // 鏂囨鍙湪閰嶇疆閲屾敼
  await call('/qq-free/config', 'POST', { joinBannerText: '璇疯仈绯讳富浜哄紑鍚姛鑳?3645411938' })
  ws.emit({ op: 0, s: 6, t: 'GROUP_ADD_ROBOT', d: { group_openid: 'NEWGROUPOPENID88888', group_name: '鏂扮兢2' } })
  await sleep(250)
  check('寮€鍔熻兘鎻愮ず鏂囨鍙嚜瀹氫箟',
    sent.some((item) => item.target.endsWith('/v2/groups/NEWGROUPOPENID88888/messages') && item.body?.content === '璇疯仈绯讳富浜哄紑鍚姛鑳?3645411938'))
  await call('/qq-free/config', 'POST', { joinBannerText: '璇峰姞涓讳汉3645411938寮€鍚姛鑳? })

  const beforeChat = sent.length
  ws.emit({ op: 0, s: 5, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CHAT', content: '<@BOT> 浠婂ぉ濂界疮', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(180)
  const chatReply = sent.slice(beforeChat).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHAT')
  check('闂茶亰鐢ㄦ櫤鑳戒綋浜鸿鍥炲', Boolean(chatReply) && (await call('/qq-free/state')).body.chatLog.some((entry) => entry.question === '浠婂ぉ濂界疮' && entry.source === 'agent'))
  check('璁板綍缇ゆ垚鍛樼洰褰?, (await call('/qq-free/state')).body.members.some((member) => member.openid === 'ASKER1'))

  // 闂茶亰閲屽嚭鐜伴棶绛斿簱闂鏃朵篃瑕佺敤搴撶瓟妗堬紙涓嶈鍒嗙被鍣ㄨ鍒ゆ垚绾棽鑱婏級
  await call('/qq-free/qa', 'POST', { action: 'add', question: '鎽搁奔鎬庝箞鎽?, answer: '搴撻噷鐨勬懜楸肩瓟妗?, keywords: '鎽搁奔' })
  const beforeChatQa = sent.length
  ws.emit({ op: 0, s: 44, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CHAT-QA', content: '<@BOT> 浠婂ぉ鎽搁奔鍚?, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(200)
  const chatQaReply = sent.slice(beforeChatQa).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHAT-QA')
  check('闂茶亰璇皵鐨勯棶棰樹篃浼樺厛鐢ㄩ棶绛斿簱绛旀', Boolean(chatQaReply) && JSON.stringify(chatQaReply.body).includes('搴撻噷鐨勬懜楸肩瓟妗?), JSON.stringify(chatQaReply?.body))

  // 闂瓟搴撲笁绉嶈Е鍙戞柟寮?  // 1) 鍙鍏抽敭璇嶏細闂茶亰閲屾彁鍒板叧閿瘝涓嶈Е鍙戯紝鏁村彞鍛戒腑鎵嶈Е鍙?  await call('/qq-free/qa', 'POST', { action: 'trigger-mode', mode: 'keyword' })
  const beforeModeKeyword = sent.length
  ws.emit({ op: 0, s: 60, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-QA-MIX', content: '<@BOT> 浠婂ぉ鎽搁奔鍚?, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(200)
  const mixedReply = sent.slice(beforeModeKeyword).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QA-MIX')
  check('鍙鍏抽敭璇嶏細闂茶亰閲屽甫鍏抽敭璇嶄笉鐢ㄥ簱绛旀', !JSON.stringify(mixedReply?.body ?? {}).includes('搴撻噷鐨勬懜楸肩瓟妗?), JSON.stringify(mixedReply?.body))
  const beforeModeKeywordHit = sent.length
  ws.emit({ op: 0, s: 61, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-QA-EXACT', content: '<@BOT> 鎽搁奔', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(200)
  const exactReply = sent.slice(beforeModeKeywordHit).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QA-EXACT')
  check('鍙鍏抽敭璇嶏細鏁村彞鍛戒腑鍏抽敭璇嶇敤搴撶瓟妗?, JSON.stringify(exactReply?.body ?? {}).includes('搴撻噷鐨勬懜楸肩瓟妗?), JSON.stringify(exactReply?.body))

  // 2) 鍙 @鏈哄櫒浜猴細鏈?@ 鏃剁敤瀹芥澗鍖归厤涔熶笉瑙﹀彂
  await call('/qq-free/qa', 'POST', { action: 'trigger-mode', mode: 'at' })
  const beforeModeAt = sent.length
  ws.emit({ op: 0, s: 62, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-QA-NOAT', content: '鎽搁奔', group_openid: GROUP, mentions: [], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(200)
  check('鍙 @鏈哄櫒浜猴細鏈?@ 涓嶅洖澶?, sent.slice(beforeModeAt).length === 0, JSON.stringify(sent.slice(beforeModeAt).map((i) => i.body)))

  // 3) 涓よ€呴兘璁わ細@ 鏃跺鏉惧尮閰嶇敓鏁?  await call('/qq-free/qa', 'POST', { action: 'trigger-mode', mode: 'both' })
  const beforeModeBoth = sent.length
  ws.emit({ op: 0, s: 63, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-QA-BOTH', content: '<@BOT> 浠婂ぉ鎽搁奔鍚?, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(200)
  const bothReply = sent.slice(beforeModeBoth).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QA-BOTH')
  check('涓よ€呴兘璁わ細@ 鏃跺鏉惧尮閰嶇敤搴撶瓟妗?, JSON.stringify(bothReply?.body ?? {}).includes('搴撻噷鐨勬懜楸肩瓟妗?), JSON.stringify(bothReply?.body))
  check('闂瓟瑙﹀彂鏂瑰紡瀛樿繘閰嶇疆', (await call('/qq-free/state')).body.qaTriggerMode === 'both')

  // 妯″瀷杩斿洖绌烘枃鏈椂瑕佹湁鍏滃簳鎻愮ず锛屼笉鑳介潤榛樹笉鍥炲
  llmEmpty = true
  const beforeEmpty = sent.length
  ws.emit({ op: 0, s: 43, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-EMPTY', content: '<@BOT> 绌哄洖澶嶆祴璇?, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ASKER1', member_role: 'member' } } })
  await sleep(400)
  llmEmpty = false
  const emptyReply = sent.slice(beforeEmpty).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-EMPTY')
  check('妯″瀷绌哄洖澶嶆椂鍙戦€佸厹搴曟彁绀?, Boolean(emptyReply) && JSON.stringify(emptyReply.body).includes('璧扮'), JSON.stringify(emptyReply?.body))

  // 鏄电О閲屽甫涓嶅彲瑙佸瓧绗︽椂锛岀姸鎬佹帴鍙ｈ缁欏嚭鑳芥樉绀虹殑鎴愬憳鍚嶏紙涓嶈兘绌虹櫧鍚?/ bidi 涔辩爜锛?  ws.emit({ op: 0, s: 40, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-NAME1', content: '璺繃', group_openid: GROUP, mentions: [], author: { member_openid: 'BLANKNAME000123', member_nickname: '\u3164', member_role: 'member' } } })
  ws.emit({ op: 0, s: 41, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-NAME2', content: '璺繃', group_openid: GROUP, mentions: [], author: { member_openid: 'BIDIMEMBER01', member_nickname: '涓婁紶-Komorebi\u1160\u2067~鍠礬u2067\u202D', member_role: 'member' } } })
  await sleep(120)
  const nameState = (await call('/qq-free/state')).body
  const blankMember = nameState.members.find((member) => member.openid === 'BLANKNAME000123')
  const bidiMember = nameState.members.find((member) => member.openid === 'BIDIMEMBER01')
  check('绌虹櫧鏄电О涓嶄細鏄剧ず鎴愮┖鐧藉悕', Boolean(blankMember) && blankMember.name.trim().length > 0, JSON.stringify(blankMember))
  check('绌虹櫧鏄电О鍥為€€鍒?openid 灏惧彿', blankMember?.name === '鎴愬憳000123', JSON.stringify(blankMember))
  check('鏄电О閲岀殑鍙屽悜/闆跺瀛楃琚竻鎺?, bidiMember?.name === '涓婁紶-Komorebi~鍠?, JSON.stringify(bidiMember))
  // 鏄电О缂哄け鏃朵笉鎶?32 浣?openid 褰撳悕瀛楋紱涔嬪悗琚?@ 鍒帮紙mention 甯︽樀绉帮級鏃惰ˉ鍏ㄥ悕瀛?  const blankRaw = JSON.parse(readFileSync(join(dataRoot, '.qq-free', 'state.json'), 'utf8'))
    .members.find((member) => member.openid === 'BLANKNAME000123')
  check('缂烘樀绉版椂涓嶆妸 openid 瀛樻垚鍚嶅瓧', Boolean(blankRaw) && blankRaw.name !== blankRaw.openid, JSON.stringify(blankRaw))
  ws.emit({ op: 0, s: 42, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-MENTION-NAME', content: '<@BLANKNAME000123> 浣犲ソ', group_openid: GROUP, mentions: [{ member_openid: 'BLANKNAME000123', member_nickname: '琚ˉ鍏ㄧ殑鍚嶅瓧' }], author: { member_openid: 'NORMALUSER1', member_nickname: '璺汉鐢?, member_role: 'member' } } })
  await sleep(120)
  const namedAfterMention = (await call('/qq-free/state')).body.members.find((member) => member.openid === 'BLANKNAME000123')
  check('琚?@ 鍒版椂鐢?mention 閲岀殑鏄电О琛ュ叏鍚嶅瓧', namedAfterMention?.name === '琚ˉ鍏ㄧ殑鍚嶅瓧', JSON.stringify(namedAfterMention))
  // 鍚庣画浜嬩欢娌″甫鏄电О鏃讹紝涓嶈兘鎶婂凡缁忕煡閬撶殑鍚嶅瓧瑕嗙洊鎴愮┖
  ws.emit({ op: 0, s: 45, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-NAME3', content: '闅忎究璇翠竴鍙?, group_openid: GROUP, mentions: [], author: { member_openid: 'BLANKNAME000123', member_nickname: '', member_role: 'member' } } })
  await sleep(120)
  const keptName = (await call('/qq-free/state')).body.members.find((member) => member.openid === 'BLANKNAME000123')
  check('娌″甫鏄电О鐨勪簨浠朵笉浼氭竻鎺夊凡鐭ュ悕瀛?, keptName?.name === '琚ˉ鍏ㄧ殑鍚嶅瓧', JSON.stringify(keptName))
  // 鎴愬憳杩?閫€缇ゆ棩蹇楃敤鍚嶅瓧锛屼笉鐢?32 浣?openid
  ws.emit({ op: 0, s: 43, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'LOGNAME0000000001', username: '鏃ュ織鏂颁汉', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(150)
  ws.emit({ op: 0, s: 44, t: 'GROUP_MEMBER_REMOVE', d: { group_openid: GROUP, member_openid: 'LOGNAME0000000001' } })
  await sleep(120)
  const memberLogs = (await call('/qq-free/state')).body.log.filter((entry) => entry.kind === 'member-add' || entry.kind === 'member-remove')
  check('鎴愬憳鍙樺姩鏃ュ織鏄剧ず鍚嶅瓧鑰屼笉鏄?openid', memberLogs.some((entry) => entry.text.includes('鏃ュ織鏂颁汉') && !entry.text.includes('LOGNAME0000000001'))
    && memberLogs.some((entry) => entry.kind === 'member-remove' && entry.text.includes('鏃ュ織鏂颁汉')), JSON.stringify(memberLogs.slice(-3)))

  const chatState = (await call('/qq-free/state')).body
  check('闂瓟鍐欏叆瀵硅瘽璁板綍', chatState.chatLog.some((entry) => entry.question.includes('浣犲ソ') && entry.answer.length > 0))
  check('瀵硅瘽鍐欏叆宸ヤ綔鍖烘枃浠?, existsSync(join(dataRoot, 'qq-replies.md')) && readFileSync(join(dataRoot, 'qq-replies.md'), 'utf8').includes('浣犲ソ'))

  const beforePlain = sent.length
  ws.emit({ op: 0, s: 5, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-3', content: '璺汉娑堟伅', group_openid: GROUP, mentions: [] } })
  await sleep(80)
  check('鏅€氱兢娑堟伅涓嶅洖澶?, sent.length === beforePlain)

  const beforeBot = sent.length
  ws.emit({ op: 0, s: 6, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-BOT', content: 'Q缇ょ瀹舵彁閱?, group_openid: GROUP, mentions: [], author: { member_openid: 'QGROUPBOT1', bot: true, member_role: 'member' } } })
  ws.emit({ op: 0, s: 7, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-ATALL', content: '<@all> 鍏ㄤ綋閫氱煡', group_openid: GROUP, mentions: [{ scope: 'all' }], author: { member_openid: 'NORMALUSER1', member_role: 'member' } } })
  await sleep(150)
  check('灞忚斀鍏朵粬鏈哄櫒浜哄拰 @鎵€鏈変汉 娑堟伅', sent.length === beforeBot)

  const beforeOtherBot = sent.length
  ws.emit({ op: 0, s: 8, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-OTHERBOT', content: '<@OTHERBOT> 浣犲ソ', group_openid: GROUP, mentions: [{ member_openid: 'OTHERBOT1', bot: true, is_you: false }], author: { member_openid: 'NORMALUSER1', member_role: 'member' } } })
  await sleep(150)
  check('@鍏朵粬鏈哄櫒浜轰笉鍥炲', sent.length === beforeOtherBot)

  result = await call('/qq-free/config', 'POST', { welcomeEnabled: true, welcomeText: '娆㈣繋 {member_openid}', welcomeGroups: [GROUP] })
  check('淇濆瓨鍏ョ兢娆㈣繋', result.status === 200 && result.body.state.welcome.enabled === true)
  const beforeWelcome = sent.length
  ws.emit({ op: 0, s: 6, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'NEW1' } })
  await sleep(150)
  const welcome = sent.slice(beforeWelcome).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const welcomeContent = String(welcome?.body?.content ?? welcome?.body?.markdown?.content ?? '')
  check('鍏ョ兢娆㈣繋宸插彂閫?, welcomeContent.includes('娆㈣繋 NEW1')
    && welcomeContent.includes('QQ鍙凤細')
    && welcomeContent.includes('QQ绛夌骇锛?)
    && welcomeContent.includes('鍏ョ兢鏃堕棿锛?)
    && !('msg_id' in welcome.body), JSON.stringify({ len: sent.slice(beforeWelcome).length, bodies: sent.slice(beforeWelcome).map(function(i){return i.body}) }))

  const beforeJoin = sent.length
  ws.emit({
    op: 0, s: 7, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'MEMBERREQ1',
      union_openid: 'UNIONREQ1',
      join_request_id: 'JOINREQ123456',
      username: '鐢宠浜?,
      apply_at: '2026-11-20T09:00:00+08:00',
      verify_info: { method: 'admin_review_qa', review_qa_list: [{ question: '浣犱负浠€涔堝姞缇?, answer: '鎯充氦娴? }] },
    },
  })
  await sleep(200)
  const joinCalls = sent.slice(beforeJoin)
  const joinNotices = joinCalls.filter((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const joinNotice = joinNotices[0]
  const joinMarkdown = String(joinNotice?.body?.markdown?.content ?? '')
  check('鍏ョ兢鐢宠閫氱煡鍜屽ご鍍忓悎骞舵垚鍚屼竴鏉℃秷鎭?, joinNotices.length === 1
    && joinNotice?.body?.msg_type === 2
    && joinMarkdown.includes('![澶村儚 #100px #100px](https://example.com/avatar.png)')
    && joinMarkdown.includes('鐢宠浜?), JSON.stringify(joinNotices.map((item) => item.body)))
  check('鍚堝苟鍚庝笉鍐嶅崟鐙笂浼?鍙戦€佷竴寮犲ご鍍忓浘鐗?, !joinCalls.some((item) => item.target.endsWith(`/v2/groups/${GROUP}/files`)),
    JSON.stringify(joinCalls.map((item) => item.target)))
  check('閫氱煡鍚敵璇锋椂闂翠笌楠岃瘉绛旀', joinMarkdown.includes('鐢宠鏃堕棿') && joinMarkdown.includes('鍥炵瓟锛氭兂浜ゆ祦'), joinMarkdown)
  check('鍏ョ兢鐢宠閫氱煡鏄剧ず QQ绛夌骇/鏈兢绛夌骇/QQ鍙凤紝涓嶆樉绀?openid', joinMarkdown.includes('QQ绛夌骇锛?) && joinMarkdown.includes('鏈兢绛夌骇锛?) && joinMarkdown.includes('QQ鍙凤細') && !joinMarkdown.includes('鎴愬憳 openid锛?) && !joinMarkdown.includes('缇?openid锛?), joinMarkdown)
  check('閫氱煡涓嶅啀鍑虹幇 <@...> 鎴栫敵璇峰彿', !joinMarkdown.includes('<@') && !joinMarkdown.includes('鐢宠鍙?), joinMarkdown)
  check('鍏ョ兢鐢宠宸茶褰?, (await call('/qq-free/state')).body.pendingJoins.length === 1)

  // 骞冲彴涓嶆敮鎸佸浘鏂囧悎骞舵椂锛氭枃瀛椼€佸ご鍍忓彧鑳藉垎寮€锛屼絾澶村儚蹇呴』寮曠敤閭ｆ潯鏂囧瓧
  richRejected = true
  const beforeSplit = sent.length
  ws.emit({
    op: 0, s: 7, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'MEMBERREQ2',
      join_request_id: 'JOINREQ222222',
      username: '鎷嗗紑鍙戦€?,
      apply_at: '2026-11-22T10:00:00+08:00',
    },
  })
  await sleep(250)
  richRejected = false
  const splitCalls = sent.slice(beforeSplit).filter((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const splitText = splitCalls.find((item) => item.body?.msg_type === 0 && item.body?.content?.includes('鎷嗗紑鍙戦€?))
  const splitUpload = sent.slice(beforeSplit).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/files`))
  const splitImage = splitCalls.find((item) => item.body?.msg_type === 7 && item.body?.media?.file_info === 'F1')
  check('鍥炬枃鍚堝苟琚嫆鏃舵枃瀛楃収甯稿彂鍑?, Boolean(splitText) && Boolean(splitUpload), JSON.stringify(splitCalls.map((item) => item.body)))
  check('鍒嗗紑鐨勫ご鍍忔秷鎭紩鐢ㄤ簡鍓嶉潰閭ｆ潯鏂囧瓧', Boolean(splitImage)
    && /^MSG-/.test(String(splitImage?.body?.message_reference?.message_id ?? '')), JSON.stringify(splitImage?.body))

  ws.emit({
    op: 0, s: 7, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'MEMBERREQ1',
      union_openid: 'UNIONREQ1',
      join_request_id: 'JOINREQ999999',
      username: '鐢宠浜猴紙鍐嶆鐢宠锛?,
      apply_at: '2026-11-21T00:00:00+08:00',
      verify_info: { verify_message: '鎯充氦娴?, review_qa_list: [{ question: '闂', answer: '鎯充氦娴? }] },
    },
  })
  await sleep(120)
  const dedupedJoin = (await call('/qq-free/state')).body.pendingJoins
  check('鍚屼竴涓?QQ 鐨勫叆缇ょ敵璇峰彧淇濈暀涓€鏉?, dedupedJoin.filter((entry) => entry.memberOpenid === 'MEMBERREQ1').length === 1
    && dedupedJoin.find((entry) => entry.memberOpenid === 'MEMBERREQ1')?.joinRequestId === 'JOINREQ999999')

  result = await call('/qq-free/group-admin', 'POST', { action: 'list', groupOpenid: GROUP })
  check('鎷夊彇鍏ョ兢鐢宠鍒楄〃', result.status === 200 && result.body.list.length === 1 && result.body.list[0].member_openid === 'REQ2')
  check('鏈悓鎰忕殑鐢宠涓嶈鑷姩鍒犻櫎', (await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'MEMBERREQ1'))

  const beforeDeny = sent.length
  ws.emit({
    op: 0, s: 8, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-CMD0', content: '鍚屾剰 鐢宠浜?, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_role: 'member' } },
  })
  await sleep(100)
  check('闈炵鐞嗗憳鍛戒护琚嫆缁?, sent.slice(beforeDeny).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CMD0' && item.body?.content?.includes('鍙湁缇や富銆佺鐞嗗憳鎴栦唬绠?)))

  result = await call('/qq-free/group-managers', 'POST', { action: 'save', groupOpenid: GROUP, memberOpenid: 'DELEGATE1', name: '浠ｇ' })
  check('娣诲姞浠ｇ', result.status === 200 && result.body.state.groupManagers.some((entry) => entry.memberOpenid === 'DELEGATE1'))
  const beforeDelegate = sent.length
  ws.emit({
    op: 0, s: 8, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-DELEGATE', content: '缇や俊鎭?, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'DELEGATE1', member_role: 'member' } },
  })
  await sleep(150)
  const delegateReply = sent.slice(beforeDelegate).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-DELEGATE')
  check('浠ｇ鍙幏鍙栫兢淇℃伅', Boolean(delegateReply) && delegateReply.body.content.includes('缇?openid锛?) && delegateReply.body.content.includes(GROUP)
    && delegateReply.body.content.includes('缇ゅ悕绉帮細')
    && delegateReply.body.content.includes('寤虹兢鏃堕棿锛?)
    && delegateReply.body.content.includes('缇ゆ垚鍛橈細'), JSON.stringify(delegateReply?.body))
  await call('/qq-free/group-managers', 'POST', { action: 'remove', groupOpenid: GROUP, memberOpenid: 'DELEGATE1' })

  const beforeCommand = sent.length
  ws.emit({
    op: 0, s: 9, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-CMD1', content: '鍚屾剰 鐢宠浜?, group_openid: GROUP, mentions: [], author: { member_role: 'admin', member_nickname: '娴嬭瘯绠＄悊鍛? } },
  })
  await sleep(150)
  const commandReply = sent.slice(beforeCommand).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  check('缇ゅ唴绠＄悊鍛樸€屽悓鎰忋€嶇敓鏁?, sent.some((item) => item.target.includes('/approval_join_request/MEMBERREQ1') && item.body?.op === 'approve')
    && commandReply?.body?.msg_id === 'EV-CMD1' && commandReply?.body?.content.includes('宸茬敱 娴嬭瘯绠＄悊鍛?閫氳繃'), JSON.stringify(commandReply?.body))

  // 缇ょ鐞嗘寚浠わ細涓嶉渶瑕?/锛屼篃涓嶉渶瑕?@鏈哄櫒浜猴紱@ 鐩爣鎴愬憳鐢ㄥ畼鏂?<qqbot-at-user/> 褰㈠紡
  const beforeMute = sent.length
  ws.emit({
    op: 0, s: 70, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-MUTE-NOSLASH', content: '绂?<qqbot-at-user id="MUTETARGET1"/> 30', group_openid: GROUP,
      mentions: [{ member_openid: 'MUTETARGET1', username: '琚瑷€' }],
      author: { member_openid: 'ADMIN1', member_role: 'admin', member_nickname: '绠＄悊' },
    },
  })
  await sleep(180)
  const muteCallNoSlash = sent.slice(beforeMute).find((item) => item.target.includes('/restrict_chat_setting') && JSON.stringify(item.body || {}).includes('MUTETARGET1'))
  const muteReplyNoSlash = sent.slice(beforeMute).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-MUTE-NOSLASH')
  check('缇ょ鐞嗘寚浠や笉闇€瑕?/ 涔熶笉闇€瑕?@鏈哄櫒浜猴紙绂?@x 30锛?, Boolean(muteCallNoSlash) && Boolean(muteReplyNoSlash), JSON.stringify(muteReplyNoSlash?.body))

  const beforeMuteSlash = sent.length
  ws.emit({
    op: 0, s: 71, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-MUTE-SLASH', content: '/绂?<qqbot-at-user id="MUTETARGET2"/> 30', group_openid: GROUP,
      mentions: [{ member_openid: 'MUTETARGET2', username: '琚瑷€2' }],
      author: { member_openid: 'ADMIN1', member_role: 'admin', member_nickname: '绠＄悊' },
    },
  })
  await sleep(180)
  const muteCallSlash = sent.slice(beforeMuteSlash).find((item) => item.target.includes('/restrict_chat_setting') && JSON.stringify(item.body || {}).includes('MUTETARGET2'))
  check('缇ょ鐞嗘寚浠ゅ姞 / 涔熻兘璇嗗埆', Boolean(muteCallSlash), JSON.stringify(muteCallSlash?.body))
  check('鍛戒护澶勭悊鍚庣敵璇峰凡绉婚櫎', !(await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'MEMBERREQ1'))

  result = await call('/qq-free/group-admin', 'POST', {
    action: 'approve', groupOpenid: GROUP, memberOpenid: 'MEMBERREQ1', joinRequestId: 'JOINREQ123456', operator: '娴嬭瘯绠＄悊鍛?,
  })
  check('閫氳繃鍏ョ兢鐢宠', result.status === 200 && sent.find((item) => item.target.includes('/approval_join_request/MEMBERREQ1'))?.body?.op === 'approve')
  check('瀹℃壒璁板綍鎿嶄綔浜?, result.body.operator === '娴嬭瘯绠＄悊鍛? && (await call('/qq-free/state')).body.lastApproval?.operator === '娴嬭瘯绠＄悊鍛?)

  // 鍏ョ兢闂瓟鑷姩閫氳繃锛氱瓟妗堜竴鑷寸洿鎺ュ悓鎰忥紝涓嶄竴鑷寸户缁汉宸?  result = await call('/qq-free/join-answer', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, question: '鍏ョ兢鏆楀彿鏄粈涔?, answer: '鑺濋夯寮€闂? })
  check('淇濆瓨鍏ョ兢闂瓟', result.status === 200 && result.body.state.joinAnswers[GROUP]?.answer === '鑺濋夯寮€闂?)
  // 鎸?QQ 璧勬枡鍗＄瓑绾ц嚜鍔ㄥ悓鎰忓叆缇わ紙姣忕兢鐙珛锛?  result = await call('/qq-free/join-level', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, minLevel: 25 })
  check('淇濆瓨鎸?QQ 绛夌骇鑷姩鍚屾剰', result.status === 200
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
      username: '绛斿鐨勪汉',
      verify_info: { verify_message: ' 鑺濋夯寮€闂?' },
    },
  })
  await sleep(250)
  const autoApproveCall = sent.slice(beforeAuto).find((item) => item.method === 'POST' && item.target.includes('/approval_join_request/MEMBERAUTO1'))
  check('绛旀涓€鑷磋嚜鍔ㄩ€氳繃鍏ョ兢鐢宠', Boolean(autoApproveCall) && autoApproveCall.body?.op === 'approve' && autoApproveCall.body?.join_request_id === 'JOINAUTO1', JSON.stringify(autoApproveCall?.body))
  check('鑷姩閫氳繃鍚庝笉鐣欏緟澶勭悊鐢宠', !(await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'MEMBERAUTO1'))
  check('鑷姩閫氳繃璁板綍鎿嶄綔浜?, (await call('/qq-free/state')).body.lastApproval?.operator === '鑷姩楠岃瘉')
  const beforeAutoQa = sent.length
  ws.emit({
    op: 0, s: 9, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'MEMBERAUTO2',
      join_request_id: 'JOINAUTO2',
      username: '绛斿鐨勪汉浜?,
      verify_info: { review_qa_list: [{ question: '鏆楀彿', answer: '鑺濋夯 寮€闂? }] },
    },
  })
  await sleep(250)
  check('闂瓟鍒楄〃绛旀涔熻兘鑷姩閫氳繃', sent.slice(beforeAutoQa).some((item) => item.target.includes('/approval_join_request/MEMBERAUTO2')))
  const beforeAutoBad = sent.length
  ws.emit({
    op: 0, s: 9, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'MEMBERBAD1',
      join_request_id: 'JOINBAD1',
      username: '绛旈敊鐨勪汉',
      verify_info: { verify_message: '寮€閿欓棬' },
    },
  })
  await sleep(200)
  check('绛旀涓嶄竴鑷翠粛杞汉宸ュ鎵?, !sent.slice(beforeAutoBad).some((item) => item.target.includes('/approval_join_request/MEMBERBAD1'))
    && (await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'MEMBERBAD1'))
  await call('/qq-free/join-answer', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, question: '鍏ョ兢鏆楀彿鏄粈涔?, answer: '鑺濋夯寮€闂? })
  const beforeAutoOff = sent.length
  ws.emit({
    op: 0, s: 9, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'MEMBEROFF1',
      join_request_id: 'JOINOFF1',
      username: '鍏抽棴鍚?,
      verify_info: { verify_message: '鑺濋夯寮€闂? },
    },
  })
  await sleep(200)
  check('鍏抽棴鑷姩閫氳繃鍚庝笉鍐嶈嚜鍔ㄥ悓鎰?, !sent.slice(beforeAutoOff).some((item) => item.target.includes('/approval_join_request/MEMBEROFF1')))

  // 鈹€鈹€ 缁勫悎瑙勫垯锛氱瓑绾у鏍稿紑鐫€鏃讹紝绛旀瀵逛絾绛夌骇娌″埌涓嶅鐞嗭紱star+绛夌骇鍚屾椂寮€涔熶笉澶勭悊 鈹€鈹€
  await call('/qq-free/join-answer', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, question: '鍏ョ兢鏆楀彿鏄粈涔?, answer: '鑺濋夯寮€闂? })
  await call('/qq-free/join-level', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, minLevel: 25 })
  // 鏈汉鏈湴鎴愬憳璁板綍閲岀殑 QQ 绛夌骇鏄?24锛堜綆浜?25锛夆啋 绛旀瀵逛篃涓嶈鑷姩鍚屾剰
  const beforeLowLevel = sent.length
  ws.emit({
    op: 0, s: 9, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINLOWLV', username: '鐩爣', verify_info: { verify_message: '鑺濋夯寮€闂? } },
  })
  await sleep(400)
  check('绛夌骇瀹℃牳寮€鐫€锛氱瓟妗堝浣嗙瓑绾ф病鍒?鈫?涓嶈嚜鍔ㄥ悓鎰忋€佷篃涓嶆嫆缁?,
    !sent.slice(beforeLowLevel).some((item) => item.target.includes('/approval_join_request/TARGET123456')),
    JSON.stringify(sent.slice(beforeLowLevel).map((item) => ({ t: item.target, b: item.body }))))
  // star 瀹℃牳涔熸墦寮€ 鈫?鍚屾椂寮€鐫€涓ゆ潯灏变笉澶勭悊锛屼篃涓嶅幓鏌?star
  await call('/qq-free/join-star', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, repoUrl: 'https://github.com/owner/proj' })
  githubCalls.length = 0
  const beforeBothOn = sent.length
  ws.emit({
    op: 0, s: 9, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'MEMBERBOTH1', join_request_id: 'JOINBOTH1', username: '鍙屽紑鐨勪汉', verify_info: { verify_message: '鑺濋夯寮€闂? } },
  })
  await sleep(400)
  check('star+绛夌骇鍚屾椂寮€锛氫笉鑷姩鍚屾剰銆佷篃涓嶆嫆缁?,
    !sent.slice(beforeBothOn).some((item) => item.target.includes('/approval_join_request/MEMBERBOTH1')),
    JSON.stringify(sent.slice(beforeBothOn).map((item) => ({ t: item.target, b: item.body }))))
  check('star+绛夌骇鍚屾椂寮€锛氫笉鍘绘煡 GitHub star', githubCalls.length === 0, JSON.stringify(githubCalls))
  check('star+绛夌骇鍚屾椂寮€锛氱敵璇风暀鍦ㄥ緟澶勭悊鍒楄〃锛堣浆浜哄伐锛?,
    (await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'MEMBERBOTH1'))
  await call('/qq-free/join-star', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, repoUrl: 'https://github.com/owner/proj' })
  await call('/qq-free/join-level', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, minLevel: 25 })
  await call('/qq-free/join-answer', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, question: '鍏ョ兢鏆楀彿鏄粈涔?, answer: '鑺濋夯寮€闂? })
  await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'MEMBERBOTH1' })
  await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'MEMBERBAD1' })
  await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'MEMBEROFF1' })

  // 鈹€鈹€ GitHub star 鍏ョ兢瀹℃牳锛堟瘡缇ょ嫭绔嬮」鐩級 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
  result = await call('/qq-free/join-star', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, repoUrl: 'https://github.com/owner/proj' })
  check('淇濆瓨鏈兢 GitHub star 瀹℃牳', result.status === 200 && result.body.state.joinStarRules[GROUP]?.enabled === true && result.body.state.joinStarRules[GROUP]?.repoUrl === 'https://github.com/owner/proj')
  // 宸?star 鈫?鑷姩鍚屾剰
  githubCalls.length = 0
  const beforeStar = sent.length
  ws.emit({
    op: 0, s: 91, t: 'GROUP_JOIN_REQUEST',
    d: {
      group_openid: GROUP,
      member_openid: 'STARMEMBER1',
      join_request_id: 'JOINSTAR1',
      username: 'star 鐢ㄦ埛',
      verify_info: { review_qa_list: [{ question: 'GitHub username', answer: 'octocat' }] },
    },
  })
  await sleep(300)
  check('宸?star 鑷姩鍚屾剰鍏ョ兢', sent.slice(beforeStar).some((item) => item.target.includes('/approval_join_request/STARMEMBER1') && item.body?.op === 'approve'))
  check('鏍稿璧颁簡 GitHub 鐢ㄦ埛涓?star 鎺ュ彛', githubCalls.some((url) => url.includes('/users/octocat')) && githubCalls.some((url) => url.includes('/users/octocat/starred')))
  // 鏌ユ棤姝や汉 鈫?缇ら噷鎻愮ず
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
  check('GitHub 鏌ユ棤姝や汉鏃剁兢閲屾彁绀?, Boolean(ghostNotice), JSON.stringify(sent.slice(beforeGhost).map((item) => item.body?.content)))
  // 娌″～ username 鈫?缇ら噷鎻愮ず濉啓
  const beforeStarEmpty = sent.length
  ws.emit({
    op: 0, s: 93, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'STARMEMBER3', join_request_id: 'JOINSTAR3', username: '娌″～鐨勪汉', verify_info: { verify_message: '鎴戞兂杩涚兢' } },
  })
  await sleep(300)
  check('娌″～ GitHub username 鏃剁兢閲屾彁绀哄～鍐?, sent.slice(beforeStarEmpty).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && String(item.body?.content ?? '').includes('GitHub username')))
  // 鍏虫帀鏈兢瀹℃牳锛岄伩鍏嶅奖鍝嶅悗缁祴璇?  await call('/qq-free/join-star', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, repoUrl: 'https://github.com/owner/proj' })
  await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'STARMEMBER2' })
  await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'STARMEMBER3' })

  result = await call('/qq-free/group-admin', 'POST', { action: 'mute', groupOpenid: GROUP, memberOpenid: 'MEMBERREQ1', minutes: 30 })
  const muteCall = sent.filter((item) => item.target.includes('/restrict_chat_setting')).at(-1)
  check('绂佽█鎴愬憳', result.status === 200 && muteCall?.body?.members?.[0]?.op === 'add')

  result = await call('/qq-free/group-admin', 'POST', { action: 'unmute', groupOpenid: GROUP, memberOpenid: 'MEMBERREQ1' })
  const unmuteCall = sent.filter((item) => item.target.includes('/restrict_chat_setting')).at(-1)
  check('瑙ｉ櫎绂佽█', result.status === 200 && unmuteCall?.body?.members?.[0]?.op === 'del')

  result = await call('/qq-free/group-admin', 'POST', { action: 'kick', groupOpenid: GROUP, memberOpenid: 'MEMBERREQ1' })
  check('韪㈠嚭鎴愬憳', result.status === 200 && sent.find((item) => item.target.includes('/batch_remove_members'))?.body?.member_openids?.[0] === 'MEMBERREQ1')

  result = await call('/qq-free/group-admin', 'POST', { action: 'mutes', groupOpenid: GROUP })
  check('鏌ヨ绂佽█鐘舵€?, result.status === 200 && result.body.mutes.global_rule.mode === 'none')

  const beforeMod = sent.length
  ws.emit({
    op: 0, s: 10, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-MUTE', content: '绂佽█ 30', group_openid: GROUP,
      mentions: [{ bot: true, is_you: true }, { member_openid: 'TARGET123456', is_you: false }],
      author: { member_openid: 'ADMIN1', member_role: 'admin' },
    },
  })
  await sleep(150)
  const modMute = sent.slice(beforeMod).filter((item) => item.target.includes('/restrict_chat_setting')).at(-1)
  const modReply = sent.slice(beforeMod).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-MUTE')
  check('缇ゅ唴 @鎴愬憳 绂佽█', modMute?.body?.members?.[0]?.member_openid === 'TARGET123456' && modReply?.body?.content.includes('宸茬瑷€'), JSON.stringify(modMute?.body))

  ws.emit({
    op: 0, s: 11, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-KICK', content: '韪汉', group_openid: GROUP,
      mentions: [{ bot: true, is_you: true }, { member_openid: 'TARGET123456', is_you: false }],
      author: { member_openid: 'ADMIN1', member_role: 'admin' },
    },
  })
  await sleep(150)
  const modKick = sent.filter((item) => item.target.includes('/batch_remove_members')).at(-1)
  check('缇ゅ唴 @鎴愬憳 韪汉', modKick?.body?.member_openids?.[0] === 'TARGET123456', JSON.stringify(modKick?.body))

  const beforeNoAt = sent.length
  ws.emit({
    op: 0, s: 12, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-MUTE-NOAT', content: '绂?@TARGET123456>', group_openid: GROUP,
      mentions: [{ member_openid: 'TARGET123456', is_you: false }],
      author: { member_openid: 'ADMIN2', member_nickname: '鎿嶄綔鍛?, member_role: 'admin' },
    },
  })
  await sleep(150)
  const noAtMute = sent.slice(beforeNoAt).find((item) => item.target.includes('/restrict_chat_setting'))
  const noAtReply = sent.slice(beforeNoAt).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-MUTE-NOAT')
  check('涓?@ 鏈哄櫒浜轰篃鑳界@鎴愬憳骞舵樉绀烘搷浣滀汉', noAtMute?.body?.members?.[0]?.member_openid === 'TARGET123456' && noAtReply?.body?.content?.includes('鎿嶄綔浜猴細鎿嶄綔鍛?), JSON.stringify(noAtReply?.body))

  // 銆岀@鏌愪汉60銆嶈繖绉嶄笉甯︾┖鏍肩殑鍐欐硶锛氭暟瀛楀彲閫夛紝榛樿 60 鍒嗛挓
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
  const muteAttached = await muteTrial('EV-MUTE-ATTACH', '绂?@TARGET123456>60')
  check('銆岀@鎴愬憳60銆嶆寜 60 鍒嗛挓绂佽█', muteAttached.call?.body?.members?.[0]?.member_openid === 'TARGET123456'
    && muteAttached.reply?.body?.content?.includes('60 鍒嗛挓'), JSON.stringify({ reply: muteAttached.reply?.body, call: muteAttached.call?.body }))
  const muteDefault = await muteTrial('EV-MUTE-DEFAULT', '绂?@TARGET123456>')
  check('銆岀@鎴愬憳銆嶉粯璁?60 鍒嗛挓', muteDefault.reply?.body?.content?.includes('60 鍒嗛挓'), JSON.stringify(muteDefault.reply?.body))
  const muteMinutes = await muteTrial('EV-MUTE-MINUTES', '绂佽█<@TARGET123456>25鍒嗛挓')
  check('銆岀瑷€@鎴愬憳25鍒嗛挓銆嶆寜 25 鍒嗛挓绂佽█', muteMinutes.reply?.body?.content?.includes('25 鍒嗛挓'), JSON.stringify({ reply: muteMinutes.reply?.body, call: muteMinutes.call?.body }))
  const kickAliasBefore = sent.length
  ws.emit({
    op: 0, s: 13, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-KICK-ALIAS', content: '椋?@TARGET123456>', group_openid: GROUP, mentions: [{ member_openid: 'TARGET123456', is_you: false }], author: { member_openid: 'ADMIN3', member_role: 'admin' } },
  })
  await sleep(120)
  check('銆岄@鎴愬憳銆嶄篃鑳借涪浜?, sent.slice(kickAliasBefore).some((item) => item.target.includes('/batch_remove_members') && item.body?.member_openids?.includes('TARGET123456')))

  // 缇ょ鐞嗗父寮€锛氱兢涓?绠＄悊鍛樺紩鐢ㄤ竴鏉℃秷鎭?+ @鏈哄櫒浜?鍙戙€屾挙鍥炪€嶁啋 鎾ゅ洖琚紩鐢ㄧ殑閭ｆ潯娑堟伅锛屼笉澶嶈堪
  const beforeQuoteRecall = sent.length
  ws.emit({
    op: 0, s: 14, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-RECALL',
      content: '<qqbot-at-user id="BOT"/> 鎾ゅ洖',
      group_openid: GROUP,
      mentions: [{ bot: true, is_you: true }],
      message_reference: { message_id: 'QUOTED-MSG-1' },
      author: { member_openid: 'ADMIN4', member_role: 'admin', member_nickname: '寮曠敤绠＄悊' },
    },
  })
  await sleep(200)
  const quoteRecallCalls = sent.slice(beforeQuoteRecall)
  const quoteRecallDelete = quoteRecallCalls.find((item) => item.method === 'DELETE' && item.target.includes('/messages/QUOTED-MSG-1'))
  const quoteRecallReply = quoteRecallCalls.find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-RECALL')
  check('寮曠敤娑堟伅 + @鏈哄櫒浜?鎾ゅ洖锛氭挙鍥炶寮曠敤鐨勯偅鏉?, Boolean(quoteRecallDelete)
    && String(quoteRecallReply?.body?.content ?? '').includes('宸叉挙鍥炶寮曠敤鐨勯偅鏉℃秷鎭?), JSON.stringify(quoteRecallReply?.body))
  check('寮曠敤鎾ゅ洖涓嶅杩拌鎾ゅ洖鐨勫唴瀹?, !quoteRecallCalls.some((item) => String(item.body?.content ?? '').includes('瀵规柟宸叉挙鍥?)))

  // 缇や富寮曠敤涓€鏉℃秷鎭紝鍗充娇涓?@鏈哄櫒浜?涔熺敓鏁堬紙鐢ㄦ埛瑕佹眰鐨勭敤娉曟槸銆屽紩鐢?+ /鎾ゅ洖銆嶏紝
  // 寮曠敤鏍囪鏈韩宸茬粡瓒冲鏄庣‘锛屼笉蹇呭己杩啀 @锛?  const beforeQuoteNoMention = sent.length
  ws.emit({
    op: 0, s: 15, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-NOMENTION', content: '/鎾ゅ洖', group_openid: GROUP, mentions: [],
      message_reference: { message_id: 'QUOTED-MSG-2' },
      author: { member_openid: 'ADMIN4', member_role: 'admin' },
    },
  })
  await sleep(250)
  const noMentionReply = sent.slice(beforeQuoteNoMention)
    .find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-NOMENTION')
  check('寮曠敤 + /鎾ゅ洖 涓?@鏈哄櫒浜?涔熺敓鏁?, Boolean(noMentionReply), JSON.stringify(noMentionReply?.body))

  // 瀹屽叏娌″紩鐢ㄣ€佷篃娌?@鏈哄櫒浜?鐨勩€屾挙鍥炪€嶏細涓嶅綋浣滄寚浠わ紙鍚﹀垯浼氳浼ゆ棩甯歌亰澶╋級
  const beforeQuoteBare = sent.length
  ws.emit({
    op: 0, s: 15, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-QUOTE-BARE', content: '鎾ゅ洖', group_openid: GROUP, mentions: [], author: { member_openid: 'ADMIN4', member_role: 'admin' } },
  })
  await sleep(200)
  check('娌″紩鐢ㄤ篃娌?@鏈哄櫒浜?鐨勩€屾挙鍥炪€嶄笉瑙﹀彂', !sent.slice(beforeQuoteBare)
    .some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-BARE'))

  // 鏅€氭垚鍛樺紩鐢?+ @鏈哄櫒浜?鎾ゅ洖锛氭病鏈夋潈闄?  const beforeQuoteDenied = sent.length
  ws.emit({
    op: 0, s: 16, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-DENIED', content: '<qqbot-at-user id="BOT"/> 鎾ゅ洖', group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      message_reference: { message_id: 'QUOTED-MSG-3' },
      author: { member_openid: 'NORMALUSER3', member_role: 'member' },
    },
  })
  await sleep(150)
  const quoteDeniedReply = sent.slice(beforeQuoteDenied).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-DENIED')
  check('鏅€氭垚鍛樹笉鑳藉紩鐢ㄦ挙鍥?, !sent.slice(beforeQuoteDenied).some((item) => item.method === 'DELETE')
    && String(quoteDeniedReply?.body?.content ?? '').includes('鍙湁缇や富銆佺鐞嗗憳鎴栦唬绠?), JSON.stringify(quoteDeniedReply?.body))

  // 瀹樻柟鍙粰 ref_msg_idx锛圧EFIDX_鈥?鏄储寮曪紝涓嶆槸鍙垹鐨勬秷鎭?id锛夛細涓嶈兘鎷垮畠鍘?DELETE
  const beforeQuoteExt = sent.length
  ws.emit({
    op: 0, s: 18, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-EXT', content: '<qqbot-at-user id="BOT"/> 鎾ゅ洖', group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      message_scene: { source: 'QUOTE', ext: ['msg_idx=MSGIDX-SELF', 'ref_msg_idx=REFIDX-TARGET'] },
      author: { member_openid: 'ADMIN4', member_role: 'owner' },
    },
  })
  await sleep(600)
  const quoteExtCalls = sent.slice(beforeQuoteExt)
  check('REFIDX 绱㈠紩鍜?msg_idx 閮戒笉浼氳褰撴垚娑堟伅 id 鍘诲垹',
    !quoteExtCalls.some((item) => item.method === 'DELETE' && /REFIDX|MSGIDX-SELF/.test(String(item.target ?? ''))),
    JSON.stringify(quoteExtCalls.map((item) => ({ m: item.method, t: item.target }))))
  check('瀹樻柟鍙粰绱㈠紩鏃跺洖澶嶉噷璇存槑鍗″湪鍝竴姝?, quoteExtCalls.some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`)
    && item.body?.msg_id === 'EV-QUOTE-EXT' && /灏濊瘯璁板綍|鎾ゅ洖澶辫触/.test(String(item.body?.content ?? ''))),
    JSON.stringify(quoteExtCalls.find((item) => item.body?.msg_id === 'EV-QUOTE-EXT')?.body))

  // 姝ｆ枃閲屽甫 <reply id="..."> 鐨勫啓娉曚篃瑕佽
  const beforeQuoteTag = sent.length
  ws.emit({
    op: 0, s: 19, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-TAG', content: '<reply id="REPLY-TAG-TARGET"/><qqbot-at-user id="BOT"/> 鎾ゅ洖', group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      author: { member_openid: 'ADMIN4', member_role: 'admin' },
    },
  })
  await sleep(200)
  check('姝ｆ枃 <reply id> 閲岀殑寮曠敤 id 涔熻兘鎾ゅ洖', sent.slice(beforeQuoteTag).some((item) => item.method === 'DELETE' && item.target.includes('/messages/REPLY-TAG-TARGET')),
    JSON.stringify(sent.slice(beforeQuoteTag).map((item) => item.target)))

  const beforeQuoteMissing = sent.length
  ws.emit({
    op: 0, s: 17, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-QUOTE-MISSING', content: '<qqbot-at-user id="BOT"/> 鎾ゅ洖', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ADMIN4', member_role: 'admin' } },
  })
  await sleep(150)
  const quoteMissingReply = sent.slice(beforeQuoteMissing).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-MISSING')
  check('娌″紩鐢ㄦ椂鎻愮ず鍏堝紩鐢ㄨ鎾ゅ洖鐨勬秷鎭?, String(quoteMissingReply?.body?.content ?? '').includes('璇峰厛寮曠敤'), JSON.stringify(quoteMissingReply?.body))

  ws.emit({
    op: 0, s: 12, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'MEMBERREQ2', join_request_id: 'JOINREQ654321', username: '鍙︿竴浣? },
  })
  await sleep(120)
  const replacedJoin = (await call('/qq-free/state')).body.pendingJoins
  check('鏂扮敵璇疯鏃х敵璇蜂綔搴燂紝鍙繚鐣欎竴鏉?, replacedJoin.length === 1 && replacedJoin[0].memberOpenid === 'MEMBERREQ2')
  ws.emit({ op: 0, s: 13, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'MEMBERREQ2' } })
  await sleep(120)
  check('鎴愬憳鍏ョ兢鍚庤嚜鍔ㄦ竻鎺夌敵璇?, !(await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'MEMBERREQ2'))

  result = await call('/qq-free/config', 'POST', {
    moderationEnabled: true,
    moderationGroups: [GROUP],
    bannedWords: ['鍧忚瘝'],
    moderationMuteMinutes: 5,
  })
  check('淇濆瓨杩濈璇嶈缃?, result.status === 200 && result.body.state.moderation.words.includes('鍧忚瘝'))

  // 杩濈璇嶅尮閰嶅拷鐣ョ┖鏍硷紙闃叉銆屽潖 璇嶃€嶆彃绌烘牸缁曡繃锛?  await call('/qq-free/config', 'POST', { bannedWords: ['鍧?璇?], moderationGroups: [GROUP], moderationEnabled: true })
  const beforeSpace1 = sent.length
  ws.emit({ op: 0, s: 19, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-SPACE1', content: '杩欓噷鏈夊潖璇?, group_openid: GROUP, mentions: [], author: { member_openid: 'SPACEUSER1', member_role: 'member' } } })
  await sleep(150)
  check('閰嶇疆甯︾┖鏍肩殑杩濈璇嶄篃鑳藉懡涓棤绌烘牸娑堟伅', sent.slice(beforeSpace1).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-SPACE1')))
  await call('/qq-free/config', 'POST', { bannedWords: ['鍧忚瘝'], moderationGroups: [GROUP], moderationEnabled: true })
  const beforeSpace2 = sent.length
  ws.emit({ op: 0, s: 19, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-SPACE2', content: '杩欓噷鏈?鍧?璇?, group_openid: GROUP, mentions: [], author: { member_openid: 'SPACEUSER2', member_role: 'member' } } })
  await sleep(150)
  check('娑堟伅閲屾彃绌烘牸涔熺収鏍峰懡涓繚绂佽瘝', sent.slice(beforeSpace2).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-SPACE2')))

  // 鑻辨枃澶у皬鍐?鍏ㄨ鍚岃瘝瑙嗕负鍚屼竴涓紝淇濆瓨鏃惰嚜鍔ㄥ幓閲嶅幓绌烘牸
  await call('/qq-free/config', 'POST', { bannedWords: ['lz', 'LZ', ' l z ', 'tg', 'TG', '锝岋綒'], moderationGroups: [GROUP], moderationEnabled: true })
  const savedWords = (await call('/qq-free/state')).body.moderation.words
  check('杩濈璇嶈嚜鍔ㄥ幓閲嶅幓绌烘牸锛坙z/LZ/锝岋綒銆乼g/TG 瑙嗕綔鍚屼竴涓級', savedWords.length === 2
    && savedWords.includes('lz') && savedWords.includes('tg'), JSON.stringify(savedWords))
  const beforeCase = sent.length
  ws.emit({ op: 0, s: 19, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CASE1', content: 'LZ', group_openid: GROUP, mentions: [], author: { member_openid: 'CASEUSER1', member_role: 'member' } } })
  ws.emit({ op: 0, s: 19, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CASE2', content: '锛达姬', group_openid: GROUP, mentions: [], author: { member_openid: 'CASEUSER2', member_role: 'member' } } })
  await sleep(150)
  check('缇ゅ唴鍙?LZ 鍛戒腑杩濈璇?lz', sent.slice(beforeCase).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-CASE1')))
  check('缇ゅ唴鍙戝叏瑙?TG 鍛戒腑杩濈璇?tg', sent.slice(beforeCase).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-CASE2')))
  await call('/qq-free/moderation', 'POST', { action: 'reset', key: `${GROUP}:CASEUSER1` })
  await call('/qq-free/moderation', 'POST', { action: 'reset', key: `${GROUP}:CASEUSER2` })
  await call('/qq-free/config', 'POST', { bannedWords: ['鍧忚瘝'], moderationGroups: [GROUP], moderationEnabled: true })
  await call('/qq-free/moderation', 'POST', { action: 'reset', key: `${GROUP}:SPACEUSER1` })
  await call('/qq-free/moderation', 'POST', { action: 'reset', key: `${GROUP}:SPACEUSER2` })

  // 琛ㄦ儏鍖?/ 绾〃鎯呮秷鎭笉鍙備笌杩濈璇嶆娴?  const emitEmoji = (id, content, memberOpenid) => ws.emit({ op: 0, s: 18, t: 'GROUP_MESSAGE_CREATE', d: { id, content, group_openid: GROUP, mentions: [], author: { member_openid: memberOpenid, member_role: 'member' } } })
  const beforeEmoji = sent.length
  emitEmoji('EV-EMOJI1', '馃榾馃榾馃榾', 'EMOJIUSER1')
  emitEmoji('EV-EMOJI2', '[琛ㄦ儏]', 'EMOJIUSER2')
  await sleep(150)
  check('绾〃鎯呮秷鎭笉绠楄繚瑙?, !sent.slice(beforeEmoji).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-EMOJI'))
    && !sent.slice(beforeEmoji).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`)))
  const beforeEmojiMix = sent.length
  emitEmoji('EV-EMOJI3', '鍧忚瘝馃榾', 'EMOJIUSER3')
  await sleep(150)
  check('甯︽枃瀛楃殑琛ㄦ儏娑堟伅浠嶆寜杩濈璇嶅鐞?, sent.slice(beforeEmojiMix).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-EMOJI3')))
  await call('/qq-free/moderation', 'POST', { action: 'reset', key: `${GROUP}:EMOJIUSER3` })
  const lastEvent = (await call('/qq-free/state')).body.lastModerationEvent
  check('璁板綍鏈€杩戜竴娆¤繚绂佽瘝妫€娴嬪唴瀹癸紙渚夸簬鎺掓煡璇垽锛?, lastEvent?.result === 'hit' && lastEvent.content === '鍧忚瘝馃榾', JSON.stringify(lastEvent))
  const events = (await call('/qq-free/state')).body.moderationEvents || []
  check('淇濈暀鏈€杩戣嫢骞叉潯妫€娴嬭褰?, events.length >= 3
    && events.some((item) => item.result === 'skipped-emoji' && item.content === '馃榾馃榾馃榾'), JSON.stringify(events.slice(0, 3)))

  // QQ 琛ㄦ儏/鍥剧墖鏍囩閲屽甫 base64锛屽瓧鑺傞噷鍙兘纰板阀鍑虹幇杩濈璇嶏紙cs/sb/88 绛夛級锛屼笉鑳界畻杩濊
  await call('/qq-free/config', 'POST', { bannedWords: ['cs'], moderationGroups: [GROUP], moderationEnabled: true })
  const qqFace = '<faceType=1,faceId="11",ext="eyJ0ZXh0Ijoi5Y+R5oCSIn0=">'
  const beforeFace = sent.length
  ws.emit({ op: 0, s: 17, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-FACE1', content: qqFace, group_openid: GROUP, mentions: [], author: { member_openid: 'FACEUSER1', member_role: 'member' } } })
  ws.emit({ op: 0, s: 17, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-IMG1', content: '<img src="https://example.com/cs.png">', group_openid: GROUP, mentions: [], author: { member_openid: 'FACEUSER2', member_role: 'member' } } })
  await sleep(150)
  check('QQ 琛ㄦ儏/鍥剧墖鏍囩閲岀殑 base64 涓嶇畻杩濊', !sent.slice(beforeFace).some((item) => item.method === 'DELETE' && /EV-(FACE|IMG)1/.test(item.target))
    && !sent.slice(beforeFace).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`)))
  const beforeFaceText = sent.length
  ws.emit({ op: 0, s: 17, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-FACE-TEXT', content: `${qqFace} cs`, group_openid: GROUP, mentions: [], author: { member_openid: 'FACEUSER3', member_role: 'member' } } })
  await sleep(150)
  check('琛ㄦ儏鏍囩鍚庨潰甯︾殑鏂囧瓧浠嶇劧妫€娴?, sent.slice(beforeFaceText).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-FACE-TEXT')))
  await call('/qq-free/moderation', 'POST', { action: 'reset', key: `${GROUP}:FACEUSER3` })
  const faceEvent = ((await call('/qq-free/state')).body.moderationEvents || []).find((item) => item.content === qqFace)
  check('璁板綍閲岃兘鐪嬪埌琛ㄦ儏娑堟伅鍘熸枃', faceEvent?.result === 'skipped-emoji', JSON.stringify(faceEvent))
  // 鎭㈠缁欏悗闈㈢殑杩濊娆℃暟娴嬭瘯鐢?  await call('/qq-free/config', 'POST', { bannedWords: ['鍧忚瘝'], moderationGroups: [GROUP], moderationEnabled: true, moderationMuteMinutes: 5 })

  const emitBad = (id, content, role) => ws.emit({
    op: 0, s: 20 + Number(id.slice(-1)), t: 'GROUP_MESSAGE_CREATE',
    d: { id, content, group_openid: GROUP, mentions: [], author: { member_openid: 'BADUSER1', member_nickname: '鎹ｄ贡鐨?, member_role: role } },
  })
  const beforeBad = sent.length
  emitBad('EV-BAD1', '杩欓噷鏈夊潖璇?, 'member')
  await sleep(150)
  check('绗?1 娆¤繚瑙勬挙鍥炲苟璀﹀憡', sent.some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-BAD1'))
    && sent.slice(beforeBad).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.content?.includes('绗?1 娆?)))
  emitBad('EV-BAD2', '鍙堟槸鍧忚瘝', 'member')
  await sleep(150)
  check('绗?2 娆¤繚瑙勭瑷€', sent.some((item) => item.method === 'POST' && item.target.includes('/restrict_chat_setting') && item.body?.members?.[0]?.member_openid === 'BADUSER1')
    && sent.some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.content?.includes('绗?2 娆?)))
  emitBad('EV-BAD3', '杩樻槸鍧忚瘝', 'member')
  await sleep(150)
  check('绗?3 娆¤繚瑙勮涪鍑?, sent.some((item) => item.target.includes('/batch_remove_members') && item.body?.member_openids?.[0] === 'BADUSER1')
    && sent.some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.content?.includes('绗?3 娆?)))
  check('韪㈠嚭鍚庤繚瑙勬鏁版竻闆?, (await call('/qq-free/state')).body.moderation.strikes.every((entry) => entry.memberOpenid !== 'BADUSER1'))

  // 鑷畾涔夊缃氭鏁帮細绗嚑娆＄瑷€ / 绗嚑娆¤涪鍑?  result = await call('/qq-free/config', 'POST', { moderationMuteAfter: 1, moderationKickAfter: 3 })
  check('鑷畾涔夎繚瑙勬鏁颁繚瀛樻垚鍔?, result.status === 200
    && result.body.state.moderation.muteAfter === 1
    && result.body.state.moderation.kickAfter === 3, JSON.stringify(result.body.state.moderation))
  const badThreshold = await call('/qq-free/config', 'POST', { moderationMuteAfter: 5, moderationKickAfter: 3 })
  check('韪㈠嚭娆℃暟蹇呴』澶т簬绂佽█娆℃暟', badThreshold.status === 400 && /澶т簬/.test(String(badThreshold.body.error)), JSON.stringify(badThreshold.body))

  const emitBad2 = (id, content) => ws.emit({
    op: 0, s: 40 + Number(id.slice(-1)), t: 'GROUP_MESSAGE_CREATE',
    d: { id, content, group_openid: GROUP, mentions: [], author: { member_openid: 'BADUSER2', member_nickname: '浜岀姱', member_role: 'member' } },
  })
  const kickedBad2 = () => sent.some((item) => item.method === 'POST' && item.target.includes('/batch_remove_members') && item.body?.member_openids?.includes('BADUSER2'))
  emitBad2('EV-BAD5', '鍙堟潵鍧忚瘝')
  await sleep(150)
  check('鑷畾涔夌 1 娆″嵆绂佽█', sent.some((item) => item.method === 'POST' && item.target.includes('/restrict_chat_setting')
    && item.body?.members?.[0]?.member_openid === 'BADUSER2') && !kickedBad2())
  emitBad2('EV-BAD6', '缁х画鍧忚瘝')
  await sleep(150)
  check('鏈埌韪㈠嚭娆℃暟鏃跺彧绂佽█涓嶈涪', !kickedBad2())
  emitBad2('EV-BAD7', '绗笁娆″潖璇?)
  await sleep(150)
  check('杈惧埌鑷畾涔夎涪鍑烘鏁板悗韪㈠嚭', kickedBad2())

  await call('/qq-free/config', 'POST', { moderationMuteAfter: 0, moderationKickAfter: 2 })
  const emitBad3 = (id) => ws.emit({
    op: 0, s: 50 + Number(id.slice(-1)), t: 'GROUP_MESSAGE_CREATE',
    d: { id, content: '鍧忚瘝涓夊彿', group_openid: GROUP, mentions: [], author: { member_openid: 'BADUSER3', member_nickname: '涓夌姱', member_role: 'member' } },
  })
  const mutedBad3 = () => sent.some((item) => item.method === 'POST' && item.target.includes('/restrict_chat_setting') && item.body?.members?.[0]?.member_openid === 'BADUSER3')
  emitBad3('EV-BAD8')
  await sleep(150)
  check('绂佽█娆℃暟璁句负 0 鏃剁 1 娆″彧璀﹀憡', !mutedBad3())
  emitBad3('EV-BAD9')
  await sleep(150)
  check('绂佽█鍏抽棴鏃惰揪鍒拌涪鍑烘鏁扮洿鎺ヨ涪鍑?, sent.some((item) => item.method === 'POST' && item.target.includes('/batch_remove_members') && item.body?.member_openids?.includes('BADUSER3')))
  await call('/qq-free/config', 'POST', { moderationMuteAfter: 2, moderationKickAfter: 3 })


  const beforeAdminBad = sent.length
  emitBad('EV-BAD4', '绠＄悊鍛樹篃鍙戝潖璇?, 'admin')
  await sleep(100)
  check('绠＄悊鍛樹笉琚繚绂佽瘝澶勭綒', !sent.slice(beforeAdminBad).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-BAD4')))

  // 鑷姩鎾ゅ洖閾炬帴 / 鑷姩鎾ゅ洖鑴忚瘽锛氫袱涓嫭绔嬪紑鍏筹紝鍙互鍚屾椂鎵撳紑锛屽缃氳鍒欏拰杩濈璇嶄竴鏍?  await call('/qq-free/config', 'POST', { bannedWords: ['鍧忚瘝'], moderationGroups: [GROUP], moderationEnabled: true })
  const emitBy = (id, content, memberOpenid) => ws.emit({
    op: 0, s: 60 + (id.length % 20), t: 'GROUP_MESSAGE_CREATE',
    d: { id, content, group_openid: GROUP, mentions: [], author: { member_openid: memberOpenid, member_nickname: '杩濊浜?, member_role: 'member' } },
  })
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: [] })
  const beforeFiltersOff = sent.length
  emitBy('EV-LINK-OFF', '鐪嬩竴涓?https://example.com/abc', 'LINKUSER0')
  emitBy('EV-ABUSE-OFF', '浣犱釜鍌婚€?, 'ABUSEUSER0')
  await sleep(200)
  check('涓や釜鑷姩鎾ゅ洖寮€鍏虫病寮€鏃朵笉澶勭悊閾炬帴鍜岃剰璇?, !sent.slice(beforeFiltersOff).some((item) => item.method === 'DELETE'))

  // 鍙紑銆岃嚜鍔ㄦ挙鍥為摼鎺ャ€?  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['linkFilter'] })
  const beforeLinkOn = sent.length
  emitBy('EV-LINK1', '鐪嬩竴涓?https://example.com/abc', 'LINKUSER1')
  await sleep(200)
  check('鑷姩鎾ゅ洖閾炬帴锛氬懡涓氨鎾ゅ洖骞舵彁绀?, sent.slice(beforeLinkOn).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-LINK1'))
    && sent.slice(beforeLinkOn).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.content?.includes('杩濊閾炬帴')))
  const beforeLinkBare = sent.length
  emitBy('EV-LINK2', '杩欎釜绔欑偣 www.example.com 涓嶉敊', 'LINKUSER2')
  await sleep(150)
  check('瑁稿煙鍚?/ 甯?www 鐨勯摼鎺ヤ篃鑳借瘑鍒?, sent.slice(beforeLinkBare).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-LINK2')))
  const beforeNotLink = sent.length
  emitBy('EV-NOTLINK', '鐗堟湰 v1.2.3 鏇存柊浜?, 'LINKUSER9')
  await sleep(150)
  check('鏅€氭暟瀛?鐗堟湰鍙蜂笉绠楅摼鎺?, !sent.slice(beforeNotLink).some((item) => item.method === 'DELETE'))
  const beforeAbuseOff = sent.length
  emitBy('EV-ABUSE1', '浣犱釜鍌婚€?, 'ABUSEUSER1')
  await sleep(150)
  check('鍙紑閾炬帴鏃朵笉鎾ゅ洖鑴忚瘽', !sent.slice(beforeAbuseOff).some((item) => item.method === 'DELETE'))

  // 涓や釜寮€鍏冲悓鏃舵墦寮€
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['linkFilter', 'abuseFilter'] })
  const beforeBoth = sent.length
  emitBy('EV-LINK3', 'https://example.org/x', 'LINKUSER3')
  emitBy('EV-ABUSE3', '浣犲鐨?, 'ABUSEUSER2')
  await sleep(300)
  check('涓や釜寮€鍏宠兘鍚屾椂鎵撳紑锛氶摼鎺ュ拰鑴忚瘽閮芥挙鍥?, sent.slice(beforeBoth).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-LINK3'))
    && sent.slice(beforeBoth).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-ABUSE3')))
  check('鑴忚瘽鎻愮ず鍐欑殑鏄繚瑙勮剰璇?, sent.slice(beforeBoth).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.content?.includes('杩濊鑴忚瘽')))

  // 澶勭綒娆℃暟涓庤繚绂佽瘝鍏辩敤锛氬悓涓€涓汉绗?2 娆¤Е鍙戠瑷€锛堟鏃剁瑷€闃堝€兼槸 2锛?  const beforeSharedStrike = sent.length
  emitBy('EV-LINK4', '鍐嶅彂涓€娆?https://example.net/y', 'LINKUSER3')
  await sleep(250)
  check('鑷姩鎾ゅ洖涔熻蛋鍚屼竴濂楄繚瑙勬鏁帮紙绗?2 娆＄瑷€锛?, sent.slice(beforeSharedStrike).some((item) => item.method === 'POST' && item.target.includes('/restrict_chat_setting') && item.body?.members?.[0]?.member_openid === 'LINKUSER3'))

  // 鍏抽棴绔嬪嵆鐢熸晥
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['linkFilter'] })
  const beforeClose = sent.length
  emitBy('EV-ABUSE4', '鍌婚€?, 'ABUSEUSER3')
  await sleep(200)
  check('鍏抽棴銆岃嚜鍔ㄦ挙鍥炶剰璇濄€嶇珛鍗崇敓鏁?, !sent.slice(beforeClose).some((item) => item.method === 'DELETE'))

  // 鑷姩鎾ゅ洖杩濊鍐呭锛氳壊鎯?/ 寮曟祦 / 骞垮憡
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['contentFilter'] })
  const contentCase = async (id, text, memberOpenid, expectWord) => {
    const before = sent.length
    emitBy(id, text, memberOpenid)
    await sleep(200)
    const deleted = sent.slice(before).some((item) => item.method === 'DELETE' && item.target.includes(`/messages/${id}`))
    const reply = sent.slice(before).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
    check(`鑷姩鎾ゅ洖杩濊鍐呭锛?{text.slice(0, 8)}鈥?鍛戒腑銆?{expectWord}銆峘, deleted
      && String(reply?.body?.content ?? '').includes(expectWord), String(reply?.body?.content ?? ''))
  }
  await contentCase('EV-SEX1', '绾︾偖绉佽亰鎴?, 'CONTENTUSER1', '鑹叉儏鍐呭')
  await contentCase('EV-DRAIN1', '鎵爜杩涚兢棰嗙鍒?, 'CONTENTUSER2', '寮曟祦淇℃伅')
  await contentCase('EV-AD1', '浠ｅ埛 鏃ヨ禋涓夌櫨', 'CONTENTUSER3', '骞垮憡')
  await contentCase('EV-PHONE1', '鏈変簨鑱旂郴 13812345678', 'CONTENTUSER4', '寮曟祦淇℃伅')

  // 澶栨寕 / 绀惧伐 涔熺畻杩濊鍐呭锛堝缇ゃ€佸崱鐗囥€佹姈鍔ㄣ€佸璇荤瓑瑙勫垯鐢ㄦ埛瑕佹眰鍘绘帀锛?  await contentCase('EV-CHEAT1', '鍑轰釜澶栨寕 閿佸ご閫忚', 'CONTENTUSER6', '澶栨寕/浣滃紛鍐呭')
  await contentCase('EV-DOX1', '寮€鐩掓煡妗?鍥涗欢濂?, 'CONTENTUSER7', '绀惧伐/寮€鐩掑唴瀹?)
  // 杩濊閾炬帴锛氱煭閾?鐏颁骇鍚庣紑绠楋紝鏅€氶摼鎺ヤ笉绠楋紙鏅€氶摼鎺ュ綊 linkFilter锛?  await contentCase('EV-RISKY1', '鐐硅繖涓?https://t.cn/abc123 鏈夋儕鍠?, 'CONTENTUSER10', '杩濊閾炬帴')

  // 鍙紑銆岃繚瑙勫唴瀹广€嶆椂涓嶅啀鎶婇摼鎺ュ綋杩濊锛堥摼鎺ュ綊銆岃嚜鍔ㄦ挙鍥為摼鎺ャ€嶅紑鍏崇锛?  const beforeContentLink = sent.length
  emitBy('EV-CONTENT-LINK', '鐪嬬湅杩欎釜 https://example.com/x', 'CONTENTUSER9')
  await sleep(200)
  check('鍙紑銆岃繚瑙勫唴瀹广€嶆椂閾炬帴涓嶆挙锛堥摼鎺ョ敱鍗曠嫭寮€鍏崇锛?, !sent.slice(beforeContentLink).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-CONTENT-LINK')))

  // 璇嶅簱娌″懡涓殑骞垮憡锛氫氦缁欐ā鍨嬪垽鏂紙contentFilterAi锛?  const beforeAiAd = sent.length
  emitBy('EV-AIAD1', '棣欐腐杞婚噺 2H2G 10M 15涓€鏈?鏀寔USDT鎻愮幇 閫氶亾绋冲畾 绉掑埌缁撶畻', 'AICONTENT1')
  await sleep(700)
  const aiAdCalls = sent.slice(beforeAiAd)
  check('璇嶅簱娌″懡涓殑骞垮憡鐢辨ā鍨嬪垽鏂悗鎾ゅ洖', aiAdCalls.some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-AIAD1'))
    && aiAdCalls.some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && String(item.body?.content ?? '').includes('骞垮憡')),
    JSON.stringify(aiAdCalls.map((item) => ({ m: item.method, c: item.body?.content }))))
  await call('/qq-free/config', 'POST', { contentFilterAi: false })
  const beforeAiOff = sent.length
  emitBy('EV-AIAD2', '棣欐腐杞婚噺 4H4G 20M 25涓€鏈?鏀寔USDT鎻愮幇 閫氶亾绋冲畾 绉掑埌缁撶畻', 'AICONTENT2')
  await sleep(500)
  check('鍏抽棴妯″瀷杈呭姪鍒ゆ柇鍚庝笉鍐嶉潬 AI 鎾ゅ洖', !sent.slice(beforeAiOff).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-AIAD2')))
  await call('/qq-free/config', 'POST', { contentFilterAi: true })

  const beforeContentOff = sent.length
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['chat'] })
  emitBy('EV-AD2', '浠ｅ埛 鏃ヨ禋涓夌櫨', 'CONTENTUSER5')
  await sleep(200)
  check('鍏抽棴銆岃嚜鍔ㄦ挙鍥炶繚瑙勫唴瀹广€嶇珛鍗崇敓鏁?, !sent.slice(beforeContentOff).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-AD2')))
  await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })

  result = await call('/qq-free/blocklist', 'POST', { action: 'add', groupOpenid: GROUP, memberOpenid: 'BLOCKED1', name: '琚睆钄界殑浜? })
  check('娣诲姞灞忚斀鎴愬憳', result.status === 200 && result.body.state.blockedMembers.some((entry) => entry.memberOpenid === 'BLOCKED1'))
  const beforeBlocked = sent.length
  ws.emit({
    op: 0, s: 15, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-BLOCK1', content: '<@BOT> 浣犲ソ', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'BLOCKED1', member_nickname: '琚睆钄界殑浜?, member_role: 'member' } },
  })
  await sleep(150)
  check('灞忚斀鎴愬憳鐨勬秷鎭蹇界暐', sent.length === beforeBlocked)
  result = await call('/qq-free/blocklist', 'POST', { action: 'remove', groupOpenid: GROUP, memberOpenid: 'BLOCKED1' })
  check('鍙栨秷灞忚斀鎴愬憳', result.status === 200 && !result.body.state.blockedMembers.some((entry) => entry.memberOpenid === 'BLOCKED1'))

  result = await call('/qq-free/blocklist', 'POST', { action: 'add-mention', groupOpenid: GROUP, memberOpenid: 'MENTIONBLOCK1', name: '琚?@ 鐨勪汉' })
  check('娣诲姞 @ 灞忚斀', result.status === 200 && result.body.state.blockedMentions.some((entry) => entry.memberOpenid === 'MENTIONBLOCK1'))
  const beforeMentionBlocked = sent.length
  ws.emit({
    op: 0, s: 16, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-MBLOCK1', content: '<@MENTIONBLOCK1> <@BOT> 鍦ㄥ悧', group_openid: GROUP, mentions: [{ member_openid: 'MENTIONBLOCK1' }, { bot: true, is_you: true }], author: { member_openid: 'NORMALUSER1', member_nickname: '鏅€氫汉', member_role: 'member' } },
  })
  await sleep(150)
  check('@ 琚睆钄芥垚鍛樼殑娑堟伅琚拷鐣?, sent.length === beforeMentionBlocked)
  result = await call('/qq-free/blocklist', 'POST', { action: 'remove-mention', groupOpenid: GROUP, memberOpenid: 'MENTIONBLOCK1' })
  check('鍙栨秷 @ 灞忚斀', result.status === 200 && !result.body.state.blockedMentions.some((entry) => entry.memberOpenid === 'MENTIONBLOCK1'))

  const beforeInfo = sent.length
  ws.emit({
    op: 0, s: 17, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-INFO', content: '<@TARGET123456> 鑾峰彇淇℃伅', group_openid: GROUP, mentions: [{ bot: true, is_you: true }, { member_openid: 'TARGET123456', username: '鐩爣' }], author: { member_openid: 'NORMALUSER1', member_role: 'admin' } },
  })
  await sleep(150)
  const infoCallRange = sent.slice(beforeInfo)
  const infoReply = infoCallRange.find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-INFO')
  const infoMarkdown = String(infoReply?.body?.markdown?.content ?? '')
  check('@鏌愪汉 鑾峰彇淇℃伅鏄剧ず openid銆丵Q鍙枫€丵Q绛夌骇銆佹湰缇ょ瓑绾у拰鍏ョ兢鏃堕棿', Boolean(infoReply)
    && infoMarkdown.includes('openid锛歍ARGET123456')
    && infoMarkdown.includes('QQ鍙凤細')
    && infoMarkdown.includes('QQ绛夌骇锛?)
    && infoMarkdown.includes('鏈兢绛夌骇锛?)
    && infoMarkdown.includes('鍏ョ兢鏃堕棿锛?)
    && !/鍏ョ兢鏃堕棿锛歕d{4}骞?\d{2}鏈?\d{2}鏃?/.test(infoMarkdown), JSON.stringify(infoReply?.body))
  check('鑾峰彇淇℃伅鍜屽鏂瑰ご鍍忓悎骞舵垚鍚屼竴鏉℃秷鎭?, infoReply?.body?.msg_type === 2
    && infoMarkdown.includes('![澶村儚 #100px #100px](https://example.com/avatar.png)'), JSON.stringify(infoReply?.body))

  const beforeInfoDenied = sent.length
  ws.emit({
    op: 0, s: 18, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-INFO-DENIED', content: '<@TARGET123456> 鑾峰彇淇℃伅', group_openid: GROUP, mentions: [{ bot: true, is_you: true }, { member_openid: 'TARGET123456', username: '鐩爣' }], author: { member_openid: 'NORMALUSER2', member_role: 'member' } },
  })
  await sleep(150)
  const deniedInfoReply = sent.slice(beforeInfoDenied).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-INFO-DENIED')
  check('鏅€氭垚鍛樹笉鑳借幏鍙栨垚鍛樹俊鎭?, Boolean(deniedInfoReply) && deniedInfoReply.body.content.includes('鍙湁缇や富銆佺鐞嗗憳鎴栦富浜?))

  result = await call('/qq-free/announcements', 'POST', {
    action: 'save', name: '娴嬭瘯鍏憡', groupOpenids: [GROUP], date: '', time: '09:00', text: '閲嶈閫氱煡', enabled: true,
  })
  check('淇濆瓨瀹氭椂缇ゅ叕鍛?, result.status === 200 && Array.isArray(result.body.state.announcements) && result.body.state.announcements.length === 1)
  const annId = result.body.state.announcements[0].id
  // 缇ょ鐞嗘敼鎴愬父寮€鑳藉姏鍚庯紝瀹氭椂鍏憡涓嶅啀闇€瑕佷换浣曞姛鑳藉紑鍏筹紙鍙湁銆屽叏閮ㄥ睆钄姐€嶆墠涓嶅彂锛?  const beforeAnnOpen = sent.length
  const openAnn = await call('/qq-free/announcements', 'POST', { action: 'run', id: annId })
  await sleep(120)
  check('鏈紑鍚换浣曞姛鑳芥椂瀹氭椂鍏憡涔熺収鍙戯紙缇ょ鐞嗗父寮€锛?, sent.slice(beforeAnnOpen).length > 0 && openAnn.status === 200, JSON.stringify(openAnn.body?.results))
  const beforeAnn = sent.length
  result = await call('/qq-free/announcements', 'POST', { action: 'run', id: annId })
  const annMessage = sent.slice(beforeAnn).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  check('瀹氭椂鍏憡 @鎵€鏈変汉 鍙戦€?, result.status === 200 && annMessage?.body?.msg_type === 2 && annMessage?.body?.markdown?.content.includes('<qqbot-at-everyone />'), JSON.stringify(annMessage?.body))
  result = await call('/qq-free/announcements', 'POST', { action: 'remove', id: annId })
  check('鍒犻櫎瀹氭椂鍏憡', result.status === 200 && result.body.state.announcements.length === 0)

  result = await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, all: true, features: [] })
  check('淇濆瓨缇ゅ叏閮ㄥ睆钄?, result.status === 200 && result.body.state.groupBlocks.some((entry) => entry.groupOpenid === GROUP && entry.all === true))
  const beforeBlockAll = sent.length
  ws.emit({ op: 0, s: 18, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-BLOCKALL', content: '<@BOT> 浣犲ソ', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'NORMALUSER1', member_role: 'member' } } })
  await sleep(150)
  const blockAllReply = sent.slice(beforeBlockAll).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-BLOCKALL')
  const blockAllText = String(blockAllReply?.body?.markdown?.content ?? blockAllReply?.body?.content ?? '')
  check('缇ゅ叏閮ㄥ睆钄藉悗琚?@ 浼氭彁绀哄姞涓讳汉', blockAllText.includes('娌℃湁寮€鍚鍔熻兘')
    && blockAllText.includes('3645411938')
    && blockAllText.includes('1174293395'), blockAllText)
  // 鑾峰彇淇℃伅鏄父寮€鍔熻兘锛氬叏閮ㄥ睆钄戒篃涓嶅奖鍝?  const beforeBlockedInfo = sent.length
  ws.emit({
    op: 0, s: 66, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-INFO-BLOCKED', content: '<@TARGET123456> 鑾峰彇淇℃伅', group_openid: GROUP, mentions: [{ bot: true, is_you: true }, { member_openid: 'TARGET123456', username: '鐩爣' }], author: { member_openid: 'NORMALUSER1', member_role: 'admin' } },
  })
  await sleep(150)
  const blockedInfoReply = sent.slice(beforeBlockedInfo).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-INFO-BLOCKED')
  const blockedInfoText = String(blockedInfoReply?.body?.markdown?.content ?? blockedInfoReply?.body?.content ?? '')
  check('鍏ㄩ儴灞忚斀鍚庛€岃幏鍙栦俊鎭€嶄粛鐒跺彲鐢?, Boolean(blockedInfoReply) && blockedInfoText.includes('绛夌骇锛?) && blockedInfoText.includes('鍏ョ兢鏃堕棿'))
  // 銆岀兢淇℃伅銆嶄篃鏄粯璁ゅ紑鍚紙姣忎釜缇ゅ彲鐢級锛屽彧鏈夌鐞嗗憳/缇や富/浠ｇ鑳界湅
  const beforeBlockedGroupInfo = sent.length
  ws.emit({
    op: 0, s: 67, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-GROUPINFO-BLOCKED', content: '<@BOT> 缇や俊鎭?, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ADMIN1', member_role: 'admin' } },
  })
  await sleep(150)
  const blockedGroupInfoReply = sent.slice(beforeBlockedGroupInfo).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-GROUPINFO-BLOCKED')
  const blockedGroupInfoText = String(blockedGroupInfoReply?.body?.markdown?.content ?? blockedGroupInfoReply?.body?.content ?? '')
  check('鍏ㄩ儴灞忚斀鍚庛€岀兢淇℃伅銆嶄粛鐒跺彲鐢?, Boolean(blockedGroupInfoReply) && blockedGroupInfoText.includes('缇よ亰淇℃伅'), blockedGroupInfoText)
  const blockedFeatureState = (await call('/qq-free/state')).body.groupFeatureStates.find((item) => item.groupOpenid === GROUP)
  check('鑾峰彇淇℃伅涓嶅湪鍙紑鍏冲姛鑳藉垪琛ㄩ噷', Boolean(blockedFeatureState)
    && Array.isArray(blockedFeatureState.enabled)
    && !blockedFeatureState.enabled.includes('info'))
  result = await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })
  check('鍙栨秷缇ゅ睆钄?, result.status === 200 && !result.body.state.groupBlocks.some((entry) => entry.groupOpenid === GROUP))

  // 鏂扮殑銆屾瘡缇ゅ紑鍚姛鑳姐€嶅叆鍙ｏ細enabled = 瑕佸紑鍚殑鍔熻兘
  result = await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['chat', 'fortune'] })
  const enabledFeatureState = result.body.state.groupFeatureStates.find((item) => item.groupOpenid === GROUP)
  check('鎸夈€屽紑鍚€嶄繚瀛樼兢鍔熻兘', result.status === 200
    && enabledFeatureState.enabled.length === 2
    && enabledFeatureState.enabled.includes('chat')
    && enabledFeatureState.enabled.includes('fortune')
    && !enabledFeatureState.enabled.includes('auto'))
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, all: false, features: [] })

  result = await call('/qq-free/feature-blocks', 'POST', { action: 'add', groupOpenid: GROUP, feature: 'chat' })
  check('娣诲姞鎸夊姛鑳藉睆钄?, result.status === 200 && result.body.state.featureBlocks.some((entry) => entry.groupOpenid === GROUP && entry.feature === 'chat'))
  const beforeFeatureBlock = sent.length
  ws.emit({ op: 0, s: 20, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-FEATURE-BLOCK', content: '<@BOT> 浣犲ソ', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'NORMALUSER1', member_role: 'member' } } })
  await sleep(150)
  check('鎸囧畾缇ゅ睆钄?AI 鑱婂ぉ鍚庝笉鍥炲', sent.length === beforeFeatureBlock)
  await call('/qq-free/feature-blocks', 'POST', { action: 'remove', groupOpenid: GROUP, feature: 'chat' })

  ws.emit({ op: 0, s: 21, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-MEMBER-LEAVE', content: '瑕佽蛋浜?, group_openid: GROUP, mentions: [], author: { member_openid: 'LEAVER001', member_nickname: '绂诲紑鐨勪汉', member_role: 'member' } } })
  await sleep(100)
  ws.emit({ op: 0, s: 22, t: 'GROUP_MEMBER_REMOVE', d: { group_openid: GROUP, member_openid: 'LEAVER001' } })
  await sleep(100)
  check('鎴愬憳閫€缇ゅ悗浠庢垚鍛樺垪琛ㄧЩ闄?, !(await call('/qq-free/state')).body.members.some((entry) => entry.openid === 'LEAVER001'))

  result = await call('/qq-free/config', 'POST', { joinVerifyEnabled: true, joinVerifyGroups: [GROUP] })
  check('寮€鍚叆缇ら獙璇?, result.status === 200 && result.body.state.joinVerify.enabled === true)
  const readVerifyCode = (memberOpenid) => JSON.parse(readFileSync(join(dataRoot, '.qq-free', 'state.json'), 'utf8'))
    .joinVerifications.find((entry) => entry.memberOpenid === memberOpenid)?.code ?? ''

  groupMuted = true
  const beforeMuted = sent.length
  ws.emit({ op: 0, s: 29, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'DEFER001', username: '绂佽█鏂颁汉', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(150)
  const mutedNotice = sent.slice(beforeMuted).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && JSON.stringify(item.body).includes('妫€娴嬪埌绂佽█'))
  check('鍏ㄤ綋绂佽█鏃舵彁绀虹瑷€缁撴潫棣栨鍙戣█楠岃瘉', Boolean(mutedNotice) && !sent.slice(beforeMuted).some((item) => item.target.includes('/files')))
  groupMuted = false
  await sleep(200)
  check('绂佽█缁撴潫鏈彂瑷€鏃朵笉鍙戦獙璇佺爜', !sent.slice(beforeMuted).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && JSON.stringify(item.body).includes('5 鍒嗛挓')))
  ws.emit({ op: 0, s: 30, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-DEFER', content: '鍦ㄥ悧', group_openid: GROUP, mentions: [], author: { member_openid: 'DEFER001', member_nickname: '绂佽█鏂颁汉', member_role: 'member' } } })
  await sleep(200)
  const deferredRecall = sent.slice(beforeMuted).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-DEFER'))
  const deferredChallenge = sent.slice(beforeMuted).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && JSON.stringify(item.body).includes('5 鍒嗛挓') && JSON.stringify(item.body).includes('DEFER001'))
  check('绂佽█缁撴潫鍚庣涓€鏉℃秷鎭珛鍗虫挙鍥炲苟 @ 瀵规柟楠岃瘉', Boolean(deferredRecall) && Boolean(deferredChallenge))
  await call('/qq-free/join-verify/cancel', 'POST', {})
  groupMuted = false

  const beforeVerify = sent.length
  ws.emit({ op: 0, s: 30, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFY01', username: '鏂颁汉涓€', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(200)
  const verifyMessage = sent.slice(beforeVerify).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.markdown?.content?.includes('楠岃瘉鐮?))
  const verifyCode = readVerifyCode('VERIFY01')
  const verifyImage = sent.slice(beforeVerify).some((item) => item.target.includes('/files') && item.body?.file_type === 1)
  check('鏂版垚鍛樻敹鍒?@ 鍜岄獙璇佺爜鍥剧墖', Boolean(verifyMessage) && verifyCode.length === 6 && verifyImage && verifyMessage.body.markdown.content.includes('qqbot-at-user id="VERIFY01"') && verifyMessage.body.markdown.content.includes('鍥剧墖'))
  ws.emit({ op: 0, s: 31, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-VERIFY-OK', content: `<@BOT> ${verifyCode}`, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'VERIFY01', member_role: 'member' } } })
  await sleep(150)
  const successReply = sent.slice(beforeVerify).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-VERIFY-OK')
  check('楠岃瘉鎴愬姛鍥炲', successReply?.body?.content === '楠岃瘉鎴愬姛')
  check('楠岃瘉鐮佹纭笉韪汉', !sent.slice(beforeVerify).some((item) => item.target.includes('/batch_remove_members') && JSON.stringify(item.body).includes('VERIFY01')))

  // 楠岃瘉澶辫触澶勭悊璁句负绂佽█鏃讹紝娆㈣繋璇渶鍚庝竴鍙ユ敼涓恒€屼細琚瑷€銆?  await call('/qq-free/config', 'POST', { joinVerifyFailAction: 'mute', joinVerifyMuteMinutes: 5 })
  const beforeMuteVerify = sent.length
  ws.emit({ op: 0, s: 33, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFY03', username: '鏂颁汉涓?, member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(250)
  const muteVerifyMessage = sent.slice(beforeMuteVerify).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.markdown?.content?.includes('楠岃瘉鐮?))
  check('楠岃瘉澶辫触璁句负绂佽█鏃舵彁绀烘敼涓虹瑷€', Boolean(muteVerifyMessage)
    && muteVerifyMessage.body.markdown.content.includes('瓒呮椂鎴栧洖澶嶉敊璇細琚瑷€'), JSON.stringify(muteVerifyMessage?.body))
  await call('/qq-free/join-verify/cancel', 'POST', {})
  await call('/qq-free/config', 'POST', { joinVerifyFailAction: 'kick' })

  const beforeWrong = sent.length
  ws.emit({ op: 0, s: 32, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFY02', username: '鏂颁汉浜?, member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(200)
  const verifyCode2 = readVerifyCode('VERIFY02')
  const wrongCode = verifyCode2 === '000000' ? '111111' : '000000'
  // 绗?1 娆★細鍙戞棤鍏虫秷鎭?鈫?鎾ゅ洖 + 璁颁竴娆″け璐ワ紝涓嶈涪
  ws.emit({ op: 0, s: 33, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-VERIFY-CHAT', content: '澶у濂?, group_openid: GROUP, mentions: [], author: { member_openid: 'VERIFY02', member_role: 'member' } } })
  await sleep(200)
  const chatRecall = sent.slice(beforeWrong).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-VERIFY-CHAT'))
  const chatWarnReply = sent.slice(beforeWrong).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-VERIFY-CHAT')
  const noKickYet = !sent.slice(beforeWrong).some((item) => item.target.includes('/batch_remove_members') && JSON.stringify(item.body).includes('VERIFY02'))
  check('鏈獙璇佹垚鍛樺彂鏃犲叧娑堟伅绔嬪嵆鎾ゅ洖骞惰鍛?, chatRecall && Boolean(chatWarnReply) && chatWarnReply.body.content.includes('宸叉挙鍥炴秷鎭?) && noKickYet)
  // 绗?2 娆★細楠岃瘉鐮侀敊璇?鈫?鎾ゅ洖鍚庤涪鍑?  ws.emit({ op: 0, s: 34, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-VERIFY-BAD', content: `<@BOT> ${wrongCode}`, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'VERIFY02', member_role: 'member' } } })
  await sleep(200)
  const badRecall = sent.slice(beforeWrong).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-VERIFY-BAD'))
  const wrongReplyIndex = sent.findIndex((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-VERIFY-BAD')
  const wrongKickIndex = sent.findIndex((item) => item.target.includes('/batch_remove_members') && JSON.stringify(item.body).includes('VERIFY02'))
  check('楠岃瘉澶辫触涓ゆ鍚庢挙鍥炲苟韪㈠嚭', badRecall && wrongReplyIndex >= 0 && wrongKickIndex > wrongReplyIndex && sent[wrongReplyIndex]?.body?.content?.includes('楠岃瘉澶辫触 2 娆?))

  // 楠岃瘉澶辫触澶勭悊鍙€夛細绂佽█鑷畾涔夋椂闀匡紙榛樿韪㈠嚭锛?  result = await call('/qq-free/config', 'POST', { joinVerifyFailAction: 'mute', joinVerifyMuteMinutes: 30 })
  check('淇濆瓨楠岃瘉澶辫触澶勭悊涓虹瑷€', result.status === 200
    && result.body.state.joinVerify.failAction === 'mute'
    && result.body.state.joinVerify.muteMinutes === 30)
  const beforeMutePunish = sent.length
  ws.emit({ op: 0, s: 36, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFYMUTE1', username: '绂佽█娴嬭瘯', member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(200)
  const muteCode = readVerifyCode('VERIFYMUTE1')
  const muteWrong = muteCode === '000000' ? '111111' : '000000'
  ws.emit({ op: 0, s: 37, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-MUTE-1', content: '闅忎究璇磋', group_openid: GROUP, mentions: [], author: { member_openid: 'VERIFYMUTE1', member_role: 'member' } } })
  await sleep(150)
  ws.emit({ op: 0, s: 38, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-MUTE-2', content: `<@BOT> ${muteWrong}`, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'VERIFYMUTE1', member_role: 'member' } } })
  await sleep(250)
  const verifyMuteCall = sent.slice(beforeMutePunish).find((item) => item.method === 'POST'
    && item.target.endsWith(`/v2/groups/${GROUP}/restrict_chat_setting`)
    && JSON.stringify(item.body).includes('VERIFYMUTE1'))
  const muteReply = sent.slice(beforeMutePunish).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`)
    && String(item.body?.content ?? '').includes('绂佽█ 30 鍒嗛挓'))
  const muteNoKick = !sent.slice(beforeMutePunish).some((item) => item.target.includes('/batch_remove_members') && JSON.stringify(item.body).includes('VERIFYMUTE1'))
  check('楠岃瘉澶辫触鎸夎缃瑷€鑷畾涔夋椂闀?, Boolean(verifyMuteCall) && verifyMuteCall.body.members?.[0]?.op === 'add' && Boolean(muteReply) && muteNoKick,
    JSON.stringify({ muteCall: verifyMuteCall?.body, reply: muteReply?.body?.content }))
  await call('/qq-free/config', 'POST', { joinVerifyFailAction: 'kick' })

  const beforeCancel = sent.length
  ws.emit({ op: 0, s: 34, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFY03', username: '鏂颁汉涓?, member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(150)
  result = await call('/qq-free/join-verify/cancel', 'POST', {})
  check('鍙栨秷鏈楠岃瘉涓嶈涪浜?, result.status === 200 && result.body.cancelled >= 1 && !sent.slice(beforeCancel).some((item) => item.target.includes('/batch_remove_members') && JSON.stringify(item.body).includes('VERIFY03')))
  ws.emit({ op: 0, s: 35, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFY04', username: '鏂颁汉鍥?, member_role: 'member', timestamp: new Date().toISOString() } })
  await sleep(150)
  check('鍙栨秷鍚庝笅涓€浣嶅叆缇や粛楠岃瘉', sent.slice(beforeCancel).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.markdown?.content?.includes('qqbot-at-user id="VERIFY04"')))
  await call('/qq-free/join-verify/cancel', 'POST', {})
  await call('/qq-free/config', 'POST', { joinVerifyEnabled: false, joinVerifyGroups: [] })

  result = await call('/qq-free/config', 'POST', { fortuneEnabled: true, fortuneGroups: [GROUP], fortuneImageEnabled: false })
  check('寮€鍚粖鏃ヨ繍鍔?, result.status === 200 && result.body.state.fortune.enabled === true)
  const beforeFortune = sent.length
  ws.emit({ op: 0, s: 36, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-FORTUNE', content: '浠婃棩杩愬娍', group_openid: GROUP, mentions: [], author: { member_openid: 'FORTUNE1', member_nickname: '杩愬娍鍛?, member_role: 'member' } } })
  await sleep(150)
  const fortuneReply = sent.slice(beforeFortune).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-FORTUNE')
  check('鏃犻渶 @ 鍗冲彲鎶戒粖鏃ヨ繍鍔?, Boolean(fortuneReply) && JSON.stringify(fortuneReply.body).includes('浠婃棩杩愬娍'))
  ws.emit({ op: 0, s: 37, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-FORTUNE2', content: '浠婃棩杩愬娍', group_openid: GROUP, mentions: [], author: { member_openid: 'FORTUNE1', member_nickname: '杩愬娍鍛?, member_role: 'member' } } })
  await sleep(150)
  const againFortuneReply = sent.slice(beforeFortune).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-FORTUNE2')
  check('鍚屼竴澶╃浜屾杩斿洖涓婃杩愬娍', Boolean(againFortuneReply) && JSON.stringify(againFortuneReply.body).includes('宸茬粡鎶借繃') && JSON.stringify(againFortuneReply.body).includes('涓婃杩愬娍'))
  check('浠婃棩杩愬娍淇濆瓨鍦ㄦ湰鍦?, (await call('/qq-free/state')).body.fortunes.some((entry) => entry.memberOpenid === 'FORTUNE1' && entry.date.length === 10))
  await call('/qq-free/config', 'POST', { fortuneEnabled: false, fortuneGroups: [] })

  // 绛惧埌锛氬彂銆岀鍒般€嶆垨銆孈鏈哄櫒浜?绛惧埌銆嶉兘绠楋紝姣忓ぉ涓€娆★紝闅忔満 +1~5 绉垎
  // 绮鹃€夋睜锛氫汉宸ユ寫杩囩殑鍥炬斁杩欓噷锛岀鍒颁紭鍏堜粠姹犻噷鎶斤紙涓嶈蛋缃戠粶鍥炬簮锛?  mkdirSync(poolDir, { recursive: true })
  writeFileSync(join(poolDir, 'pool-a.png'), fakePng(1000, 1400))
  writeFileSync(join(poolDir, 'pool-b.png'), fakePng(1100, 1500))
  writeFileSync(join(poolDir, 'index.json'), JSON.stringify([
    { file: 'pool-a.png', character: '姹犲瓙瑙掕壊A', work: '姹犲瓙浣滃搧A', width: 1000, height: 1400 },
    { file: 'pool-b.png', character: '姹犲瓙瑙掕壊B', work: '姹犲瓙浣滃搧B', width: 1100, height: 1500 },
  ]))
  const beforeCheckin = sent.length
  ws.emit({ op: 0, s: 46, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CHECKIN1', content: '绛惧埌', group_openid: GROUP, mentions: [], author: { member_openid: 'CHECKIN1', member_nickname: '绛惧埌鍛?, member_role: 'member' } } })
  await sleep(200)
  const checkinReply = sent.slice(beforeCheckin).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHECKIN1')
  const messageText = (item) => String(item?.body?.markdown?.content ?? item?.body?.content ?? '')
  const imageOf = (item) => (/!\[[^\]]*\]\(((?:https?|qqbot-media):\/\/[^)]+)\)/.exec(String(item?.body?.markdown?.content ?? '')) || [])[1] ?? ''
  const checkinText = messageText(checkinReply)
  const checkinGain = Number((/浠婃棩 \+(\d+) 绉垎/.exec(checkinText) || [])[1])
  check('鍙戙€岀鍒般€嶅嵆鍙鍒板苟闅忔満鍔?1~5 绉垎', Boolean(checkinReply)
    && checkinText.includes('绛惧埌鎴愬姛')
    && Number.isInteger(checkinGain) && checkinGain >= 1 && checkinGain <= 5, checkinText)
  check('绛惧埌鍥炲甯︿粖鏃ョ璇?, checkinText.includes('浠婃棩绁濊锛?))
  const checkinMarkdown = String(checkinReply?.body?.markdown?.content ?? '')
  const checkinImageUrl = imageOf(checkinReply)
  check('绛惧埌娑堟伅閲屽甫涓€寮犱簩娆″厓閰嶅浘锛堝拰鏂囧瓧鍚屼竴鏉?Markdown锛?, checkinReply?.body?.msg_type === 2
    && /^qqbot-media:\/\/image\/v1\//.test(checkinImageUrl)
    && /!\[绛惧埌閰嶅浘 #\d+px #\d+px\]\(/.test(checkinMarkdown), checkinMarkdown.slice(0, 200))
  const checkinSize = /!\[绛惧埌閰嶅浘 #(\d+)px #(\d+)px\]/.exec(checkinMarkdown)
  check('绛惧埌閰嶅浘鎸夊師鍥炬瘮渚嬬缉鏀撅紙涓嶆槸鏂瑰舰 100px锛?, Boolean(checkinSize)
    && Number(checkinSize[1]) <= 320 && Number(checkinSize[2]) <= 420 && Number(checkinSize[2]) > Number(checkinSize[1]), String(checkinSize?.[0]))
  check('绛惧埌娑堟伅甯︿笂銆屽嚭鑷摢涓父鎴?/ 瑙掕壊鍚嶃€?, /馃幋 鍑鸿嚜銆奫^銆媇+銆嬄?[^\n]+/.test(checkinText), checkinText)
  const stateRecord = (await call('/qq-free/state')).body.checkins.top.find((entry) => entry.memberOpenid === 'CHECKIN1')
  check('绛惧埌璁板綍閲屽瓨浜嗚鑹蹭笌浣滃搧', Boolean(stateRecord) && String(stateRecord.character ?? '').length > 0 && String(stateRecord.work ?? '').length > 0,
    JSON.stringify({ character: stateRecord?.character, work: stateRecord?.work }))
  // 绮鹃€夋睜鏄€屽ソ鐪嬨€嶇殑鍞竴鏉ユ簮锛氭睜閲屾湁鍥炬椂绛惧埌蹇呴』浠庢睜閲屾娊锛屼笉璁歌蛋缃戠粶鍥炬簮
  check('绛惧埌浼樺厛浠庣簿閫夋睜鍙栧浘锛堟睜閲屾湁鍥惧氨涓嶈仈缃戞壘鍥撅級', /^姹犲瓙瑙掕壊[AB]$/.test(String(stateRecord?.character ?? '')),
    JSON.stringify({ character: stateRecord?.character }))
  const checkinUpload = sent.find((item) => item.target.endsWith('/v2/media-images/complete'))
  check('绛惧埌閰嶅浘鍏堜紶鎴愬钩鍙扮礌鏉愶紙涓嶇敤鍏綉鍥捐浆瀛橈級', Boolean(checkinUpload)
    && /^[a-f0-9]{32}$/.test(String(checkinUpload.body?.md5 ?? '')), JSON.stringify(checkinUpload?.body))
  const prepareCall = sent.find((item) => item.target.endsWith('/v2/media-images/prepare'))
  check('绱犳潗鐢宠甯︽枃浠跺悕/澶у皬/绫诲瀷/md5/sha1', Boolean(prepareCall)
    && /^checkin-/.test(String(prepareCall.body?.file_name ?? ''))
    && prepareCall.body?.content_type === 'image/png'
    && Number(prepareCall.body?.file_size) > 0
    && /^[a-f0-9]{32}$/.test(String(prepareCall.body?.md5 ?? ''))
    && /^[a-f0-9]{40}$/.test(String(prepareCall.body?.sha1 ?? '')), JSON.stringify(prepareCall?.body))
  check('绱犳潗鐩翠紶鐢?PUT锛孋ontent-Type 涓庡０鏄庝竴鑷?, sent.some((item) => item.method === 'PUT' && item.target.includes('cos.example.com')), '')
  const checkinState = (await call('/qq-free/state')).body.checkins
  check('绛惧埌璁板綍淇濆瓨鍦ㄦ湰鍦?, checkinState.total >= 1
    && checkinState.top.some((entry) => entry.memberOpenid === 'CHECKIN1' && entry.points === checkinGain && entry.days === 1), JSON.stringify(checkinState))
  const beforeCheckinAgain = sent.length
  ws.emit({ op: 0, s: 47, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CHECKIN2', content: '绛惧埌锛?, group_openid: GROUP, mentions: [], author: { member_openid: 'CHECKIN1', member_nickname: '绛惧埌鍛?, member_role: 'member' } } })
  await sleep(200)
  const checkinAgain = sent.slice(beforeCheckinAgain).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHECKIN2')
  check('鍚屼竴澶╅噸澶嶇鍒颁笉鍐嶅姞绉垎', Boolean(checkinAgain) && messageText(checkinAgain).includes('宸茬粡绛惧埌杩?)
    && !messageText(checkinAgain).includes('绛惧埌鎴愬姛'), messageText(checkinAgain))
  const againImageUrl = imageOf(checkinAgain)
  check('褰撳ぉ閲嶅绛惧埌鐢ㄥ悓涓€寮犲浘锛堜笉鎹㈡柊鐨勶級', againImageUrl.length > 0 && againImageUrl === checkinImageUrl,
    `${checkinImageUrl} vs ${againImageUrl}`)
  check('閲嶅绛惧埌涓嶅啀閲嶆柊涓婁紶绱犳潗', !sent.slice(beforeCheckinAgain).some((item) => item.target.endsWith('/v2/media-images/prepare')),
    JSON.stringify(sent.slice(beforeCheckinAgain).map((item) => item.target)))
  const checkinStateAgain = (await call('/qq-free/state')).body.checkins
  check('閲嶅绛惧埌涓嶉噸澶嶆秷鑰楁柊鍥?, checkinStateAgain.top.find((entry) => entry.memberOpenid === 'CHECKIN1')?.imageUrl === checkinImageUrl,
    JSON.stringify(checkinStateAgain.top.find((entry) => entry.memberOpenid === 'CHECKIN1')?.imageUrl))
  const beforeCheckinMention = sent.length
  ws.emit({ op: 0, s: 48, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CHECKIN3', content: '<@!BOT> 绛惧埌', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'CHECKIN2', member_nickname: '鍙︿竴涓?, member_role: 'member' } } })
  await sleep(200)
  const checkinMention = sent.slice(beforeCheckinMention).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHECKIN3')
  check('銆孈鏈哄櫒浜?绛惧埌銆嶄篃鑳界鍒?, Boolean(checkinMention) && messageText(checkinMention).includes('绛惧埌鎴愬姛'), messageText(checkinMention))
  const mentionImageUrl = imageOf(checkinMention)
  check('鎹釜浜虹鍒版崲涓€寮犱笉涓€鏍风殑鍥?, mentionImageUrl.length > 0 && mentionImageUrl !== checkinImageUrl, `${checkinImageUrl} vs ${mentionImageUrl}`)
  // 鎸囦护鍓嶉潰甯?/ 涔熻兘璇嗗埆
  const beforeSlashCheckin = sent.length
  ws.emit({ op: 0, s: 49, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CHECKIN-SLASH', content: '<@BOT> /绛惧埌', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'CHECKIN3', member_nickname: '鏂滄潬', member_role: 'member' } } })
  await sleep(200)
  const slashCheckin = sent.slice(beforeSlashCheckin).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHECKIN-SLASH')
  check('銆孈鏈哄櫒浜?/绛惧埌銆嶄篃鑳界鍒?, Boolean(slashCheckin) && messageText(slashCheckin).includes('绛惧埌鎴愬姛'), messageText(slashCheckin))
  // 瀹樻柟 @ 鏍煎紡 <qqbot-at-user id="..."/> + 绱ц窡鏂滄潬鎸囦护锛堟棤绌烘牸锛?  const beforeOfficialAt = sent.length
  ws.emit({ op: 0, s: 53, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-OFFICIAL-AT', content: `<qqbot-at-user id="BOT"/>/绛惧埌`, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'CHECKIN4', member_nickname: '瀹樻柟鑹剧壒', member_role: 'member' } } })
  await sleep(200)
  const officialAtCheckin = sent.slice(beforeOfficialAt).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-OFFICIAL-AT')
  check('瀹樻柟 <qqbot-at-user/> 绱ц窡 /绛惧埌 鑳借瘑鍒?, Boolean(officialAtCheckin) && messageText(officialAtCheckin).includes('绛惧埌鎴愬姛'), messageText(officialAtCheckin))
  // 缇ょ鐞嗗懡浠ゅ悓鏍锋敮鎸佸畼鏂?@ 鏍煎紡 + 鏂滄潬
  const beforeOfficialCmd = sent.length
  ws.emit({ op: 0, s: 54, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-OFFICIAL-CMD', content: `<qqbot-at-user id="BOT"/> 缇や俊鎭痐, group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'ADMIN1', member_role: 'admin' } } })
  await sleep(200)
  const officialCmd = sent.slice(beforeOfficialCmd).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-OFFICIAL-CMD')
  check('瀹樻柟 @ 鏍煎紡涓嬨€岀兢淇℃伅銆嶈兘璇嗗埆', Boolean(officialCmd) && String(officialCmd.body?.content ?? '').includes('缇よ亰淇℃伅'), String(officialCmd?.body?.content ?? ''))
  // 娌″紑鍚鍒?/ 浠婃棩杩愬娍鐨勭兢锛氬彂杩欎袱涓寚浠や笉瑕佹湁浠讳綍鍙嶅簲
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['chat'] })
  const beforeSilent = sent.length
  ws.emit({ op: 0, s: 50, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-SILENT-CHECKIN', content: '绛惧埌', group_openid: GROUP, mentions: [], author: { member_openid: 'SILENT1', member_nickname: '瀹夐潤', member_role: 'member' } } })
  ws.emit({ op: 0, s: 51, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-SILENT-FORTUNE', content: '浠婃棩杩愬娍', group_openid: GROUP, mentions: [], author: { member_openid: 'SILENT1', member_nickname: '瀹夐潤', member_role: 'member' } } })
  ws.emit({ op: 0, s: 52, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-SILENT-SLASH', content: '<@BOT> /绛惧埌', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'SILENT1', member_nickname: '瀹夐潤', member_role: 'member' } } })
  await sleep(300)
  const silentReplies = sent.slice(beforeSilent).filter((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  check('鏈紑鍚鍒?杩愬娍鐨勭兢鍙戣繖浜涙寚浠ゅ畬鍏ㄦ病鍙嶅簲', silentReplies.length === 0,
    JSON.stringify(silentReplies.map((item) => item.body?.content)).slice(0, 300))
  // 璧炲姪锛氭暣缇ゅ姛鑳藉叏鍏充篃鐓у父鍥炪€岃阿璋㈣禐鍔┿€? 鏀舵鍥撅紝鍜屾枃瀛楀悓鍦ㄤ竴鏉?Markdown
  const beforeSponsor = sent.length
  ws.emit({ op: 0, s: 55, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-SPONSOR', content: '<@BOT> 璧炲姪', group_openid: GROUP, mentions: [{ bot: true, is_you: true }], author: { member_openid: 'SPONSOR1', member_nickname: '璧炲姪浜?, member_role: 'member' } } })
  await sleep(400)
  const sponsorReply = sent.slice(beforeSponsor).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-SPONSOR')
  const sponsorMarkdown = String(sponsorReply?.body?.markdown?.content ?? '')
  check('缇ら噷 @鏈哄櫒浜?璇淬€岃禐鍔┿€嶄細鍥炶阿骞跺甫鏀舵鍥?, Boolean(sponsorReply) && sponsorMarkdown.includes('璋㈣阿璧炲姪')
    && /!\[璧炲姪鐮?#\d+px #\d+px\]\(qqbot-media:\/\/image\/v1\//.test(sponsorMarkdown), sponsorMarkdown.slice(0, 200))
  check('璧炲姪鍥炲簲涓嶅彈缇ゅ姛鑳藉紑鍏冲奖鍝?, sponsorReply?.body?.msg_type === 2)
  const beforeSponsorPlain = sent.length
  ws.emit({ op: 0, s: 56, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-SPONSOR-PLAIN', content: '璧炲姪', group_openid: GROUP, mentions: [], author: { member_openid: 'SPONSOR1', member_nickname: '璧炲姪浜?, member_role: 'member' } } })
  await sleep(300)
  check('缇ら噷娌?@ 鏈哄櫒浜烘椂銆岃禐鍔┿€嶄笉鎶㈣瘽', !sent.slice(beforeSponsorPlain).some((item) => item.body?.msg_id === 'EV-SPONSOR-PLAIN'))
  await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })
  // 绉佽亰涔熻銆岃禐鍔┿€嶏紝涓旂鑱婇棽鑱婂叧鎺変篃瑕佸洖
  await call('/qq-free/config', 'POST', { privateChatEnabled: false })
  const beforePrivateSponsor = sent.length
  ws.emit({ op: 0, s: 57, t: 'C2C_MESSAGE_CREATE', d: { id: 'EV-SPONSOR-C2C', content: '璧炲姪', author: { user_openid: 'PRIVATEUSER1' } } })
  await sleep(400)
  const privateSponsor = sent.slice(beforePrivateSponsor).find((item) => item.target.endsWith('/v2/users/PRIVATEUSER1/messages') && item.body?.msg_id === 'EV-SPONSOR-C2C')
  check('绉佽亰璇淬€岃禐鍔┿€嶄篃鍥炶阿骞跺甫鍥撅紙闂茶亰鍏充簡涔熺収甯革級', Boolean(privateSponsor)
    && String(privateSponsor.body?.markdown?.content ?? '').includes('璋㈣阿璧炲姪'), String(privateSponsor?.body?.markdown?.content ?? '').slice(0, 160))
  await call('/qq-free/config', 'POST', { privateChatEnabled: true })

  // 鍥炲綊锛氱兢寮€鍏虫槸鍞竴鐪熺浉鈥斺€斿紑鍚姛鑳藉悗绔嬪埢鐢熸晥锛屼笉鏀瑰叏灞€璁剧疆涔熶笉浼氳璇垽鎴愬叧闂?  for (const [feature, flagKey, listKey] of [
    ['welcome', 'welcomeEnabled', 'welcomeGroups'],
    ['fortune', 'fortuneEnabled', 'fortuneGroups'],
    ['joinVerify', 'joinVerifyEnabled', 'joinVerifyGroups'],
    ['moderation', 'moderationEnabled', 'moderationGroups'],
  ]) {
    await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: [] })
    await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: [feature] })
    const st = (await call('/qq-free/state')).body
    const stateRow = st.groupFeatureStates.find((item) => item.groupOpenid === GROUP)
    check(`寮€鍚€?{feature}銆嶅悗鍔熻兘寮€鍏崇珛鍒荤敓鏁坄, Array.isArray(stateRow?.enabled) && stateRow.enabled.includes(feature),
      JSON.stringify(stateRow))
    check(`寮€鍚€?{feature}銆嶅悗鍏ㄥ眬鎬诲紑鍏宠嚜鍔ㄧ偣浜甡, st[feature === 'moderation' ? 'moderation' : feature]?.enabled === true
      || st[feature]?.enabled === true, JSON.stringify({ feature, cfg: st[feature] }))
  }
  await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })

  // 鍙屽悜鍚屾锛氱兢鍔熻兘寮€鍏?鈫?缇ょ鐞嗗叏灞€璁剧疆锛堜互鍓嶅彧鍐欏弽浜嗗瓧娈碉紝涓よ竟鐪嬭捣鏉ユ案杩滃涓嶄笂锛?  // A. 缇ゅ姛鑳介噷寮€銆岃繚绂佽瘝銆嶁啋 缇ょ鐞嗐€岃繚绂佽瘝鐢熸晥缇ゃ€嶇珛鍒诲嚭鐜拌繖涓兢
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['chat', 'moderation'] })
  let syncState = (await call('/qq-free/state')).body
  check('缇ゅ姛鑳藉紑鍚繚绂佽瘝鍚庯紝缇ょ鐞嗙敓鏁堢兢绔嬪埢鍚屾', (syncState.moderation?.groups ?? []).includes(GROUP),
    JSON.stringify(syncState.moderation))
  // B. 缇ゅ姛鑳介噷鍏炽€岃繚绂佽瘝銆嶁啋 缇ょ鐞嗙敓鏁堢兢鍚屾绉婚櫎
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['chat'] })
  syncState = (await call('/qq-free/state')).body
  check('缇ゅ姛鑳藉叧闂繚绂佽瘝鍚庯紝缇ょ鐞嗙敓鏁堢兢鍚屾绉婚櫎', !(syncState.moderation?.groups ?? []).includes(GROUP),
    JSON.stringify(syncState.moderation))
  // C. 缇ょ鐞嗛噷寮€銆屽叆缇ゆ杩庛€嶁啋 缇ゅ姛鑳藉紑鍏崇珛鍒昏窡鐫€鎵撳紑
  await call('/qq-free/config', 'POST', { welcomeEnabled: true, welcomeGroups: [GROUP], welcomeText: '娆㈣繋' })
  syncState = (await call('/qq-free/state')).body
  let syncRow = syncState.groupFeatureStates.find((item) => item.groupOpenid === GROUP)
  check('缇ょ鐞嗗紑鍚叆缇ゆ杩庡悗锛岀兢鍔熻兘寮€鍏崇珛鍒诲悓姝?, (syncRow?.enabled ?? []).includes('welcome'), JSON.stringify(syncRow))
  // D. 缇ょ鐞嗛噷鍏虫帀鍏ョ兢娆㈣繋 鈫?缇ゅ姛鑳藉紑鍏充篃璺熺潃鍏?  await call('/qq-free/config', 'POST', { welcomeEnabled: false })
  syncState = (await call('/qq-free/state')).body
  syncRow = syncState.groupFeatureStates.find((item) => item.groupOpenid === GROUP)
  check('缇ょ鐞嗗叧闂叆缇ゆ杩庡悗锛岀兢鍔熻兘寮€鍏崇珛鍒诲悓姝?, !(syncRow?.enabled ?? []).includes('welcome'), JSON.stringify(syncRow))
  // E. 淇濆瓨鏃犲叧閰嶇疆涓嶄細鍐叉帀鐢ㄦ埛鎵嬪姩閰嶅ソ鐨勭兢寮€鍏?  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['chat', 'moderation'] })
  await call('/qq-free/config', 'POST', { joinBannerText: '璇峰姞涓讳汉3645411938寮€鍚姛鑳? })
  syncState = (await call('/qq-free/state')).body
  syncRow = syncState.groupFeatureStates.find((item) => item.groupOpenid === GROUP)
  check('淇濆瓨鏃犲叧閰嶇疆涓嶆敼鍔ㄧ兢鍔熻兘寮€鍏?, (syncRow?.enabled ?? []).join(',') === 'chat,moderation', JSON.stringify(syncRow?.enabled))
  await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })
  await call('/qq-free/config', 'POST', { welcomeEnabled: false, welcomeGroups: [], moderationEnabled: false, moderationGroups: [] })

  result = await call('/qq-free/config', 'POST', {
    inactiveCleanupEnabled: true, inactiveCleanupGroups: [GROUP], inactiveCleanupTime: '03:00', inactiveCleanupDays: 1, inactiveCleanupMaxLevel: 1,
  })
  check('淇濆瓨娌夐粯娓呯悊璁剧疆', result.status === 200 && result.body.state.inactiveCleanup.enabled === true)
  // 娓呯悊鎺掓湡锛氭瘡闅斿嚑澶?/ 姣忔湀鍑犲彿 + 绛夌骇闃堝€?  result = await call('/qq-free/config', 'POST', {
    inactiveCleanupMode: 'every', inactiveCleanupEveryDays: 3, inactiveCleanupMonthDay: 15, inactiveCleanupMaxLevel: 2,
  })
  check('娌夐粯娓呯悊鍙缃瘡闅斿嚑澶?, result.status === 200
    && result.body.state.inactiveCleanup.mode === 'every'
    && result.body.state.inactiveCleanup.everyDays === 3
    && result.body.state.inactiveCleanup.maxLevel === 2, JSON.stringify(result.body.state.inactiveCleanup))
  result = await call('/qq-free/config', 'POST', { inactiveCleanupMode: 'monthly' })
  check('娌夐粯娓呯悊鍙缃瘡鏈堝嚑鍙?, result.status === 200 && result.body.state.inactiveCleanup.mode === 'monthly'
    && result.body.state.inactiveCleanup.monthDay === 15, JSON.stringify(result.body.state.inactiveCleanup))
  await call('/qq-free/config', 'POST', { inactiveCleanupMode: 'daily' })
  result = await call('/qq-free/inactive-cleanup', 'POST', { action: 'run' })
  check('娌夐粯娓呯悊绔嬪嵆妫€鏌ヤ笉鎶ラ敊', result.status === 200 && Array.isArray(result.body.results))
  await call('/qq-free/config', 'POST', { inactiveCleanupEnabled: false, inactiveCleanupGroups: [] })
}

result = await call('/qq-free/channel', 'POST', { enabled: false, confirm: true })
check('鍋滄閫氶亾', result.status === 200 && result.body.state.chat.state === 'stopped')

const remotePort = 37000 + (process.pid % 500)
result = await call('/qq-free/remote', 'POST', { enabled: true, port: remotePort, token: 'test12' })
check('鍚敤杩滅▼缃戦〉', result.status === 200 && result.body.state.remote.running === true && result.body.state.remote.token === 'test12', result.body.error)
const fixedBase = 'https://unit-test.tail1234.ts.net'
result = await call('/qq-free/remote', 'POST', {
  enabled: true, port: remotePort, token: 'test12', publicBaseUrl: `${fixedBase}/`,
})
check('鍥哄畾鍏綉鍦板潃鎸?http(s) 淇濆瓨骞跺幓鎺夋湯灏炬枩鏉?, result.status === 200 && result.body.state.remote.publicUrl === fixedBase, result.body.error)
const fixedLink = result.body.state.remote.publicUrls?.[0] ?? ''
check('涓荤綉椤甸摼鎺ョ敤鍥哄畾鍦板潃', fixedLink === `${fixedBase}/?token=test12`, fixedLink)
// 骞冲彴绱犳潗涓婁紶澶辫触鐨勫厹搴曪細鍥捐惤鍒版湰鏈猴紝鐢ㄦ彃浠惰嚜宸辩殑鍏綉鍦板潃鍙戯紙杩滅▼鍥惧簥甯稿父杞瓨澶辫触锛?// 娉ㄦ剰锛氱礌鏉愭槸鎸夊唴瀹?sha1 缂撳瓨鐨勶紝鎵€浠ヨ繖閲屽繀椤绘斁涓€寮?*娌′笂浼犺繃**鐨勬柊姹犲浘锛?// 鍚﹀垯浼氬懡涓紦瀛樸€佺洿鎺ヨ繑鍥炰箣鍓嶇殑 qqbot-media:// 鍦板潃锛屾祴涓嶅埌鍏滃簳銆?writeFileSync(join(poolDir, 'pool-c.png'), fakePng(1234, 1700))
const poolIndex = JSON.parse(readFileSync(join(poolDir, 'index.json'), 'utf8'))
poolIndex.push({ file: 'pool-c.png', character: '鍏滃簳瑙掕壊', work: '鍏滃簳浣滃搧', width: 1234, height: 1700 })
writeFileSync(join(poolDir, 'index.json'), JSON.stringify(poolIndex))
mediaUploadBroken = true
const beforeHostedCheckin = sent.length
ws.emit({ op: 0, s: 200, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CHECKIN-HOSTED', content: '绛惧埌', group_openid: GROUP, mentions: [], author: { member_openid: 'CHECKIN5', member_nickname: '鏈満鍥?, member_role: 'member' } } })
await sleep(400)
const hostedReply = sent.slice(beforeHostedCheckin).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-CHECKIN-HOSTED')
const hostedUrl = (/!\[[^\]]*\]\((https?:\/\/[^)]+)\)/.exec(String(hostedReply?.body?.markdown?.content ?? '')) || [])[1] ?? ''
check('绱犳潗涓婁紶澶辫触鏃堕€€鍥炴湰鏈哄叕缃戝湴鍧€鎵樼', hostedUrl.startsWith(`${fixedBase}/checkin/`), hostedUrl)
const hostedImage = await httpCall(`http://127.0.0.1:${remotePort}${hostedUrl.slice(fixedBase.length)}`)
check('鏈満 /checkin/ 鑳藉彇鍒板浘鐗囧瓧鑺?, hostedImage.status === 200
  && String(hostedImage.headers['content-type'] ?? '').startsWith('image/'), JSON.stringify({ status: hostedImage.status, type: hostedImage.headers['content-type'] }))
check('/checkin/ 鎸℃帀鐩綍绌胯秺涓庨潪娉曟枃浠跺悕', (await httpCall(`http://127.0.0.1:${remotePort}/checkin/..%2Fconfig.json`)).status === 404
  && (await httpCall(`http://127.0.0.1:${remotePort}/checkin/notahash.png`)).status === 404)
mediaUploadBroken = false
const badBase = await call('/qq-free/remote', 'POST', { enabled: true, port: remotePort, token: 'test12', publicBaseUrl: 'not-a-url' })
check('闈炴硶鍏綉鍦板潃琚嫆缁?, badBase.status !== 200, JSON.stringify(badBase.body))
result = await call('/qq-free/remote', 'POST', { enabled: true, port: remotePort, token: 'test12', tunnelEnabled: true })
check('cloudflared 涓存椂闅ч亾宸插仠鐢紙澶栫綉鍙蛋 Funnel锛?, result.status === 200 && result.body.state.remote.tunnel.enabled === false, JSON.stringify(result.body.state.remote.tunnel))
await sleep(200)
const remoteBase = `http://127.0.0.1:${remotePort}`
const pageRes = await httpCall(`${remoteBase}/`)
check('杩滅▼缃戦〉鍙墦寮€', pageRes.status === 200 && pageRes.text.includes('QQ鏈哄櫒浜烘帶鍒跺彴'))
const unauth = await httpCall(`${remoteBase}/api/state`)
check('杩滅▼鎺ュ彛鎷掔粷鏃?token', unauth.status === 401)
const authRes = await httpCall(`${remoteBase}/api/state`, { headers: { authorization: 'Bearer test12' } })
const authBody = authRes.json()
check('杩滅▼鎺ュ彛 token 鍙敤', authRes.status === 200 && authBody.ok === true && Array.isArray(authBody.targets))
const remoteSend = await httpCall(`${remoteBase}/api/send`, {
  method: 'POST',
  headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { targetId, text: '杩滅▼缃戦〉鍙戦€佹祴璇? },
})
check('杩滅▼缃戦〉鍙彂瑷€', remoteSend.status === 200 && remoteSend.json().ok === true)
// 涓荤綉椤典篃鑳芥敼楠岃瘉澶辫触澶勭悊锛堢洿鎺ョ敓鏁堬級
const remoteJvSave = await httpCall(`${remoteBase}/api/joinVerifySettings`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { failAction: 'mute', muteMinutes: 45 },
})
check('涓荤綉椤靛彲淇濆瓨楠岃瘉澶辫触澶勭悊', remoteJvSave.status === 200
  && remoteJvSave.json().joinVerify?.failAction === 'mute'
  && remoteJvSave.json().joinVerify?.muteMinutes === 45, JSON.stringify(remoteJvSave.json()))
const remotePageHtml2 = (await httpCall(`${remoteBase}/`)).text
check('涓荤綉椤垫湁楠岃瘉澶辫触澶勭悊鎺т欢', remotePageHtml2.includes('id="jvFailAction"') && remotePageHtml2.includes('id="jvFailSave"'))
await call('/qq-free/config', 'POST', { joinVerifyFailAction: 'kick' })

// NapCat 鍙鍚屾锛氶厤缃繚瀛樸€佹湭杩炴帴鏃舵槑纭姤閿?result = await call('/qq-free/config', 'POST', { napcatSyncEnabled: true, napcatWsUrl: 'ws://127.0.0.1:3999' })
check('淇濆瓨 NapCat 鍚屾璁剧疆', result.status === 200
  && result.body.state.napcat.enabled === true
  && result.body.state.napcat.wsUrl === 'ws://127.0.0.1:3999')
const napcatSyncFail = await call('/qq-free/napcat-sync', 'POST', {})
check('NapCat 鏈繛鎺ユ椂缁欏嚭鏄庣‘鎻愮ず', napcatSyncFail.status === 400
  && /NapCat 鏈繛鎺?.test(String(napcatSyncFail.body.error ?? '')), JSON.stringify(napcatSyncFail.body))
const napcatRosterFail = await call('/qq-free/napcat-roster', 'POST', { groupOpenid: GROUP })
check('NapCat 鏈繛鎺ユ椂鎴愬憳鍚嶅崟鎺ュ彛鏄庣‘鎶ラ敊', napcatRosterFail.status === 400
  && /NapCat 鏈繛鎺?.test(String(napcatRosterFail.body.error ?? '')), JSON.stringify(napcatRosterFail.body))
check('涓荤綉椤垫湁 NapCat 鍚屾鍏ュ彛', remotePageHtml2.includes('id="napcatSyncBtn"') && remotePageHtml2.includes('id="napcatStatus"'))
const remoteJoinLevel = await httpCall(`${remoteBase}/api/joinLevel`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { action: 'save', groupOpenid: GROUP, enabled: true, minLevel: 28 },
})
const remoteJoinLevelState = remoteJoinLevel.json().state || {}
check('涓荤綉椤靛彲淇濆瓨绛夌骇鑷姩鍚屾剰', remoteJoinLevel.status === 200
  && remoteJoinLevelState.joinLevelRules?.[GROUP]?.enabled === true
  && remoteJoinLevelState.joinLevelRules?.[GROUP]?.minLevel === 28, String(remoteJoinLevel.body))
check('涓荤綉椤垫湁绛夌骇鑷姩鍚屾剰鍏ュ彛', remotePageHtml2.includes('id="joinLevelList"') && remotePageHtml2.includes('id="joinLevelNotice"'))
await call('/qq-free/join-level', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, minLevel: 28 })
check('涓荤綉椤垫湁 NapCat 鎴愬憳鍚嶅崟鍏ュ彛', remotePageHtml2.includes('id="memberRosterLoad"') && remotePageHtml2.includes('id="memberRoster"'))
// 鍚嶅崟娓叉煋鐢?esc() 杞箟鏄电О锛岄〉闈㈣剼鏈噷蹇呴』瀹氫箟瀹冿紝鍚﹀垯鐐广€屽姞杞?NapCat 缇ゆ垚鍛樺悕鍗曘€嶄細鎶?esc is not defined
check('涓荤綉椤佃剼鏈噷瀹氫箟浜?esc 杞箟鍑芥暟', remotePageHtml2.includes('function esc('))
const mainRosterFail = await httpCall(`${remoteBase}/api/napcatRoster`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { groupOpenid: GROUP },
})
check('涓荤綉椤?NapCat 鍚嶅崟鎺ュ彛鍦ㄦ湭杩炴帴鏃舵槑纭姤閿?, mainRosterFail.status === 400
  && /NapCat 鏈繛鎺?.test(String(mainRosterFail.json().error ?? '')), String(mainRosterFail.body))
// 涓荤綉椤典篃鑳借缃綆绛夌骇娓呯悊锛堢洿鎺ョ敓鏁堬紱鍒嗙兢缃戦〉鏀瑰姩闇€瑕佺敵璇凤級
const remoteCleanupSave = await httpCall(`${remoteBase}/api/cleanupSettings`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: {
    enabled: true, groups: [GROUP], mode: 'every', time: '04:20', everyDays: 5,
    monthDay: 9, days: 3, maxLevel: 2,
  },
})
const cleanupState = remoteCleanupSave.json().inactiveCleanup || {}
check('涓荤綉椤靛彲璁剧疆浣庣瓑绾ф竻鐞嗘帓鏈?, remoteCleanupSave.status === 200
  && cleanupState.enabled === true
  && cleanupState.mode === 'every'
  && cleanupState.everyDays === 5
  && cleanupState.maxLevel === 2
  && cleanupState.days === 3, JSON.stringify(cleanupState))
check('涓荤綉椤垫湁浣庣瓑绾ф竻鐞嗚缃帶浠?, remotePageHtml2.includes('id="clEnabled"')
  && remotePageHtml2.includes('id="clMode"') && remotePageHtml2.includes('id="clSave"'))
await call('/qq-free/config', 'POST', { inactiveCleanupEnabled: false, inactiveCleanupGroups: [] })

// NapCat 杩炰笂鍚庯細銆岃幏鍙栦俊鎭€嶇殑澶村儚浼樺厛鐢?NapCat 鍖归厤鍒扮殑 QQ 鍙凤紙NapCat 娌℃湁澶村儚鎺ュ彛锛岀敤 QQ 澶村儚鐩撮摼锛?const napcatSocket = MockWebSocket.instances.find((item) => String(item.url).includes('3999'))
check('NapCat 瀹㈡埛绔凡鍙戣捣杩炴帴', Boolean(napcatSocket))
if (napcatSocket) {
  const napcatTargetName = (await call('/qq-free/state')).body.targets
    .find((item) => item.scope === 'group' && item.openid === GROUP)?.name ?? ''
  const joinSeconds = Math.floor(Date.parse('2026-11-20T09:00:00+08:00') / 1000)
  const napcatMember = { group_id: 1107324121, user_id: 3998645939, nickname: '鐩爣', card: '鐩爣', level: 3, qq_level: 24, join_time: joinSeconds, last_sent_time: joinSeconds }
  const strangerLevels = { 3998645939: 24, 3888888888: 42 }
  let napcatForwardText = '浠ｅ埛 鏃ヨ禋涓夌櫨'
  // 妯℃嫙鐪熷疄鐨勩€屽垹闄ゃ€嶈涔夛細鍘嗗彶閲岃兘娑堝け / 琚潤榛樺拷鐣ワ紱鏈哄櫒浜鸿嚜宸辩殑娑堟伅 id 鎵嶅垹寰楁帀
  const napcatHistoryDeleted = new Set()
  const napcatDeleteCalls = []
  const napcatOwnMessageIds = new Set()
  let napcatExtraHistory = []
  // 銆岃繃鏈熺敤渚嬨€嶄笓鐢ㄧ殑缇わ細鍜屼富娴嬭瘯缇ゅ垎寮€锛岄伩鍏嶇紦瀛樹簰鐩稿共鎵?  const STALE_GROUP = 'STALEGROUP000001'
  const STALE_NAPCAT_GID = 1760000001
  const napcatReplies = {
    get_login_info: { user_id: 3645411938, nickname: '娴嬭瘯鏈哄櫒浜? },
    // 涓や釜缇わ細涓绘祴璇曠兢 + 銆岃繃鏈熺敤渚嬨€嶄笓鐢ㄧ兢锛堥伩鍏嶄簰鐩稿共鎵帮級
    get_group_list: [
      { group_id: 1107324121, group_name: napcatTargetName },
      { group_id: STALE_NAPCAT_GID, group_name: '杩囨湡娴嬬兢' },
    ],
    get_group_member_list: [napcatMember],
    get_group_member_info: (params) => ({
      ...napcatMember,
      // 鏈哄櫒浜哄湪鏈兢鏄櫘閫氭垚鍛橈紙瀹炴祴锛氬垹鍒汉鐨勬秷鎭細琚?QQ 闈欓粯蹇界暐锛?      ...(String(params?.user_id) === '3645411938' ? { user_id: 3645411938, role: 'member' } : {}),
    }),
    get_stranger_info: (params) => ({ user_id: params.user_id, nickname: '鐩爣', qqLevel: strangerLevels[Number(params.user_id)] ?? 0 }),
    get_group_system_msg: {
      invited_requests: [],
      join_requests: [{
        request_id: 1796105631479999,
        invitor_uin: 3888888888,
        invitor_nick: '鏂扮敵璇蜂汉',
        requester_nick: '鏂扮敵璇蜂汉',
        group_name: napcatTargetName,
        group_id: 1107324121,
        message: '鎯宠繘缇?,
        checked: false,
      }],
    },
    // 缇ゅ巻鍙?+ 鍒犻櫎锛氬瀹炴ā鎷熷疄娴嬬殑 QQ 琛屼负鈥斺€?    //   路 delete_msg 姘歌繙杩斿洖 retcode:0锛圢apCat 涓嶅尯鍒嗘垚鍔?琚潤榛樺拷鐣ワ級
    //   路 鍒犮€岃嚜宸卞彂鐨勩€嶆秷鎭?鈫?鍘嗗彶閲屾秷澶?    //   路 鍒犮€屽埆浜虹殑銆嶆秷鎭紙鏈哄櫒浜轰笉鏄鐞嗗憳鏃讹級鈫?鎺ュ彛鎶ユ垚鍔燂紝浣嗗巻鍙查噷杩樺湪
    get_group_msg_history: () => [
      ...(napcatHistoryDeleted.size > 0
        ? []
        : []),
      {
        message_id: 9001,
        sender: { user_id: 3998645939, nickname: '鐩爣' },
        time: Math.floor(Date.now() / 1000),
        message: [{ type: 'forward', data: { id: 'FWD1' } }],
      },
      ...napcatExtraHistory.filter((item) => !napcatHistoryDeleted.has(String(item.message_id))),
    ],
    delete_msg: (params) => {
      napcatDeleteCalls.push(String(params?.message_id ?? ''))
      // 鏈哄櫒浜烘槸 member锛氬垹鍒汉鐨勬秷鎭細琚潤榛樺拷鐣ワ紱鍒犺嚜宸辩殑鎵嶇湡娑堝け
      const id = String(params?.message_id ?? '')
      if (napcatOwnMessageIds.has(id)) napcatHistoryDeleted.add(id)
      return null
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
  const beforeNapcatInfo = sent.length
  ws.emit({
    op: 0, s: 88, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-INFO-NAPCAT', content: '<@TARGET123456> 鑾峰彇淇℃伅', group_openid: GROUP, mentions: [{ bot: true, is_you: true }, { member_openid: 'TARGET123456', username: '鐩爣' }], author: { member_openid: 'NORMALUSER1', member_role: 'admin' } },
  })
  await sleep(500)
  const napcatInfoCalls = sent.slice(beforeNapcatInfo)
  const napcatInfoReply = napcatInfoCalls.find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-INFO-NAPCAT')
  const napcatInfoMarkdown = String(napcatInfoReply?.body?.markdown?.content ?? '')
  check('澶村儚鐢?NapCat 鐨?QQ 鍙锋嫾鐩撮摼锛堜紭鍏堜簬瀹樻柟澶村儚锛?, napcatInfoMarkdown.includes('![澶村儚 #100px #100px](https://q1.qlogo.cn/g?b=qq&nk=3998645939&s=640)') && !napcatInfoMarkdown.includes('example.com'), napcatInfoMarkdown)
  check('NapCat 澶村儚鍜岃幏鍙栦俊鎭悎骞跺湪涓€鏉℃秷鎭噷', napcatInfoReply?.body?.msg_type === 2
    && napcatInfoMarkdown.includes('QQ鍙凤細3998645939'), JSON.stringify(napcatInfoReply?.body))

  // 鎯呭喌涓€锛歈Q 鍙锋潵鑷湰鍦版垚鍛樿褰曪紙NapCat 鐢宠鍒楄〃閲屾病鏈夎繖涓汉锛夆啋 涔熻鏌ヤ竴娆¤祫鏂欏崱
  const beforeJoinLevel = sent.length
  ws.emit({
    op: 0, s: 89, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINREQ-LEVEL', username: '鐩爣', apply_at: '2026-12-01T14:00:00+08:00' },
  })
  await sleep(500)
  const joinLevelEntry = (await call('/qq-free/state')).body.pendingJoins.find((item) => item.memberOpenid === 'TARGET123456')
  check('鏈叆缇ょ殑鍏ョ兢鐢宠涔熻兘鎷垮埌璧勬枡鍗?QQ 绛夌骇', joinLevelEntry?.qqLevel === 24, JSON.stringify(joinLevelEntry))
  const joinLevelNotice = sent.slice(beforeJoinLevel).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const joinLevelText = String(joinLevelNotice?.body?.markdown?.content ?? joinLevelNotice?.body?.content ?? '')
  check('鐢宠閫氱煡閲屾樉绀鸿祫鏂欏崱绛夌骇鑰屼笉鏄€屽叆缇ゅ悗鍙銆?, joinLevelText.includes('QQ绛夌骇锛歀v 24')
    && !joinLevelText.includes('鍏ョ兢鍚庡彲瑙?), joinLevelText)

  // 鎯呭喌浜岋細鍏ㄦ柊鐨勭敵璇蜂汉锛堟湰鍦版病鏈夎褰曘€佷篃涓嶅湪缇ら噷锛夆啋 QQ 鍙蜂粠 NapCat 鐢宠鍒楄〃鏉ワ紝绛夌骇鍚屾牱鏄祫鏂欏崱绛夌骇
  const beforeNewApplicant = sent.length
  ws.emit({
    op: 0, s: 90, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'REQNEW0001', join_request_id: 'JOINREQ-NEW', username: '鏂扮敵璇蜂汉', apply_at: '2026-12-01T14:05:00+08:00', verify_info: { verify_message: '鎯宠繘缇? } },
  })
  await sleep(500)
  const newApplicantEntry = (await call('/qq-free/state')).body.pendingJoins.find((item) => item.memberOpenid === 'REQNEW0001')
  check('杩樻病鍏ョ兢鐨勬柊鐢宠浜轰篃鑳芥嬁鍒?QQ 鍙峰拰璧勬枡鍗＄瓑绾?, newApplicantEntry?.qq === '3888888888' && newApplicantEntry?.qqLevel === 42, JSON.stringify(newApplicantEntry))
  const newApplicantNotice = sent.slice(beforeNewApplicant).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`))
  const newApplicantText = String(newApplicantNotice?.body?.markdown?.content ?? newApplicantNotice?.body?.content ?? '')
  check('鏂扮敵璇蜂汉閫氱煡閲屾槸璧勬枡鍗＄瓑绾с€佹湰缇ょ瓑绾ф樉绀烘湭鍏ョ兢', newApplicantText.includes('QQ绛夌骇锛歀v 42')
    && newApplicantText.includes('鏈兢绛夌骇锛氭湭鍏ョ兢')
    && newApplicantText.includes('QQ鍙凤細3888888888'), newApplicantText)

  // 鈹€鈹€ 鍚嶅崟閾炬帴鑷姩鍚屾剰鍏ョ兢锛圦Q 鍙峰悕鍗曢殢鏃舵洿鏂帮紝姣忕兢涓€浠斤級鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
  const WL = 'https://list.example.com/qq.txt'
  const wlSave = await call('/qq-free/join-whitelist', 'POST', {
    action: 'save', groupOpenid: GROUP, enabled: true, url: WL, intervalMinutes: 5,
  })
  check('淇濆瓨鏈兢鍚嶅崟閾炬帴骞剁珛鍒绘媺涓€娆″悕鍗?, wlSave.status === 200
    && wlSave.body.state.joinWhitelistRules?.[GROUP]?.enabled === true
    && wlSave.body.joinWhitelist?.count === 2
    && whitelistFetches.length > 0, JSON.stringify(wlSave.body.joinWhitelist))
  check('寮€鍚悕鍗曡嚜鍔ㄥ悓鎰忓繀椤诲厛濉摼鎺?,
    (await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: '' })).status !== 200)
  check('鍚嶅崟閾炬帴蹇呴』鏄?http(s)',
    (await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: 'ftp://x/y' })).status !== 200)

  // 鍚嶅崟閲岀殑 QQ 鍙凤紙3998645939锛屾潵鑷湰鍦版垚鍛樿褰曪級鈫?鑷姩鍚屾剰
  const beforeWlHit = sent.length
  ws.emit({
    op: 0, s: 94, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL1', username: '鐩爣' },
  })
  await sleep(500)
  check('鍚嶅崟閲岀殑 QQ 鍙疯嚜鍔ㄥ悓鎰忓叆缇?, sent.slice(beforeWlHit).some((item) => item.target.includes('/approval_join_request/TARGET123456') && item.body?.op === 'approve'),
    JSON.stringify(sent.slice(beforeWlHit).map((item) => ({ t: item.target, b: item.body }))))
  check('鍚嶅崟鍛戒腑缁撴灉鍐欒繘鐘舵€?, ['in-list', 'approved'].includes(String((await call('/qq-free/state')).body.joinWhitelist?.last?.result ?? '')))

  // 鍚嶅崟澶栫殑 QQ 鍙凤紙鎶婂悕鍗曟崲鎺夛紝3998645939 灏变笉鍦ㄥ悕鍗曢噷浜嗭級鈫?浠€涔堥兘涓嶅仛锛岀収鏃ц蛋鍘熸祦绋?  await sleep(2200)
  whitelistText = '111111111\n222222222'
  const beforeWlMiss = sent.length
  ws.emit({
    op: 0, s: 95, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL2', username: '鐩爣' },
  })
  await sleep(500)
  const wlMissCalls = sent.slice(beforeWlMiss)
  check('涓嶅湪鍚嶅崟閲岀殑鐢宠涓嶈嚜鍔ㄥ悓鎰?, !wlMissCalls.some((item) => item.target.includes('/approval_join_request/TARGET123456')))
  // 鍚嶅崟澶栫殑鐢宠浜虹収鏃ц蛋鍘熸潵鐨勬祦绋嬶細鍙湁涓€鏉℃櫘閫氱殑鍏ョ兢鐢宠閫氱煡锛屼笉鎻愩€屽悕鍗曘€嶈繖鍥炰簨
  const wlMissTexts = wlMissCalls.map((item) => String(item.body?.content ?? item.body?.markdown?.content ?? ''))
  check('涓嶅湪鍚嶅崟閲岀殑鐢宠涓嶆彁鍚嶅崟锛堢収鏃у彧鍙戞櫘閫氱敵璇烽€氱煡锛?,
    wlMissTexts.every((text) => !/鍚嶅崟/.test(text)) && wlMissTexts.some((text) => text.includes('鏂板叆缇ょ敵璇?)),
    JSON.stringify(wlMissTexts))
  check('鍚嶅崟澶栫粨鏋滆褰曚负 not-in-list', (await call('/qq-free/state')).body.joinWhitelist?.last?.result === 'not-in-list')

  // 閾炬帴鍐呭鏇存柊锛堝悕鍗曢噷鍔犱汉锛夆啋 涓嬩竴娆＄敵璇锋寜闇€鍒锋柊锛岀珛鍒荤敓鏁?  // 锛堟瘡娆＄敵璇烽兘浼氭媺鏈€鏂板悕鍗曪紝鍙仛 2 绉掑悎骞讹紝鎵€浠ヨ繖閲岀瓑涓€涓嬪啀鏀归摼鎺ワ級
  await sleep(2200)
  whitelistText = '3998645939\n3888888888'
  const beforeWlNew = sent.length
  ws.emit({
    op: 0, s: 96, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'REQNEW0001', join_request_id: 'JOINWL3', username: '鏂扮敵璇蜂汉' },
  })
  await sleep(500)
  check('閾炬帴閲屾柊澧炵殑 QQ 鍙风珛鍒荤敓鏁堝苟鑷姩鍚屾剰', sent.slice(beforeWlNew).some((item) => item.target.includes('/approval_join_request/REQNEW0001') && item.body?.op === 'approve'),
    JSON.stringify(sent.slice(beforeWlNew).map((item) => ({ t: item.target, b: item.body }))))

  // 鎵嬪姩鍒锋柊 / 鏍稿鎺ュ彛
  await sleep(2200)
  whitelistText = '3998645939'
  const wlRefresh = await call('/qq-free/join-whitelist', 'POST', { action: 'refresh', groupOpenid: GROUP })
  check('鎵嬪姩鍒锋柊鍚嶅崟', wlRefresh.status === 200 && wlRefresh.body.joinWhitelist?.count === 1, JSON.stringify(wlRefresh.body))
  const wlTestIn = await call('/qq-free/join-whitelist', 'POST', { action: 'test', groupOpenid: GROUP, qq: '3998645939' })
  check('鏍稿锛氬悕鍗曢噷鐨?QQ 鍙疯繑鍥炲懡涓?, wlTestIn.status === 200 && wlTestIn.body.result?.matched === true, JSON.stringify(wlTestIn.body))
  const wlTestOut = await call('/qq-free/join-whitelist', 'POST', { action: 'test', groupOpenid: GROUP, qq: '123123123' })
  check('鏍稿锛氬悕鍗曞鐨?QQ 鍙疯繑鍥炴湭鍛戒腑', wlTestOut.status === 200 && wlTestOut.body.result?.matched === false
    && wlTestOut.body.result?.reason === 'not-in-list', JSON.stringify(wlTestOut.body))

  // 閾炬帴鎸備簡锛氭部鐢ㄤ笂涓€娆＄殑鍚嶅崟锛屼笉鑳藉洜姝ゆ妸浜烘斁杩涙潵锛屼篃涓嶈兘鎶婁汉鎸″湪澶栭潰
  whitelistBroken = true
  const beforeWlBroken = sent.length
  ws.emit({
    op: 0, s: 97, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL4', username: '鐩爣锛堥摼鎺ユ寕浜嗭級' },
  })
  await sleep(500)
  check('鍚嶅崟閾炬帴鎸傛帀鏃舵部鐢ㄤ笂涓€娆＄殑鍚嶅崟', sent.slice(beforeWlBroken).some((item) => item.target.includes('/approval_join_request/TARGET123456') && item.body?.op === 'approve'),
    JSON.stringify(sent.slice(beforeWlBroken).map((item) => ({ t: item.target, b: item.body }))))
  whitelistBroken = false

  // 鍏虫帀寮€鍏冲悗涓嶅啀鑷姩鍚屾剰
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, url: WL })
  const beforeWlOff = sent.length
  ws.emit({
    op: 0, s: 98, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL5', username: '鐩爣锛堝紑鍏冲叧浜嗭級' },
  })
  await sleep(500)
  check('鍏抽棴鍚嶅崟鑷姩鍚屾剰鍚庝笉鍐嶈嚜鍔ㄩ€氳繃', !sent.slice(beforeWlOff).some((item) => item.target.includes('/approval_join_request/TARGET123456')))

  // 鍚嶅崟寮€鍏虫槸鐙珛鐨勶細杩欎釜缇ゆ病寮€銆屽叆缇ょ敵璇峰鐞嗐€嶄篃瑕佹寜鍚嶅崟鏀捐
  await sleep(2200)
  whitelistText = '3998645939'
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: WL })
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['welcome', 'joinNotice'] })
  const beforeWlNoJoinRequest = sent.length
  ws.emit({
    op: 0, s: 99, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL6', username: '鐩爣锛堢兢鍔熻兘娌″紑锛? },
  })
  await sleep(500)
  check('缇ゆ病寮€銆屽叆缇ょ敵璇峰鐞嗐€嶆椂鍚嶅崟鍐呬粛鐒惰嚜鍔ㄦ斁琛?,
    sent.slice(beforeWlNoJoinRequest).some((item) => item.target.includes('/approval_join_request/TARGET123456') && item.body?.op === 'approve'),
    JSON.stringify(sent.slice(beforeWlNoJoinRequest).map((item) => ({ t: item.target, b: item.body }))))
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, url: WL })
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['joinRequest'] })
  await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: 'REQNEW0001' })

  // 鈹€鈹€ 鍚嶅崟涓庡叾瀹冨叆缇ゅ姛鑳戒笉鎵撴灦 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
  // 鈶?鍚嶅崟鏀捐鐨勪汉涓嶅啀璧颁汉鏈洪獙璇侊紙鍚﹀垯鍚嶅崟閲岀殑浜轰篃瓒呮椂琚瑷€/韪㈠嚭锛岀櫧鍚嶅崟灏辩櫧鍐欎簡锛?  await sleep(2200)
  whitelistText = '3998645939'
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: WL })
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['joinRequest', 'joinVerify'] })
  const beforeWlVerify = sent.length
  ws.emit({
    op: 0, s: 100, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL7', username: '鐩爣' },
  })
  await sleep(500)
  check('鍚嶅崟鏀捐鍚庡叆缇ょ敵璇疯鑷姩鍚屾剰', sent.slice(beforeWlVerify).some((item) => item.target.includes('/approval_join_request/TARGET123456') && item.body?.op === 'approve'))
  const beforeWlJoin = sent.length
  ws.emit({ op: 0, s: 101, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'TARGET123456', username: '鐩爣' } })
  await sleep(400)
  const wlJoinCalls = sent.slice(beforeWlJoin)
  check('鍚嶅崟鏀捐鐨勪汉鍏ョ兢鏃朵笉鍙戦獙璇佺爜', !wlJoinCalls.some((item) => /楠岃瘉鐮亅鍒嗛挓鍐?@鏈哄櫒浜?.test(String(item.body?.content ?? item.body?.markdown?.content ?? ''))),
    JSON.stringify(wlJoinCalls.map((item) => item.body?.content)))
  check('鍚嶅崟鏀捐鐨勪汉鍏ョ兢鏃朵笉杩涢獙璇侀槦鍒?, !((await call('/qq-free/state')).body.joinVerifications || [])
    .some((item) => item.memberOpenid === 'TARGET123456'))

  // 鈶?鍚嶅崟鍒跺紑鐫€鏃讹紝鍚嶅崟澶栫殑浜轰笉鍐嶉潬闂瓟鏀捐锛堝悕鍗曟槸绗竴閬撶‖闂ㄦ锛夛紝杞汉宸?  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: WL })
  await sleep(2200)
  whitelistText = '111111111'
  await call('/qq-free/join-answer', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, question: '鏆楀彿', answer: '寮€闂? })
  const beforeWlAnswer = sent.length
  ws.emit({
    op: 0, s: 102, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'WLANSWER01', join_request_id: 'JOINWL8', username: '鍚嶅崟澶栦絾绛斿', verify_info: { verify_message: '寮€闂? } },
  })
  await sleep(500)
  check('鍚嶅崟澶栧嵆浣跨瓟瀵逛篃涓嶈嚜鍔ㄥ悓鎰忥紙鍚嶅崟鏄‖闂ㄦ锛岃浆浜哄伐锛?,
    !sent.slice(beforeWlAnswer).some((item) => item.target.includes('/approval_join_request/WLANSWER01')),
    JSON.stringify(sent.slice(beforeWlAnswer).map((item) => ({ t: item.target, b: item.body }))))
  check('鍚嶅崟澶栫殑鐢宠鐣欏湪寰呭鐞嗗垪琛?, (await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'WLANSWER01'))

  // 鈶?1 鍚嶅崟鍐?+ 闂瓟閮介€氳繃 鈫?鎵嶈嚜鍔ㄥ悓鎰忥紙鍏ㄩ儴閫氳繃鎵嶅悓鎰忥級
  whitelistText = '3998645939'
  await sleep(2200)
  const beforeWlAllOk = sent.length
  ws.emit({
    op: 0, s: 103, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL9', username: '鐩爣', verify_info: { verify_message: '寮€闂? } },
  })
  await sleep(600)
  check('鍚嶅崟鍐呬笖闂瓟涔熼€氳繃 鈫?鑷姩鍚屾剰', sent.slice(beforeWlAllOk).some((item) => item.target.includes('/approval_join_request/TARGET123456') && item.body?.op === 'approve'),
    JSON.stringify(sent.slice(beforeWlAllOk).map((item) => ({ t: item.target, b: item.body }))))

  // 鈶?2 鍚嶅崟鍐呬絾闂瓟绛旈敊 鈫?涓嶈嚜鍔ㄥ悓鎰忥紙涔熷繀椤诲叏閮ㄩ€氳繃锛?  const beforeWlHalf = sent.length
  ws.emit({
    op: 0, s: 104, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'TARGET123456', join_request_id: 'JOINWL10', username: '鐩爣', verify_info: { verify_message: '璇撮敊浜? } },
  })
  await sleep(600)
  check('鍚嶅崟鍐呬絾闂瓟绛旈敊 鈫?涓嶈嚜鍔ㄥ悓鎰忥紙鍏ㄩ儴閫氳繃鎵嶆壒锛?,
    !sent.slice(beforeWlHalf).some((item) => item.target.includes('/approval_join_request/TARGET123456')),
    JSON.stringify(sent.slice(beforeWlHalf).map((item) => ({ t: item.target, b: item.body }))))

  // 鈶?3 鍚嶅崟澶?+ 缇よ缃€岃嚜鍔ㄦ嫆缁濄€嶁啋 鑷姩鎷掔粷
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: WL, outside: 'reject' })
  await sleep(2200)
  whitelistText = '111111111'
  await call('/qq-free/join-whitelist', 'POST', { action: 'refresh', groupOpenid: GROUP })
  const beforeWlReject = sent.length
  ws.emit({
    op: 0, s: 105, t: 'GROUP_JOIN_REQUEST',
    d: { group_openid: GROUP, member_openid: 'WLREJECT01', join_request_id: 'JOINWL11', username: '鍚嶅崟澶栬鎷?, verify_info: { verify_message: '寮€闂? } },
  })
  await sleep(600)
  const rejectCall = sent.slice(beforeWlReject).find((item) => item.target.includes('/approval_join_request/WLREJECT01'))
  check('鍚嶅崟澶栦笖璁剧疆涓恒€岃嚜鍔ㄦ嫆缁濄€嶁啋 鑷姩鎷掔粷', rejectCall?.body?.op === 'decline', JSON.stringify(sent.slice(beforeWlReject).map((item) => ({ t: item.target, b: item.body }))))
  check('鑷姩鎷掔粷鍚庝粠寰呭鐞嗗垪琛ㄧЩ闄?, !(await call('/qq-free/state')).body.pendingJoins.some((entry) => entry.memberOpenid === 'WLREJECT01'))

  // 澶嶅師璁剧疆
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, url: WL, outside: 'ignore' })
  await call('/qq-free/join-answer', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, question: '鏆楀彿', answer: '寮€闂? })
  await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, url: WL })
  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['joinRequest'] })
  for (const member of ['WLANSWER01', 'WLREJECT01', 'TARGET123456']) {
    await call('/qq-free/group-admin', 'POST', { action: 'forget', groupOpenid: GROUP, memberOpenid: member })
  }

  // 鍚堝苟杞彂锛氬畼鏂逛簨浠跺彧鏈?<forward>锛屾枃瀛楄 NapCat 灞曞紑鍚庡啀鎸夎繚瑙勫唴瀹瑰垽鏂?  await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['contentFilter'] })
  const beforeForward = sent.length
  ws.emit({
    op: 0, s: 91, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-FORWARD1', content: '<forward id="FWD1"/>', group_openid: GROUP, mentions: [], author: { member_openid: 'TARGET123456', member_nickname: '鐩爣', member_role: 'member' } },
  })
  await sleep(800)
  const forwardCalls = sent.slice(beforeForward)
  check('鍚堝苟杞彂鐨勬枃瀛楃敤 NapCat 灞曞紑鍚庝粛鐒舵挙鍥炲箍鍛?, forwardCalls.some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-FORWARD1'))
    && forwardCalls.some((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && String(item.body?.content ?? '').includes('骞垮憡')),
    JSON.stringify(forwardCalls.map((item) => ({ m: item.method, t: item.target, c: item.body?.content }))))

  // 鏅€氳亰澶╁唴瀹硅浆鍙戣繘鏉ヤ笉鑳芥挙鍥烇細鍙挙銆岃浆鍙戝唴瀹归噷纭疄杩濊銆嶇殑
  napcatForwardText = '浠婃櫄鍚冧粈涔堬紝浣犲畾'
  const beforeInnocentForward = sent.length
  ws.emit({
    op: 0, s: 92, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-FORWARD2', content: '<forward id="FWD2"/>', timestamp: new Date().toISOString(), group_openid: GROUP, mentions: [], author: { member_openid: 'TARGET123456', member_nickname: '鐩爣', member_role: 'member' } },
  })
  await sleep(700)
  const innocentCalls = sent.slice(beforeInnocentForward)
  check('杞彂閲屾病鏈夎繚瑙勫唴瀹规椂涓嶄細鎾ゅ洖', !innocentCalls.some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-FORWARD2')),
    JSON.stringify(innocentCalls.map((item) => ({ m: item.method, t: item.target }))))

  // 鍒氭墠鍙戣繃骞垮憡杞彂鐨勪汉锛屽啀鍙戜竴鏉＄函琛ㄦ儏锛氫笉鑳芥嬁涓婁竴鏉¤浆鍙戠殑鍐呭椤舵浛
  const beforeSticker = sent.length
  ws.emit({
    op: 0, s: 93, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-STICKER1', content: '<emoji type="1"/>', timestamp: new Date().toISOString(), group_openid: GROUP, mentions: [], author: { member_openid: 'TARGET123456', member_nickname: '鐩爣', member_role: 'member' } },
  })
  await sleep(500)
  check('鏅€氳〃鎯呮秷鎭笉浼氳涓婁竴鏉¤浆鍙戣褰曡繛鍧?, !sent.slice(beforeSticker).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-STICKER1')))
  await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })

  // 瀹樻柟鎾ゅ洖鎺ュ彛澶辫触鏃讹紝鐢?NapCat 鍏滃簳鎾ゅ洖
  await call('/qq-free/config', 'POST', { bannedWords: ['鍧忚瘝'], moderationGroups: [GROUP], moderationEnabled: true })
  deleteFails = true
  const beforeNapcatRecall = sent.length
  ws.emit({
    op: 0, s: 96, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-NAPCAT-RECALL', content: '鍧忚瘝娴嬭瘯', timestamp: new Date().toISOString(), group_openid: GROUP, mentions: [], author: { member_openid: 'TARGET123456', member_nickname: '鐩爣', member_role: 'member' } },
  })
  await sleep(900)
  deleteFails = false
  check('瀹樻柟鎾ゅ洖澶辫触鏃剁敤 NapCat 鍏滃簳鎾ゅ洖', sent.slice(beforeNapcatRecall).some((item) => item.method === 'DELETE' && item.target.includes('/messages/EV-NAPCAT-RECALL'))
    && napcatFrames.some((frame) => frame.action === 'delete_msg'), JSON.stringify(napcatFrames.filter((frame) => frame.action === 'delete_msg')))

  // 瀹樻柟浜嬩欢娌＄粰寮曠敤 id锛氱敤 OneBot 鍙仛璇嗗埆锛堣杩欐潯銆屾挙鍥炪€嶆寚浠ょ殑 reply 娈碉級
  const quotedAt = Math.floor(Date.now() / 1000)
  napcatExtraHistory = [{
    message_id: 'ONEBOT-QUOTED-1',
    sender: { user_id: 3998645939, nickname: '鐩爣', role: 'member' },
    time: quotedAt,
    message: [{ type: 'text', data: { text: '瑕佽鎾ゅ洖鐨勫唴瀹? } }],
  }]
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: 1107324121, message_id: 9500,
    user_id: 3998645939, time: quotedAt,
    sender: { user_id: 3998645939, nickname: '鐩爣', card: '鐩爣', role: 'admin' },
    message: [{ type: 'reply', data: { id: 'ONEBOT-QUOTED-1' } }, { type: 'text', data: { text: ' 鎾ゅ洖' } }],
    raw_message: '[CQ:reply,id=ONEBOT-QUOTED-1] 鎾ゅ洖',
  })
  await sleep(120)
  const beforeOneBotIdentify = sent.length
  const beforeOneBotDeleteFrames = napcatFrames.filter((frame) => frame.action === 'delete_msg').length
  ws.emit({
    op: 0, s: 97, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-ONEBOT', content: '<qqbot-at-user id="BOT"/> 鎾ゅ洖', group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      // 瀹樻柟鍙粰绱㈠紩锛堢湡瀹炲舰鎬侊級锛氱湡 id 鍙兘闈?OneBot 鐨?reply 娈佃瘑鍒?      message_scene: { source: 'QUOTE', ext: ['msg_idx=REFIDX_SELF_1', 'ref_msg_idx=REFIDX_ONEBOT'] },
      author: { member_openid: 'ADMIN5', member_role: 'admin' },
    },
  })
  await sleep(900)
  const oneBotIdentifyReply = sent.slice(beforeOneBotIdentify).find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-ONEBOT')
  const oneBotIdentifyText = String(oneBotIdentifyReply?.body?.content ?? '')
  check('瀹樻柟涓嶇粰寮曠敤 id 鏃剁敤 OneBot 璇嗗埆鍑鸿寮曠敤鐨勯偅鏉″苟灏濊瘯鎾ゅ洖',
    napcatFrames.filter((frame) => frame.action === 'delete_msg').length > beforeOneBotDeleteFrames
    && napcatFrames.filter((frame) => frame.action === 'delete_msg').at(-1)?.params?.message_id === 'ONEBOT-QUOTED-1',
    JSON.stringify({ reply: oneBotIdentifyText, deletes: napcatFrames.filter((frame) => frame.action === 'delete_msg').slice(-2) }))
  // 鏈哄櫒浜烘槸鏅€氭垚鍛橈細鍒犲埆浜哄彂鐨勬秷鎭細琚?QQ 闈欓粯蹇界暐锛堟帴鍙ｄ粛杩斿洖鎴愬姛锛?  // 鈫?鎻掍欢蹇呴』闈犲洖鏌ュ瀹炴姤澶辫触锛屼笉鑳藉亣绉版垚鍔?  check('鍒犲埆浜虹殑娑堟伅琚潤榛樺拷鐣ユ椂涓嶄細鍋囨姤鎴愬姛',
    oneBotIdentifyText.includes('鎾ゅ洖澶辫触') && oneBotIdentifyText.includes('鍥炴煡娑堟伅浠嶅湪缇ら噷'),
    JSON.stringify(oneBotIdentifyText))

  // 鐪熷疄鐢熶骇褰㈢姸锛氬畼鏂瑰彧缁?ref_msg_idx(REFIDX_鈥? + msg_idx锛孫neBot 渚ф湁瀵瑰簲鐨?reply 娈?  // 鈫?蹇呴』闈?OneBot 鎷跨湡 id 鎵嶈兘鍒狅紙REFIDX 鍒犱笉鎺夛紝msg_idx 鏇翠笉鑳芥嬁鏉ュ垹锛?  // 瀹樻柟鍙粰绱㈠紩鏃讹紝闈?OneBot 璇嗗埆鐪?id 骞舵挙鍥烇紱杩欓噷鍚屾椂楠岃瘉銆屽洖鏌ョ‘璁ゃ€嶈兘璇嗗埆闈欓粯蹇界暐
  const liveSeconds = Math.floor(Date.now() / 1000)
  const liveQuotedId = '-416288382'
  napcatExtraHistory = [
    ...napcatExtraHistory,
    {
      message_id: liveQuotedId,
      sender: { user_id: 4011894872, nickname: '灏忔槦閲?, role: 'owner' },
      time: liveSeconds - 2,
      message: [{ type: 'text', data: { text: '鎵庡暏' } }],
    },
  ]
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: 1107324121, message_id: 9600,
    user_id: 3998645939, time: liveSeconds,
    sender: { user_id: 3998645939, nickname: '鐩爣', card: '鐩爣', role: 'admin' },
    message: [{ type: 'reply', data: { id: liveQuotedId } }, { type: 'at', data: { qq: '4011894872' } }, { type: 'text', data: { text: ' 鎾ゅ洖' } }],
    raw_message: `[CQ:reply,id=${liveQuotedId}][CQ:at,qq=4011894872] 鎾ゅ洖`,
  })
  await sleep(120)
  const beforeLive = sent.length
  const beforeLiveDeletes = napcatFrames.filter((frame) => frame.action === 'delete_msg').length
  ws.emit({
    op: 0, s: 99, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-LIVE', content: '<qqbot-at-user id="BOT"/> 鎾ゅ洖',
      group_openid: GROUP, mentions: [{ bot: true, is_you: true }],
      timestamp: new Date(liveSeconds * 1000).toISOString(),
      message_scene: { source: 'QUOTE', ext: ['msg_idx=REFIDX_SELF_9', 'ref_msg_idx=REFIDX_A6Aq5GYMuAGg+wtI+PfPd6VhE5RsdBcJMiYBM6bELAYLwB4JZedYrk'] },
      author: { member_openid: 'ADMIN5', member_role: 'admin' },
    },
  })
  // 鍒犻櫎閾捐矾鏈韩瑕侀獙璇侊細璁╁す鍏锋壙璁ゃ€岃繖鏉℃槸鏈哄櫒浜鸿嚜宸辩殑娑堟伅銆嶏紝鍒犻櫎鎵嶄細鐪熺殑鐢熸晥
  napcatOwnMessageIds.add(liveQuotedId)
  await sleep(900)
  const liveCalls = sent.slice(beforeLive)
  const liveReply = liveCalls.find((item) => item.target.endsWith(`/v2/groups/${GROUP}/messages`) && item.body?.msg_id === 'EV-QUOTE-LIVE')
  const liveDeletes = napcatFrames.filter((frame) => frame.action === 'delete_msg')
  check('鐢熶骇褰㈢姸锛堝畼鏂瑰彧缁?REFIDX + msg_idx锛変篃鑳芥挙鍥炵湡娑堟伅',
    String(liveReply?.body?.content ?? '').includes('宸叉挙鍥炶寮曠敤鐨勯偅鏉℃秷鎭?)
    && liveDeletes.length > beforeLiveDeletes
    && liveDeletes.at(-1)?.params?.message_id === '-416288382', JSON.stringify({ reply: liveReply?.body?.content, deletes: liveDeletes.slice(-2) }))
  check('鎾ゅ洖鎴愬姛蹇呴』缁忚繃鍥炴煡纭锛堝巻鍙查噷纭疄娑堝け浜嗭級', napcatHistoryDeleted.has(liveQuotedId),
    JSON.stringify([...napcatHistoryDeleted]))
  check('鐢熶骇褰㈢姸涓?REFIDX / msg_idx 閮芥病琚綋鎴?id 鍘诲垹',
    !liveCalls.some((item) => item.method === 'DELETE' && /REFIDX/.test(String(item.target ?? ''))),
    JSON.stringify(liveCalls.map((item) => ({ m: item.method, t: item.target }))))

  // 闃茶鍒狅細OneBot 閲屽彧鏈夈€屽緢涔呬互鍓嶇殑鎾ゅ洖鎸囦护銆嶆椂锛屼笉鑳芥嬁瀹冨幓鍒狅紙浼氬垹鎺夊埆浜轰笂涓€鏉¤寮曠敤鐨勬秷鎭級
  // 鐢ㄤ竴涓嫭绔嬬殑缇わ紝閬垮厤鍜屽墠鍑犳潯鐢ㄤ緥鐣欎笅鐨勬柊椴滃紩鐢ㄨ褰曚簰鐩稿共鎵?  ws.emit({
    op: 0, s: 15, t: 'GROUP_MESSAGE_CREATE',
    d: { id: 'EV-STALE-SEEN', content: '璺繃', group_openid: STALE_GROUP, group_name: '杩囨湡娴嬬兢', mentions: [], author: { member_openid: 'ANY1', member_role: 'member' } },
  })
  await sleep(150)
  const staleSeconds = Math.floor(Date.now() / 1000) - 3600
  napcatExtraHistory = [
    {
      message_id: 'STALE-QUOTED-1',
      sender: { user_id: 3998645939, nickname: '鐩爣', role: 'member' },
      time: staleSeconds,
      message: [{ type: 'text', data: { text: '涓€灏忔椂鍓嶇殑鍐呭' } }],
    },
  ]
  napcatSocket.emit({
    post_type: 'message', message_type: 'group', group_id: STALE_NAPCAT_GID, message_id: 9400,
    user_id: 3998645939, time: staleSeconds,
    sender: { user_id: 3998645939, nickname: '鐩爣', card: '鐩爣', role: 'admin' },
    message: [{ type: 'reply', data: { id: 'STALE-QUOTED-1' } }, { type: 'text', data: { text: ' 鎾ゅ洖' } }],
    raw_message: '[CQ:reply,id=STALE-QUOTED-1] 鎾ゅ洖',
  })
  await sleep(120)
  const beforeStale = sent.length
  const beforeStaleDeletes = napcatFrames.filter((frame) => frame.action === 'delete_msg').length
  ws.emit({
    op: 0, s: 98, t: 'GROUP_MESSAGE_CREATE',
    d: {
      id: 'EV-QUOTE-STALE', content: '<qqbot-at-user id="BOT"/> 鎾ゅ洖', group_openid: STALE_GROUP, mentions: [{ bot: true, is_you: true }],
      message_scene: { source: 'QUOTE', ext: ['msg_idx=STALE-SELF', 'ref_msg_idx=REFIDX_STALE'] },
      author: { member_openid: 'ADMIN5', member_role: 'admin' },
    },
  })
  await sleep(700)
  const staleReply = sent.slice(beforeStale).find((item) => item.target.endsWith(`/v2/groups/${STALE_GROUP}/messages`))
  check('OneBot 閲屽彧鏈夎繃鏈熺殑寮曠敤娑堟伅鏃朵笉浼氳鍒?, !sent.slice(beforeStale).some((item) => item.method === 'DELETE' && item.target.includes('/messages/STALE-QUOTED-1'))
    && napcatFrames.filter((frame) => frame.action === 'delete_msg').length === beforeStaleDeletes
    && String(staleReply?.body?.content ?? '').includes('鎾ゅ洖澶辫触'), JSON.stringify(staleReply?.body))

  // 娌夐粯娓呯悊鐨勭瓑绾х敤 NapCat 璇嗗埆锛歂apCat 鏈兢绛夌骇 Lv 3 > 闃堝€?1锛屼笉浼氳褰撴垚銆屼綆绛夌骇銆嶈韪?  await call('/qq-free/config', 'POST', {
    inactiveCleanupEnabled: true, inactiveCleanupGroups: [GROUP], inactiveCleanupMode: 'daily',
    inactiveCleanupTime: '03:00', inactiveCleanupDays: 1, inactiveCleanupMaxLevel: 1,
  })
  const beforeCleanup = sent.length
  await call('/qq-free/inactive-cleanup', 'POST', { action: 'run' })
  const cleanupRemoves = sent.slice(beforeCleanup)
    .filter((item) => item.method === 'POST' && item.target.includes('/batch_remove_members'))
  const cleanupRemovedIds = cleanupRemoves.flatMap((item) => item.body?.member_openids ?? [])
  const cleanupResult = (await call('/qq-free/state')).body.lastCleanup
  check('娌夐粯娓呯悊鐢?NapCat 鐨勬湰缇ょ瓑绾у垽鏂紝Lv3 鐨勪汉涓嶄細琚綆绛夌骇娓呯悊璇涪', !cleanupRemovedIds.includes('TARGET123456'),
    JSON.stringify({ cleanupRemovedIds, cleanupResult }))
  await call('/qq-free/config', 'POST', { inactiveCleanupEnabled: false, inactiveCleanupGroups: [] })
  clearInterval(napcatPump)
}
result = await call('/qq-free/config', 'POST', { napcatSyncEnabled: false })

result = await call('/qq-free/group-pages', 'POST', { action: 'save', groupOpenid: GROUP, say: false, expiresAt: '' })
const groupToken = result.body.state?.groupPages?.[0]?.token
check('鐢熸垚鍒嗙兢缃戦〉', result.status === 200 && typeof groupToken === 'string' && groupToken.length === 6)
const groupPageUrl = result.body.state?.groupPages?.[0]?.url
check('鍒嗙兢缃戦〉閾炬帴鏄浐瀹氬叕缃戝湴鍧€锛堜笉鏄浉瀵硅矾寰勶級', groupPageUrl === `${fixedBase}/g/${groupToken}`, groupPageUrl)
// 缇ゅ弸鍙墦寮€鍏綉棣栭〉锛岃緭鍏ュ垎缇ょ綉椤靛瘑鐮佸氨鐩存帴璺冲埌瀵瑰簲鍒嗙兢缃戦〉锛?token= 涔熻蛋鍚屾牱鐨?302锛?const gpRootRedirect = await httpCall(`${remoteBase}/?token=${encodeURIComponent(groupToken)}`)
check('棣栭〉杈撳垎缇?token 浼?302 璺冲埌瀵瑰簲鍒嗙兢缃戦〉', gpRootRedirect.status === 302
  && gpRootRedirect.headers.location === `/g/${groupToken}`, `${gpRootRedirect.status} ${gpRootRedirect.headers.location}`)
const gpRootPage = await httpCall(`${remoteBase}/?token=test12`)
check('棣栭〉杈撴帶鍒跺彴 token 鐓ф棫鎵撳紑瀹屾暣鎺у埗鍙?, gpRootPage.status === 200
  && gpRootPage.text.includes('QQ鏈哄櫒浜烘帶鍒跺彴'), String(gpRootPage.status))
check('鐧诲綍鍗＄墖鎻愮ず鍙緭鍏ュ垎缇ょ綉椤?token', (await httpCall(`${remoteBase}/`)).text.includes('浼氱洿鎺ヨ烦鍒板搴旂殑鍒嗙兢缃戦〉'))
// 涓荤綉椤典篃鑳藉垱寤鸿缇ょ殑鍒嗙兢缃戦〉閾炬帴锛屽苟鐩存帴鎸夈€屽紑鍚€嶄繚瀛樼兢鍔熻兘
const remotePageSave = await httpCall(`${remoteBase}/api/groupPages`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { action: 'save', groupOpenid: GROUP, say: false, joinApprove: true, memberManage: true, settings: true },
})
check('涓荤綉椤靛彲鍒涘缓鍒嗙兢缃戦〉閾炬帴', remotePageSave.status === 200
  && (remotePageSave.json().state?.groupPages || []).some((item) => item.groupOpenid === GROUP && String(item.url || '').startsWith(fixedBase)),
  JSON.stringify((remotePageSave.json().state?.groupPages || []).slice(0, 2)))
const remoteFeatureSave = await httpCall(`${remoteBase}/api/groupBlock`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { action: 'save', groupOpenid: GROUP, enabled: ['chat'] },
})
const remoteFeatureState = (remoteFeatureSave.json().state?.groupFeatureStates || []).find((item) => item.groupOpenid === GROUP)
check('涓荤綉椤靛彲寮€鍚兢鍔熻兘骞舵樉绀哄凡寮€鍚垪琛?, remoteFeatureSave.status === 200
  && remoteFeatureState?.enabled?.length === 1
  && remoteFeatureState?.enabled?.includes('chat'), JSON.stringify(remoteFeatureState))
check('涓荤綉椤垫湁缇ゅ姛鑳藉紑鍏充笌鍒涘缓閾炬帴鍏ュ彛', (await httpCall(`${remoteBase}/`)).text.includes('id="featureGroup"')
  && (await httpCall(`${remoteBase}/`)).text.includes('id="featureSave"')
  && (await httpCall(`${remoteBase}/`)).text.includes('id="groupFeatureList"'))
// 缇ょ鐞嗘敼鎴愬父寮€锛氬姛鑳藉紑鍏冲垪琛ㄩ噷涓嶅啀鍑虹幇锛屽悗鍙颁篃涓嶆樉绀?const featureListBody = (await call('/qq-free/group-blocks', 'POST', { action: 'list' })).body
check('缇ゅ姛鑳藉紑鍏冲垪琛ㄩ噷娌℃湁銆岀兢绠＄悊銆嶏紙甯稿紑銆佸悗鍙颁笉鏄剧ず锛?, Array.isArray(featureListBody.features)
  && !featureListBody.features.includes('commands'), JSON.stringify(featureListBody.features))
check('闈㈡澘涓庡垎缇ょ綉椤电殑 feature-blocks 鍒楄〃涔熸病鏈夈€岀兢绠＄悊銆?, !(await call('/qq-free/feature-blocks', 'POST', { action: 'list' })).body.features.includes('commands'))
const commandsSaveTry = await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['commands'] })
const commandsBlockEntry = commandsSaveTry.body.state.groupBlocks.find((item) => item.groupOpenid === GROUP)
check('淇濆瓨鏃?commands 琚繃婊ゆ帀锛屼笉浼氳褰撴垚鍙叧鍔熻兘', !(commandsBlockEntry?.features ?? []).includes('commands')
  && !(commandsBlockEntry?.enabled ?? []).includes('commands'), JSON.stringify(commandsBlockEntry))
// 杩欐潯娴嬭瘯鎶婅缇ゅ垏鎴愪簡銆屽叏閮ㄥ叧闂€嶇姸鎬侊紝鎭㈠鎴愪笉闄愬埗锛屽埆褰卞搷鍚庨潰鐨勬垚鍛樿褰曠敤渚?await call('/qq-free/group-blocks', 'POST', { action: 'remove', groupOpenid: GROUP })
check('闈㈡澘涓嶅啀鏄剧ず銆岀兢绠＄悊鍛戒护銆嶅紑鍏?, !(await httpCall(`${remoteBase}/`)).text.includes('缇ょ鐞嗗懡浠?))
check('鍒嗙兢缃戦〉涓嶅啀鏄剧ず銆岀兢绠＄悊鍛戒护銆嶅紑鍏?, !(await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('缇ょ鐞嗗懡浠?))
check('鍒嗙兢缃戦〉璇存槑鑾峰彇淇℃伅濮嬬粓寮€鍚?, (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('濮嬬粓寮€鍚?))
const gpState = await httpCall(`${remoteBase}/gapi/state?token=${encodeURIComponent(groupToken)}`)
check('鍒嗙兢缃戦〉鐘舵€佸彲璇?, gpState.status === 200 && gpState.json().permissions?.say === false)
// 涓嶅啀鑷姩璋冪敤鎴愬憳鎺ュ彛锛氭墦寮€鍒嗙兢缃戦〉涓嶄細鑷姩鍚屾锛堢瓑鐢ㄦ埛鎵嬪姩鐐癸級
ws.emit({ op: 0, s: 71, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-GHOST', content: '璺繃', group_openid: GROUP, mentions: [], author: { member_openid: 'GHOSTLEFT01', member_nickname: '宸查€€缇ょ殑浜?, member_role: 'member' } } })
await sleep(120)
const gpOverview = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('鍒嗙兢缃戦〉鍙瀹屾暣绠＄悊鏁版嵁', gpOverview.status === 200 && gpOverview.json().ok === true && Array.isArray(gpOverview.json().features))
check('鎵撳紑鍒嗙兢缃戦〉涓嶅啀鑷姩璋冪敤鎴愬憳鎺ュ彛', (gpOverview.json().members || []).some((member) => member.openid === 'GHOSTLEFT01'), JSON.stringify((gpOverview.json().members || []).slice(0, 4)))
check('鏈墜鍔ㄥ悓姝ユ椂娌℃湁鍚屾璁板綍', gpOverview.json().memberSync === null, JSON.stringify(gpOverview.json().memberSync))
// @ 缇ゆ垚鍛樻暟鎹敼涓虹偣鍑诲悗鍐嶆媺鍙?const gpMembersList = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'members-list' },
})
check('鍒嗙兢缃戦〉鐐瑰嚮鍚庢墠鎷夊彇缇ゆ垚鍛?, gpMembersList.status === 200
  && (gpMembersList.json().members || []).some((member) => member.openid === 'ASKER1' && String(member.name || '').length > 0),
  JSON.stringify((gpMembersList.json().members || []).slice(0, 3)))
const gpPageHtml = await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)
check('鍒嗙兢缃戦〉鏈?@ 鎴愬憳鎼滅储妗嗗拰鍚屾鎸夐挳', gpPageHtml.status === 200 && gpPageHtml.text.includes('id="mention"') && gpPageHtml.text.includes('id="memberSearch"') && gpPageHtml.text.includes('鍚屾缇ゆ垚鍛?))
check('缃戦〉鐢?no-cache 鏍￠獙锛屽崌绾у悗鍒锋柊鍗崇敓鏁?, gpPageHtml.headers['cache-control'] === 'no-cache', String(gpPageHtml.headers['cache-control']))
check('鍒嗙兢缃戦〉杩斿洖鍙?@ 鐨勬垚鍛樺垪琛?, (gpOverview.json().members || []).some((member) => member.openid === 'ASKER1' && String(member.name || '').length > 0), JSON.stringify((gpOverview.json().members || []).slice(0, 3)))
const gpMembersSync = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'members-sync' },
})
check('鍒嗙兢缃戦〉鍙悓姝ョ兢鎴愬憳', gpMembersSync.status === 200 && gpMembersSync.json().synced === 3, JSON.stringify(gpMembersSync.json()))
const syncedMembers = (await call('/qq-free/state')).body.members.filter((member) => member.groupOpenid === GROUP)
check('鍚屾鍚庤ˉ榻?QQ 鐪熷疄鎴愬憳', syncedMembers.some((member) => member.openid === 'NEWSYNC01'))
check('鍚屾鍚庢竻鐞嗗凡閫€缇ゆ垚鍛?, !syncedMembers.some((member) => member.openid === 'BLANKNAME000123'))
const remoteMembersSync = await httpCall(`${remoteBase}/api/membersSync`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' }, body: { groupOpenid: GROUP },
})
check('涓荤綉椤靛彲鍚屾缇ゆ垚鍛?, remoteMembersSync.status === 200 && remoteMembersSync.json().synced === 3, JSON.stringify(remoteMembersSync.json()))
membersDenied = true
const deniedSync = await httpCall(`${remoteBase}/api/membersSync`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' }, body: { groupOpenid: GROUP },
})
membersDenied = false
check('娌℃湁鎴愬憳鎺ュ彛鏉冮檺鏃剁粰鍑烘槑纭彁绀?, deniedSync.status === 400 && /鎺ュ彛鏉冮檺/.test(String(deniedSync.json().error ?? '')), JSON.stringify(deniedSync.json()))
const forgetMember = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'member-forget', memberOpenid: 'NEWSYNC01' },
})
check('鍒嗙兢缃戦〉鍙墜鍔ㄧЩ闄ゆ湰鍦版垚鍛樿褰?, forgetMember.status === 200 && forgetMember.json().removed === 1
  && !(await call('/qq-free/state')).body.members.some((member) => member.groupOpenid === GROUP && member.openid === 'NEWSYNC01'), JSON.stringify(forgetMember.json()))
// DSH 闈㈡澘锛氭柊澧炪€屽悓姝ョ兢鎴愬憳銆嶈矾鐢憋紱鑷姩鍚屾娌℃潈闄愭椂鍙爣璁扮姸鎬侊紝涓嶅脊閿欒
const autoDenied = await call('/qq-free/members-sync', 'POST', { groupOpenid: GROUP, auto: true })
const deniedMemberSync = (await call('/qq-free/state')).body.memberSync?.[GROUP] ?? null
check('鏃犳垚鍛樻帴鍙ｆ潈闄愭椂鑷姩鍚屾鍙爣璁颁笉鎶ラ敊', autoDenied.status === 200 && autoDenied.body.denied === true && deniedMemberSync?.denied === true, JSON.stringify(autoDenied.body))
check('鎴愬憳鍚屾鐘舵€侀€忓嚭鍒伴潰鏉夸笌缃戦〉', deniedMemberSync !== null && typeof deniedMemberSync.error === 'string' && /鎺ュ彛鏉冮檺|11253/.test(deniedMemberSync.error), JSON.stringify(deniedMemberSync))
const panelSync = await call('/qq-free/members-sync', 'POST', { groupOpenid: GROUP })
check('闈㈡澘鍙悓姝ョ兢鎴愬憳', panelSync.status === 200 && panelSync.body.synced === 3, JSON.stringify(panelSync.body).slice(0, 200))

// 鍒嗙兢缃戦〉鍏憡锛氶潰鏉?涓荤綉椤靛彂甯?鈫?鍒嗙兢缃戦〉 overview 灞曠ず 鈫?鍋滅敤/鍒犻櫎鍚庢秷澶?const paAdd = await call('/qq-free/page-announcements', 'POST', { action: 'add', text: '鍒嗙兢缃戦〉鍏憡娴嬭瘯', mode: 'once', groups: [GROUP] })
check('鍙戝竷鍒嗙兢缃戦〉鍏憡', paAdd.status === 200 && paAdd.body.state.pageAnnouncements.length === 1 && paAdd.body.state.pageAnnouncements[0].mode === 'once')
check('鍒嗙兢缃戦〉椤甸潰鏈夊叕鍛婂鍣?, (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('id="announcements"'))

// 杩濈璇嶅缃氭鏁帮細鍒嗙兢缃戦〉鍙樉绀猴紝涓嶈兘淇敼
check('鍒嗙兢缃戦〉灞曠ず澶勭綒娆℃暟', (await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)).json().moderationPolicy?.muteAfter === 2
  && (await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)).json().moderationPolicy?.kickAfter === 3
  && (await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)).json().moderationPolicy?.muteMinutes === 5)
check('鍒嗙兢缃戦〉鏈夊缃氭鏁扮殑鍙灞曠ず浣?, (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('id="modPolicy"'))
const gpModEdit = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'moderation-save', muteAfter: 1, kickAfter: 2 },
})
check('鍒嗙兢缃戦〉涓嶈兘淇敼澶勭綒娆℃暟', gpModEdit.status === 400 && /鏈煡鎿嶄綔/.test(String(gpModEdit.json().error)), JSON.stringify(gpModEdit.json()))
const paOverview = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('鍒嗙兢缃戦〉鑳借鍒板叕鍛?, (paOverview.json().pageAnnouncements || []).some((item) => item.text === '鍒嗙兢缃戦〉鍏憡娴嬭瘯'))
const paOther = await call('/qq-free/page-announcements', 'POST', { action: 'add', text: '鍒殑缇ょ殑鍏憡', mode: 'always', groups: ['OTHERGROUPOPENID1'] })
const paScoped = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('鍏憡鍙互鍙姇鏀惧埌鎸囧畾缇?, paOther.status === 200 && !(paScoped.json().pageAnnouncements || []).some((item) => item.text === '鍒殑缇ょ殑鍏憡'))
const paToggle = await call('/qq-free/page-announcements', 'POST', { action: 'toggle', id: paAdd.body.entry.id, active: false })
const paAfterToggle = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('鍋滅敤鍏憡鍚庡垎缇ょ綉椤典笉鍐嶆樉绀?, paToggle.status === 200 && !(paAfterToggle.json().pageAnnouncements || []).some((item) => item.text === '鍒嗙兢缃戦〉鍏憡娴嬭瘯'))
const paRemoteAdd = await httpCall(`${remoteBase}/api/pageAnnouncements`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { action: 'add', text: '涓荤綉椤靛彂甯冪殑鍏憡', mode: 'once', groups: [] },
})
check('涓荤綉椤典篃鑳藉彂甯冨垎缇ょ綉椤靛叕鍛?, paRemoteAdd.status === 200 && paRemoteAdd.json().ok === true)
const paAllGroups = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('涓嶉€夌兢鐨勫叕鍛婂湪鎵€鏈夊垎缇ょ綉椤垫樉绀?, (paAllGroups.json().pageAnnouncements || []).some((item) => item.text === '涓荤綉椤靛彂甯冪殑鍏憡'))
await call('/qq-free/page-announcements', 'POST', { action: 'remove', id: paAdd.body.entry.id })
await call('/qq-free/page-announcements', 'POST', { action: 'remove', id: paOther.body.entry.id })
const paClean = await call('/qq-free/page-announcements', 'POST', { action: 'list' })
check('鍏憡鍙垹闄?, paClean.status === 200 && paClean.body.list.length === 1 && paClean.body.list[0].text === '涓荤綉椤靛彂甯冪殑鍏憡')
await call('/qq-free/group-pages', 'POST', { action: 'save', groupOpenid: GROUP, say: false, joinApprove: false, memberManage: false, settings: false, expiresAt: '' })
const gpJoinDenied = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'join-approve', memberOpenid: 'MEMBERX1', approve: true },
})
const gpSettingDenied = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'save-blocks', features: [] },
})
check('鍒嗙兢瀹℃壒/璁剧疆鏉冮檺鍙叧闂?, gpJoinDenied.status === 403 && gpSettingDenied.status === 403)
const gpDenied = await httpCall(`${remoteBase}/gapi/say?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { text: '瓒婃潈鍙戣█' },
})
check('鍒嗙兢鏃犲彂瑷€鏉冮檺鎻愮ず浣犳棤鏉冮檺', gpDenied.status === 403 && gpDenied.json().error === '浣犳棤鏉冮檺')
await call('/qq-free/group-pages', 'POST', { action: 'save', groupOpenid: GROUP, say: true, expiresAt: '' })
// 鍒嗙兢缃戦〉鍙戣█鍙楃兢鍔熻兘寮€鍏抽檺鍒讹細鍏堝叧鎺夈€岃嚜涓诲彂瑷€銆嶅簲琚嫆缁?await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: [] })
const gpBlockedSay = await httpCall(`${remoteBase}/gapi/say?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { text: '搴旇琚嫆缁? },
})
check('鍚庡彴鍏抽棴鑷富鍙戣█鍚庡垎缇ょ綉椤典笉鑳藉彂瑷€', gpBlockedSay.status === 400
  && String(gpBlockedSay.json().error ?? '').includes('鏈紑鍚€岃嚜涓诲彂瑷€銆?), JSON.stringify(gpBlockedSay.json()))
// 寮€鍚€岃嚜涓诲彂瑷€銆嶅悗鎵嶅厑璁?await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, enabled: ['auto', 'chat'] })
const gpAllowed = await httpCall(`${remoteBase}/gapi/say?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { text: '鍒嗙兢缃戦〉鍙戣█娴嬭瘯' },
})
check('鍒嗙兢鏈夋潈闄愬彲鍙戣█', gpAllowed.status === 200 || String(gpAllowed.json().error ?? '').includes('涓婇檺'))
await call('/qq-free/config', 'POST', { dailyLimit: 0 })
const gpMention = await httpCall(`${remoteBase}/gapi/say?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { text: '鍒嗙兢缃戦〉 @ 鎴愬憳娴嬭瘯', mention: 'MENTIONASKER1' },
})
const gpMentionFrame = sent.filter((item) => item.method === 'POST'
  && item.target.endsWith(`/v2/groups/${GROUP}/messages`)
  && String(item.body?.markdown?.content ?? '').includes('鍒嗙兢缃戦〉 @ 鎴愬憳娴嬭瘯')).at(-1)
check('鍒嗙兢缃戦〉鍙?@ 鎸囧畾鎴愬憳', gpMention.status === 200 && String(gpMentionFrame?.body?.markdown?.content ?? '').includes('<qqbot-at-user id="MENTIONASKER1"/>'), `${gpMention.status} ${JSON.stringify(gpMention.json())}`)
const gpBadMention = await httpCall(`${remoteBase}/gapi/say?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { text: '瓒婃潈 @', mention: '12345' },
})
check('鍒嗙兢缃戦〉 @ 鎴愬憳 openid 涓嶅悎娉曚細鎶ラ敊', gpBadMention.status === 400 && /openid/.test(String(gpBadMention.json().error ?? '')), JSON.stringify(gpBadMention.json()))

// 鍒嗙兢缃戦〉鍙戦€佸浘鐗?const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
check('鍒嗙兢缃戦〉鏈夊彂閫佸浘鐗囨帶浠?, (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('id="mediaFile"'))
const beforeImage = sent.length
const gpImage = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'media', type: 1, data: tinyPng, fileName: 'test.png' },
})
check('鍒嗙兢缃戦〉鍙彂閫佸浘鐗?, gpImage.status === 200
  && sent.slice(beforeImage).some((item) => item.target.endsWith(`/v2/groups/${GROUP}/files`) && item.body?.file_type === 1), JSON.stringify(gpImage.json()))
const beforeImageCaption = sent.length
const gpImageCaption = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'media', type: 1, data: tinyPng, fileName: 'cap.png', caption: '鐪嬪浘', mention: 'MENTIONASKER1' },
})
const captionFrame = sent.slice(beforeImageCaption).find((item) => item.method === 'POST'
  && item.target.endsWith(`/v2/groups/${GROUP}/messages`)
  && String(item.body?.markdown?.content ?? '').includes('鐪嬪浘'))
check('鍥剧墖璇存槑鍙互 @ 鎴愬憳', gpImageCaption.status === 200
  && String(captionFrame?.body?.markdown?.content ?? '').includes('<qqbot-at-user id="MENTIONASKER1"/>'), JSON.stringify(captionFrame?.body))
const gpBadMediaMention = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'media', type: 1, data: tinyPng, fileName: 'bad.png', mention: '123' },
})
check('鍙戦€佸浘鐗囨椂 @ 鎴愬憳 openid 闈炴硶浼氭姤閿?, gpBadMediaMention.status === 400 && /openid/.test(String(gpBadMediaMention.json().error ?? '')))
await call('/qq-free/config', 'POST', { dailyLimit: 10 })
const mainStill = await httpCall(`${remoteBase}/api/state`, { headers: { authorization: 'Bearer test12' } })
check('涓荤綉椤典笉鍙楀垎缇ゆ潈闄愰檺鍒?, mainStill.status === 200)
// 鍏堟妸缇ゅ姛鑳芥仮澶嶅埌鍏ㄩ儴寮€鍚紝鍐嶉獙璇佸垎缇ょ綉椤点€屽叧闂姛鑳界珛鍗崇敓鏁堛€?await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, all: false, features: [] })
const gpChatBlock = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'save-blocks', all: false, features: ['chat'] },
})
const gpChatOverview = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('鍒嗙兢缃戦〉鍏抽棴鍔熻兘绔嬪嵆鐢熸晥', gpChatBlock.status === 200 && !gpChatBlock.json().request
  && (gpChatOverview.json().blocks?.features || []).includes('chat'))
const gpChatEnable = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'save-blocks', all: false, features: [] },
})
const gpChatAfterEnable = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('鍒嗙兢缃戦〉鎵撳紑鍔熻兘鍙敓鎴愮敵璇?, Boolean(gpChatEnable.json().request)
  && (gpChatAfterEnable.json().blocks?.features || []).includes('chat'))
check('鐢宠閲岃褰曡鎵撳紑鐨勫姛鑳?, (gpChatEnable.json().request.payload.unblock || []).includes('chat'))
check('鍒嗙兢缃戦〉鑳借鍒拌嚜宸辩殑寰呭悓鎰忕敵璇?, (gpChatAfterEnable.json().pendingRequests || []).some((item) => item.kind === 'features'))
const chatApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpChatEnable.json().request.id })
check('鍚屾剰鐢宠鍚?AI 鑱婂ぉ閲嶆柊鎵撳紑', chatApprove.status === 200
  && !chatApprove.body.state.groupBlocks.some((item) => item.groupOpenid === GROUP && (item.features || []).includes('chat')))

// 鑷姩鎾ゅ洖閾炬帴 / 鑷姩鎾ゅ洖鑴忚瘽锛氬垎缇ょ綉椤垫墦寮€瑕佺敵璇枫€佸叧闂珛鍗崇敓鏁?const gpAbuseClose = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'save-blocks', all: false, features: ['abuseFilter'] },
})
check('鍒嗙兢缃戦〉鍏抽棴銆岃嚜鍔ㄦ挙鍥炶剰璇濄€嶇珛鍗崇敓鏁?, gpAbuseClose.status === 200 && !gpAbuseClose.json().request
  && (await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)).json().blocks?.features?.includes('abuseFilter'))
const gpAbuseEnable = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'save-blocks', all: false, features: [] },
})
check('鍒嗙兢缃戦〉鎵撳紑銆岃嚜鍔ㄦ挙鍥炶剰璇濄€嶅彧鐢熸垚鐢宠', Boolean(gpAbuseEnable.json().request)
  && (gpAbuseEnable.json().request.payload.unblock || []).includes('abuseFilter'), String(gpAbuseEnable.text))
const abuseApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpAbuseEnable.json().request.id })
check('鍚屾剰鍚庛€岃嚜鍔ㄦ挙鍥炶剰璇濄€嶆墦寮€', abuseApprove.status === 200
  && !abuseApprove.body.state.groupBlocks.some((item) => item.groupOpenid === GROUP && (item.features || []).includes('abuseFilter')))
const gpLinkClose = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'save-blocks', all: false, features: ['linkFilter'] },
})
check('鍒嗙兢缃戦〉鍏抽棴銆岃嚜鍔ㄦ挙鍥為摼鎺ャ€嶇珛鍗崇敓鏁?, gpLinkClose.status === 200 && !gpLinkClose.json().request
  && (await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)).json().blocks?.features?.includes('linkFilter'))
await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, all: false, features: [] })

// 鏂扮兢榛樿銆屽叏閮ㄥ睆钄姐€嶏細鍒嗙兢缃戦〉搴旂湅鍒板叏閮ㄥ叧闂紝浠讳綍寮€鍚兘瑕佺敵璇?await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, all: true, features: [] })
const gpAllBlocked = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('鍒嗙兢缃戦〉璇诲埌鍏ㄩ儴灞忚斀', gpAllBlocked.json().blocks?.all === true)
check('鍒嗙兢缃戦〉鏈夊叏閮ㄥ睆钄借鏄庝綅', (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('id="allBlockedHint"'))
const gpAllFeatures = gpAllBlocked.json().features || []
const gpEnableAll = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'save-blocks', all: false, features: [] },
})
check('鍙栨秷鍏ㄩ儴灞忚斀鍙敓鎴愮敵璇?, Boolean(gpEnableAll.json().request)
  && (gpEnableAll.json().request.payload.unblock || []).length === gpAllFeatures.length)
const gpEnableOne = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'save-blocks', all: false, features: gpAllFeatures.filter((key) => key !== 'chat') },
})
check('鍏ㄩ儴灞忚斀鏃舵墦寮€鍗曚釜鍔熻兘涔熻鐢宠', Boolean(gpEnableOne.json().request)
  && (gpEnableOne.json().request.payload.unblock || []).includes('chat'))
const gpBlockedVerify = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'join-verify-save', enabled: true },
})
check('鍏ㄩ儴灞忚斀鏃朵笉鑳界洿鎺ユ墦寮€浜烘満楠岃瘉', gpBlockedVerify.status === 400 && /鍏ㄩ儴鍔熻兘/.test(String(gpBlockedVerify.json().error ?? '')))
const gpEnableOneApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpEnableOne.json().request.id })
check('鍚屾剰鍚庡彧鎵撳紑鐢宠閲岀殑鍔熻兘', gpEnableOneApprove.status === 200
  && !gpEnableOneApprove.body.state.groupBlocks.some((item) => item.groupOpenid === GROUP && (item.features || []).includes('chat'))
  && gpEnableOneApprove.body.state.groupBlocks.some((item) => item.groupOpenid === GROUP && item.all !== true && (item.features || []).includes('auto')))
await call('/qq-free/group-blocks', 'POST', { action: 'save', groupOpenid: GROUP, all: false, features: [] })

// 鍒嗙兢缃戦〉锛氭寜 QQ 绛夌骇鑷姩鍚屾剰鍏ョ兢锛屾墦寮€/淇敼閮借鐢宠
const gpJoinLevel = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'join-level-save', enabled: true, minLevel: 22 },
})
check('鍒嗙兢缃戦〉绛夌骇鑷姩鍚屾剰瑕佺敵璇?, Boolean(gpJoinLevel.json().request)
  && gpJoinLevel.json().request.kind === 'joinLevel'
  && gpJoinLevel.json().request.payload.minLevel === 22, String(gpJoinLevel.body))
const gpJoinLevelApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpJoinLevel.json().request.id })
check('鍚屾剰鍚庣瓑绾ц嚜鍔ㄥ悓鎰忕敓鏁?, gpJoinLevelApprove.status === 200
  && gpJoinLevelApprove.body.state.joinLevelRules[GROUP]?.enabled === true
  && gpJoinLevelApprove.body.state.joinLevelRules[GROUP]?.minLevel === 22)
check('鍒嗙兢缃戦〉鏈夌瓑绾ц嚜鍔ㄥ悓鎰忚缃?, (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text.includes('id="joinLevelOn"'))

// 鍒嗙兢缃戦〉锛氬悕鍗曢摼鎺ヨ嚜鍔ㄥ悓鎰忓叆缇わ紝鎵撳紑鍚屾牱瑕佺敵璇凤紝绠＄悊鍛樺悓鎰忓悗鐢熸晥
const gpWlSave = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'join-whitelist-save', enabled: true, url: 'https://list.example.com/qq.txt' },
})
check('鍒嗙兢缃戦〉鍚嶅崟鑷姩鍚屾剰瑕佺敵璇?, Boolean(gpWlSave.json().request)
  && gpWlSave.json().request.kind === 'joinWhitelist'
  && gpWlSave.json().request.payload.url === 'https://list.example.com/qq.txt', String(gpWlSave.body))
const gpWlBadUrl = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'join-whitelist-save', enabled: true, url: 'ftp://x/y' },
})
check('鍒嗙兢缃戦〉鍚嶅崟閾炬帴蹇呴』鏄?http(s)', gpWlBadUrl.status === 400 && !gpWlBadUrl.json().request, String(gpWlBadUrl.body))
const gpWlApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpWlSave.json().request.id })
check('鍚屾剰鍚庢湰缇ゅ悕鍗曡嚜鍔ㄥ悓鎰忕敓鏁?, gpWlApprove.status === 200
  && gpWlApprove.body.state.joinWhitelistRules[GROUP]?.enabled === true
  && gpWlApprove.body.state.joinWhitelistRules[GROUP]?.url === 'https://list.example.com/qq.txt',
  JSON.stringify(gpWlApprove.body.state?.joinWhitelistRules))
const gpWlPage = (await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)).text
check('鍒嗙兢缃戦〉鏈夊悕鍗曢摼鎺ヨ缃?, gpWlPage.includes('id="joinWhitelistOn"')
  && gpWlPage.includes('id="joinWhitelistUrl"') && gpWlPage.includes('id="joinWhitelistSave"'))
const gpWlOverview = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('鍒嗙兢缃戦〉鑳借鍒版湰缇ゅ悕鍗曠姸鎬?, gpWlOverview.json().joinWhitelist?.enabled === true
  && gpWlOverview.json().joinWhitelist?.url === 'https://list.example.com/qq.txt',
  JSON.stringify(gpWlOverview.json().joinWhitelist))
// 鍏虫帀锛岄伩鍏嶅奖鍝嶅悗闈㈢殑鐢ㄤ緥
await call('/qq-free/join-whitelist', 'POST', { action: 'save', groupOpenid: GROUP, enabled: false, url: 'https://list.example.com/qq.txt' })

// 浜烘満楠岃瘉锛氭墦寮€瑕佺敵璇凤紝鍏抽棴绔嬪嵆鐢熸晥
// 娉細缇ゅ姛鑳藉紑鍏冲拰鍏ョ兢楠岃瘉鐜板湪浼氳仈鍔紙寮€鍚€岀兢鍔熻兘寮€鍏炽€嶉噷鐨勫叆缇や汉鏈洪獙璇佷細鍚屾鍔犺繘楠岃瘉鍚嶅崟锛夛紝
// 鍓嶉潰鐨勭敤渚嬪彲鑳藉凡缁忔妸鏈兢鍔犺繘鍘讳簡锛涜繖閲屽厛閲嶇疆锛屼繚璇佸彧楠岃瘉銆屽垎缇ょ綉椤靛紑鍚彧鐢熸垚鐢宠銆嶃€?await call('/qq-free/config', 'POST', { joinVerifyEnabled: false, joinVerifyGroups: [] })
const gpVerifyReq = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'join-verify-save', enabled: true },
})
const beforeApprove = await call('/qq-free/state')
check('鍒嗙兢缃戦〉寮€鍚汉鏈洪獙璇佸彧鐢熸垚鐢宠', gpVerifyReq.status === 200 && Boolean(gpVerifyReq.json().request)
  && !(beforeApprove.body.joinVerify.groups || []).includes(GROUP))
const verifyApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpVerifyReq.json().request.id })
check('鍚屾剰鍚庢湰缇ょ敓鏁堜汉鏈洪獙璇?, verifyApprove.status === 200 && (verifyApprove.body.state.joinVerify.groups || []).includes(GROUP))
// 鍒嗙兢缃戦〉淇敼楠岃瘉澶辫触澶勭悊锛氶渶瑕佺敵璇凤紝绠＄悊鍛樺悓鎰忓悗鐢熸晥
const gpFailReq = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: { action: 'join-verify-fail-save', failAction: 'mute', muteMinutes: 20 },
})
const failStateBefore = (await call('/qq-free/state')).body.joinVerify
check('鍒嗙兢缃戦〉淇敼楠岃瘉澶辫触澶勭悊闇€瑕佺敵璇?, gpFailReq.status === 200
  && Boolean(gpFailReq.json().request)
  && gpFailReq.json().request.kind === 'joinVerifyFail'
  && gpFailReq.json().request.payload?.muteMinutes === 20
  && failStateBefore.failAction === 'kick', JSON.stringify(gpFailReq.json()))
const failApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpFailReq.json().request.id })
check('鍚屾剰鍚庨獙璇佸け璐ュ鐞嗙敓鏁?, failApprove.status === 200
  && failApprove.body.state.joinVerify.failAction === 'mute'
  && failApprove.body.state.joinVerify.muteMinutes === 20, JSON.stringify(failApprove.body.state.joinVerify))
await call('/qq-free/config', 'POST', { joinVerifyFailAction: 'kick' })

// 璺宠繃鏈浜烘満楠岃瘉锛氬垎缇ょ綉椤点€佷富缃戦〉閮借兘鐩存帴鏀捐锛屼笉韪汉
ws.emit({ op: 0, s: 45, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFYGP1', username: '鏂颁汉楠岃瘉涓€', member_role: 'member', timestamp: new Date().toISOString() } })
await sleep(200)
const gpVerifyOverview = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('鍒嗙兢缃戦〉鑳界湅鍒版鍦ㄩ獙璇佺殑鎴愬憳', (gpVerifyOverview.json().joinVerifications || []).some((item) => item.memberOpenid === 'VERIFYGP1'))
const beforeGpSkip = sent.length
const gpSkip = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'join-verify-skip', memberOpenid: 'VERIFYGP1' },
})
check('鍒嗙兢缃戦〉璺宠繃鏈浜烘満楠岃瘉', gpSkip.status === 200 && gpSkip.json().skipped === 1, JSON.stringify(gpSkip.json()))
check('璺宠繃鍚庝笉鍐嶅璇ユ垚鍛橀獙璇?, !(await call('/qq-free/state')).body.joinVerifications.some((item) => item.memberOpenid === 'VERIFYGP1'))
check('璺宠繃楠岃瘉涓嶈涪浜?, !sent.slice(beforeGpSkip).some((item) => item.target.includes('/batch_remove_members') && JSON.stringify(item.body).includes('VERIFYGP1')))
ws.emit({ op: 0, s: 46, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'VERIFYGP2', username: '鏂颁汉楠岃瘉浜?, member_role: 'member', timestamp: new Date().toISOString() } })
await sleep(200)
const remoteSkip = await httpCall(`${remoteBase}/api/joinVerifySkip`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { groupOpenid: GROUP, memberOpenid: 'VERIFYGP2' },
})
check('涓荤綉椤佃烦杩囨湰娆′汉鏈洪獙璇?, remoteSkip.status === 200 && remoteSkip.json().skipped === 1, JSON.stringify(remoteSkip.json()))
await call('/qq-free/join-verify/cancel', 'POST', {})

const verifyDisable = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'join-verify-save', enabled: false },
})
check('鍒嗙兢缃戦〉鍏抽棴浜烘満楠岃瘉绔嬪嵆鐢熸晥', verifyDisable.status === 200 && !verifyDisable.json().request
  && !((await call('/qq-free/state')).body.joinVerify.groups || []).includes(GROUP))

// 浠ｇ锛氭坊鍔犺鐢宠锛岀Щ闄ょ珛鍗崇敓鏁?const gpManagerReq = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'manager-add', memberOpenid: 'MANAGER00001', name: '浠ｇ鐢? },
})
check('鍒嗙兢缃戦〉娣诲姞浠ｇ鍙敓鎴愮敵璇?, gpManagerReq.status === 200 && gpManagerReq.json().request?.kind === 'manager'
  && !((await call('/qq-free/state')).body.groupManagers || []).some((item) => item.memberOpenid === 'MANAGER00001'))
const managerApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpManagerReq.json().request.id })
check('鍚屾剰鍚庝唬绠＄敓鏁?, managerApprove.status === 200
  && (managerApprove.body.state.groupManagers || []).some((item) => item.memberOpenid === 'MANAGER00001'))
const managerRemove = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'manager-remove', memberOpenid: 'MANAGER00001' },
})
check('鍒嗙兢缃戦〉绉婚櫎浠ｇ绔嬪嵆鐢熸晥', managerRemove.status === 200 && !managerRemove.json().request
  && !((await call('/qq-free/state')).body.groupManagers || []).some((item) => item.memberOpenid === 'MANAGER00001'))

// 姣忎釜缇ょ嫭绔嬬殑鍏ョ兢娆㈣繋
const welcomeA = await call('/qq-free/welcome-group', 'POST', { action: 'save', groupOpenid: GROUP, enabled: true, text: 'A 缇や笓灞炴杩? })
check('淇濆瓨鏈兢娆㈣繋', welcomeA.status === 200 && welcomeA.body.welcome.text === 'A 缇や笓灞炴杩?)
await call('/qq-free/welcome-group', 'POST', { action: 'save', groupOpenid: 'OTHERGROUPOPENID1', enabled: true, text: 'B 缇や笓灞炴杩? })
const welcomes = (await call('/qq-free/state')).body.welcome.perGroup
check('涓や釜缇ゆ杩庝簰涓嶅奖鍝?, welcomes[GROUP]?.text === 'A 缇や笓灞炴杩? && welcomes.OTHERGROUPOPENID1?.text === 'B 缇や笓灞炴杩?, JSON.stringify(welcomes))
check('鍒嗙兢缃戦〉璇诲埌鏈兢娆㈣繋', (await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)).json().welcome?.text === 'A 缇や笓灞炴杩?)
const gpWelcomeEdit = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'welcome-save', enabled: true, text: '鍒嗙兢缃戦〉鏀圭殑娆㈣繋' },
})
check('鍒嗙兢缃戦〉鍙洿鎺ユ敼鏈兢娆㈣繋锛堟棤闇€鐢宠锛?, gpWelcomeEdit.status === 200 && gpWelcomeEdit.json().welcome?.text === '鍒嗙兢缃戦〉鏀圭殑娆㈣繋')
const beforeWelcome = sent.length
ws.emit({ op: 0, s: 77, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'WELCOMEMEMBER1' } })
await sleep(150)
const welcomeFrame = sent.slice(beforeWelcome).find((item) => item.method === 'POST'
  && item.target.endsWith(`/v2/groups/${GROUP}/messages`)
  && String(item.body?.content ?? item.body?.markdown?.content ?? '').includes('鍒嗙兢缃戦〉鏀圭殑娆㈣繋'))
check('鍏ョ兢娆㈣繋鐢ㄦ湰缇ゆ枃妗堝彂閫?, Boolean(welcomeFrame), JSON.stringify(sent.slice(beforeWelcome).map((item) => item.body?.content)))

// 鍏ョ兢娆㈣繋锛氬叧闂珛鍗崇敓鏁堬紝鎵撳紑瑕佺敵璇?const gpWelcomeOff = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'welcome-save', enabled: false, text: '鍏堝叧鎺? },
})
check('鍒嗙兢缃戦〉鍏抽棴鏈兢娆㈣繋绔嬪嵆鐢熸晥', gpWelcomeOff.status === 200 && !gpWelcomeOff.json().request && gpWelcomeOff.json().welcome?.enabled === false)
const gpWelcomeOn = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'welcome-save', enabled: true, text: '鐢宠鎵撳紑鐨勬杩? },
})
check('鍒嗙兢缃戦〉鎵撳紑鏈兢娆㈣繋闇€瑕佺敵璇?, Boolean(gpWelcomeOn.json().request) && gpWelcomeOn.json().request.kind === 'welcome')
const welcomeApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpWelcomeOn.json().request.id })
check('鍚屾剰鍚庢湰缇ゆ杩庢墦寮€', welcomeApprove.status === 200 && welcomeApprove.body.state.welcome.perGroup[GROUP]?.enabled === true)
// 鐢宠璁板綍锛氫粈涔堢兢銆佷粈涔堟椂鍊欍€佺敵璇蜂簡浠€涔堟潈闄愩€佸鐞嗙粨鏋?const requestHistory = (await call('/qq-free/state')).body.groupRequestHistory || []
const welcomeHistory = requestHistory.filter((entry) => entry.groupOpenid === GROUP && entry.kind === 'welcome')
check('鍒嗙兢缃戦〉鐢宠浼氱暀涓嬭褰曪細缇?/ 鏃堕棿 / 鏉冮檺',
  welcomeHistory.some((entry) => entry.action === 'requested'
    && entry.groupOpenid === GROUP
    && entry.kind === 'welcome'
    && /娆㈣繋/.test(String(entry.label || ''))
    && /鏂囨/.test(String(entry.detail || ''))
    && !Number.isNaN(Date.parse(String(entry.at || '')))),
  JSON.stringify(welcomeHistory))
check('瀹℃壒鍚庤褰曢噷鍐欐槑澶勭悊缁撴灉', welcomeHistory.some((entry) => entry.action === 'approved'), JSON.stringify(welcomeHistory))
const gpHistoryOverview = await httpCall(`${remoteBase}/gapi/overview?token=${encodeURIComponent(groupToken)}`)
check('鍒嗙兢缃戦〉鑳界湅鍒版湰缇ょ敵璇疯褰?,
  (gpHistoryOverview.json().requestHistory || []).some((entry) => entry.kind === 'welcome' && entry.action === 'approved'),
  JSON.stringify((gpHistoryOverview.json().requestHistory || []).slice(0, 3)))
const remoteHistoryState = await httpCall(`${remoteBase}/api/state`, { headers: { authorization: 'Bearer test12' } })
check('涓荤綉椤佃兘璇诲埌鐢宠璁板綍', Array.isArray(remoteHistoryState.json().groupRequestHistory)
  && remoteHistoryState.json().groupRequestHistory.length > 0, JSON.stringify((remoteHistoryState.json().groupRequestHistory || []).slice(0, 2)))
// 鎷掔粷鍚屾牱瑕佺暀璁板綍
const gpCleanupReject = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'cleanup-save', enabled: true, time: '04:30', days: 45 },
})
const cleanupReject = await call('/qq-free/group-requests', 'POST', { action: 'reject', id: gpCleanupReject.json().request.id })
const cleanupHistoryRejected = ((await call('/qq-free/state')).body.groupRequestHistory || [])
  .filter((entry) => entry.groupOpenid === GROUP && entry.kind === 'cleanup' && entry.action === 'rejected')
check('鎷掔粷鐢宠涔熶細鍐欒繘璁板綍', cleanupReject.status === 200 && cleanupHistoryRejected.length === 1
  && /04:30/.test(String(cleanupHistoryRejected[0]?.detail || '')), JSON.stringify(cleanupHistoryRejected))

// 鍏ョ兢闂瓟鑷姩閫氳繃锛氬垎缇ょ綉椤垫墦寮€瑕佺敵璇凤紝鍏抽棴绔嬪嵆鐢熸晥锛涗富缃戦〉鍙洿鎺ヤ繚瀛?const gpJaReq = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'join-answer-save', enabled: true, question: '鏆楀彿鏄?, answer: '寮€闂? },
})
check('鍒嗙兢缃戦〉鎵撳紑鍏ョ兢闂瓟鍙敓鎴愮敵璇?, Boolean(gpJaReq.json().request) && gpJaReq.json().request.kind === 'joinAnswer'
  && gpJaReq.json().request.payload.answer === '寮€闂?)
const jaApprove = await call('/qq-free/group-requests', 'POST', { action: 'approve', id: gpJaReq.json().request.id })
check('鍚屾剰鍚庢湰缇ゅ叆缇ら棶绛旂敓鏁?, jaApprove.status === 200
  && jaApprove.body.state.joinAnswers[GROUP]?.enabled === true
  && jaApprove.body.state.joinAnswers[GROUP]?.answer === '寮€闂?)
const gpJaOff = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'join-answer-save', enabled: false, question: '鏆楀彿鏄?, answer: '寮€闂? },
})
check('鍒嗙兢缃戦〉鍏抽棴鍏ョ兢闂瓟绔嬪嵆鐢熸晥', !gpJaOff.json().request && ((await call('/qq-free/state')).body.joinAnswers[GROUP] || {}).enabled === false)
const jaRemote = await httpCall(`${remoteBase}/api/joinAnswer`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { action: 'save', groupOpenid: GROUP, enabled: false, question: '鏀逛竴涓?, answer: '鏂扮瓟妗? },
})
check('涓荤綉椤靛彲淇濆瓨鍏ョ兢闂瓟', jaRemote.status === 200 && jaRemote.json().joinAnswer?.answer === '鏂扮瓟妗?)
// 娓呯┖鏈兢鎴愬憳璁板綍锛氬彧娓呰褰曪紝涓嶅奖鍝嶇兢鎴愬憳锛涙垚鍛樺啀鍙戣█浼氶噸鏂拌褰?const gpMemberClear = await httpCall(`${remoteBase}/gapi/action?token=${encodeURIComponent(groupToken)}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'members-clear' },
})
check('鍒嗙兢缃戦〉鍙竻绌烘湰缇ゆ垚鍛樿褰?, gpMemberClear.status === 200
  && gpMemberClear.json().cleared >= 1
  && !(await call('/qq-free/state')).body.members.some((member) => member.groupOpenid === GROUP),
  JSON.stringify(gpMemberClear.json()))
ws.emit({ op: 0, s: 90, t: 'GROUP_MESSAGE_CREATE', d: { id: 'EV-CLEAR-BACK', content: '鎴戝張鏉ヤ簡', group_openid: GROUP, mentions: [], author: { member_openid: 'ASKER1', member_nickname: '鎻愰棶鑰?, member_role: 'member' } } })
await sleep(120)
check('娓呯┖鍚庢垚鍛樺彂瑷€浼氶噸鏂拌褰?, (await call('/qq-free/state')).body.members.some((member) => member.groupOpenid === GROUP && member.openid === 'ASKER1'))
const panelMemberClear = await call('/qq-free/group-admin', 'POST', { action: 'members-clear', groupOpenid: GROUP })
check('闈㈡澘鍙竻绌烘湰缇ゆ垚鍛樿褰?, panelMemberClear.status === 200 && panelMemberClear.body.cleared >= 1)

// 鏂颁汉鍏ョ兢绔嬪嵆杩涙垚鍛樺垪琛紱@ 鎴愬憳鏁版嵁鐐瑰嚮鍚庢墠鎷夊彇
ws.emit({ op: 0, s: 92, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'JOINONLY1', username: '鍒氬叆缇ょ殑浜?, member_role: 'member', timestamp: new Date().toISOString() } })
await sleep(200)
check('鏂颁汉鍏ョ兢鍚庣珛鍗宠繘鎴愬憳鍒楄〃', (await call('/qq-free/state')).body.members
  .some((member) => member.groupOpenid === GROUP && member.openid === 'JOINONLY1' && String(member.name || '').length > 0))
const panelMembersList = await call('/qq-free/group-members', 'POST', { groupOpenid: GROUP })
check('闈㈡澘鐐瑰嚮鍚庢媺鍙栫兢鎴愬憳', panelMembersList.status === 200
  && panelMembersList.body.members.some((member) => member.openid === 'JOINONLY1'))
const remoteMembersList = await httpCall(`${remoteBase}/api/groupMembers`, {
  method: 'POST', headers: { authorization: 'Bearer test12', 'content-type': 'application/json' },
  body: { groupOpenid: GROUP },
})
check('涓荤綉椤电偣鍑诲悗鎷夊彇缇ゆ垚鍛?, remoteMembersList.status === 200
  && (remoteMembersList.json().members || []).some((member) => member.openid === 'JOINONLY1'))

await call('/qq-free/group-pages', 'POST', { action: 'save', groupOpenid: GROUP, say: true, expiresAt: '2020-01-01T00:00:00.000Z' })
const gpExpired = await httpCall(`${remoteBase}/g/${encodeURIComponent(groupToken)}`)
check('鍒嗙兢缃戦〉杩囨湡', gpExpired.status === 410)
await call('/qq-free/group-pages', 'POST', { action: 'remove', groupOpenid: GROUP })
result = await call('/qq-free/remote', 'POST', { enabled: false })
check('鍋滄杩滅▼缃戦〉', result.status === 200 && result.body.state.remote.running === false)

// 缃戝叧浼氳瘽钀界洏锛氶噸鍚悗鍏?RESUME锛堣ˉ鏀舵帀绾挎湡闂寸殑閫€缇ょ瓑浜嬩欢锛夛紝鑰屼笉鏄噸鏂?Identify 涓㈡帀杩欐
const savedGateway = JSON.parse(readFileSync(join(dataRoot, '.qq-free', 'state.json'), 'utf8')).gatewaySession
check('缃戝叧浼氳瘽宸茶惤鐩?, savedGateway?.sessionId === 'S1' && Number(savedGateway?.seq) >= 1, JSON.stringify(savedGateway))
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
check('閲嶅惎鍚庡厛鍙?RESUME 骞跺甫涓婁笂娆′細璇?, resumeFrame?.d?.session_id === 'S1' && Number(resumeFrame?.d?.seq) >= 1, JSON.stringify(resumeFrame))
if (ws2) ws2.emit({ op: 0, s: 91, t: 'READY', d: { session_id: 'S1' } })

llmFail = true
result = await call('/qq-free/generate', 'POST', { topic: '澶辫触' })
check('妯″瀷澶辫触鏈夋槑纭敊璇?, result.status === 400 && /AUTH/.test(result.body.error))
llmFail = false

// 鍏ョ兢妫€娴嬫潵婧愶細鎵嬪姩鍒囨崲锛堝畼鏂规満鍣ㄤ汉 / OneBot锛夛紝閫?OneBot 鏃跺畼鏂瑰叆缇や簨浠朵笉鍐嶅鐞?const detectSwitch = await call('/qq-free/config', 'POST', { joinDetectSource: 'onebot' })
check('鍏ョ兢妫€娴嬫潵婧愬彲鍒囨崲涓?OneBot', detectSwitch.status === 200 && detectSwitch.body.state.joinDetect?.source === 'onebot')
const liveWsForDetect = MockWebSocket.instances.at(-1)
const membersBeforeDetect = (await call('/qq-free/state')).body.members.length
liveWsForDetect.emit({ op: 0, s: 92, t: 'GROUP_MEMBER_ADD', d: { group_openid: GROUP, member_openid: 'ONEBOTDETECT1' } })
await sleep(150)
check('閫?OneBot 鏃跺畼鏂瑰叆缇や簨浠朵笉澶勭悊', (await call('/qq-free/state')).body.members.length === membersBeforeDetect)
const detectBack = await call('/qq-free/config', 'POST', { joinDetectSource: 'official' })
check('鍏ョ兢妫€娴嬫潵婧愬彲鍒囧洖瀹樻柟鏈哄櫒浜?, detectBack.status === 200 && detectBack.body.state.joinDetect?.source === 'official')
await sleep(120)

// 鎹㈡満鍣ㄤ汉璐﹀彿鍚庢竻鐞嗘棫鏁版嵁锛堥潰鏉裤€屽垏鎹㈣处鍙峰悗娓呯悊鏃ф暟鎹€嶆寜閽蛋杩欎釜鎺ュ彛锛?const beforeResetState = (await call('/qq-free/state')).body
const resetNoConfirm = await call('/qq-free/reset-account', 'POST', {})
check('娓呯悊鏃ц处鍙锋暟鎹渶瑕佺‘璁?, resetNoConfirm.status === 409 && resetNoConfirm.body.requiresConfirm === true, JSON.stringify(resetNoConfirm.body))
const resetDone = await call('/qq-free/reset-account', 'POST', { confirm: true })
const afterResetState = (await call('/qq-free/state')).body
check('娓呯悊鏃ц处鍙锋暟鎹悗缇ゅ垪琛ㄣ€佹垚鍛樸€佺鍒伴兘娓呯┖', resetDone.status === 200
  && beforeResetState.targets.length > 0
  && afterResetState.targets.length === 0
  && afterResetState.members.length === 0
  && afterResetState.checkins.total === 0
  && afterResetState.boards.length === 0, JSON.stringify({ before: beforeResetState.targets.length, targets: afterResetState.targets.length, members: afterResetState.members.length }))

for (const dispose of cleanups) if (typeof dispose === 'function') await dispose()
rmSync(dataRoot, { recursive: true, force: true })
console.log(failures === 0 ? '\n鍏ㄩ儴閫氳繃' : `\n${failures} 椤瑰け璐)
process.exit(failures === 0 ? 0 : 1)

